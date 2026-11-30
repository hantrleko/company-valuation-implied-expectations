"""Check EDGAR and build an independently verifiable candidate snapshot."""

import argparse
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

from build_research_data import (
    FLOW, ISSUERS, MANIFEST, OUTPUT, PERIODIC_FORMS, SOURCES, VALUATION_FIELDS, archive_url,
    as_filed, build_data, payload, read_json, submission_rows,
)
from read_sec_inline import inline_period_shares

EDGAR = "https://data.sec.gov"
MAX_DOCUMENT = 25_000_000
SAFE_DOCUMENT = re.compile(r"^[A-Za-z0-9_.-]+\.(?:htm|html|txt)$")
ACCESSION = re.compile(r"^\d{10}-\d{2}-\d{6}$")
DIFF_FIELDS = (*VALUATION_FIELDS, "financeLeaseLiabilities")


def iso_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def write_receipt(directory, name, content):
    path = directory / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return {"path": name, "sha256": hashlib.sha256(content).hexdigest()}


class EdgarClient:
    def __init__(self, agent, fixture=None):
        self.agent = agent
        self.fixture = fixture

    def get(self, url, name):
        if self.fixture:
            return (self.fixture / name).read_bytes()
        for attempt in range(3):
            try:
                request = Request(url, headers={"User-Agent": self.agent, "Accept-Encoding": "identity"})
                # SEC fair access is measured per requester. Calls here are serial.
                time.sleep(0.2)
                with urlopen(request, timeout=25) as response:
                    result = response.read(MAX_DOCUMENT + 1)
                if len(result) > MAX_DOCUMENT:
                    raise ValueError("SEC response exceeds the supported size")
                return result
            except (HTTPError, URLError, TimeoutError) as error:
                status = getattr(error, "code", 503)
                if status not in (403, 429, 500, 502, 503, 504) or attempt == 2:
                    raise
                retry = error.headers.get("Retry-After", "") if isinstance(error, HTTPError) else ""
                time.sleep(min(30, int(retry)) if retry.isdecimal() else 2 ** (attempt + 1))


def field_values(row):
    fields = row["fields"] if row else {}
    return {key: fields.get(key, {}).get("value") if fields.get(key) else None for key in DIFF_FIELDS}


def known_by_end(rows, end):
    options = [row for row in rows if row["end"] == end]
    return max(options, key=lambda row: (row["filed"], row["acceptedAt"] or ""), default=None)


def periodic_candidates(index, current, cutoff, known_index):
    known = {row["accession"] for rows in current.values() for row in rows}
    floor = min(row["end"] for row in current["quarters"])
    return [row for acc, row in index.items() if acc not in known and ACCESSION.fullmatch(acc)
            and row["form"] in PERIODIC_FORMS and floor <= row["reportDate"] <= cutoff
            and row["filingDate"] <= cutoff
            and (acc not in known_index or not row["form"].endswith("/A"))]


def latest_earnings(index, known, cutoff, floor):
    return [dict(accession=acc, filed=row["filingDate"], form=row["form"],
                 acceptedAt=row["acceptanceDateTime"], status="earnings-release-found")
            for acc, row in index.items() if acc not in known and row["form"] == "8-K"
            and floor <= row["filingDate"] <= cutoff and "2.02" in row["items"]
            and ACCESSION.fullmatch(acc)]


def certified_fields(candidate, previous):
    values = field_values(candidate)
    gaps = [key for key in VALUATION_FIELDS if values[key] is None or not math.isfinite(values[key])]
    if gaps:
        return {"gaps": gaps}
    if any(values[key] <= 0 for key in ("totalRevenue", "sharesOutstanding")) or any(
        values[key] < 0 for key in ("capex", "cashAndEquivalents", "shortTermInvestments", "debtCurrent", "debtNoncurrent")
    ):
        return {"reason": "invalid core accounting values"}
    old = field_values(previous)
    differences = {key: [old[key], value] for key, value in values.items() if old[key] != value}
    if previous and any(old[key] is not None and abs(values[key] - old[key]) > 1 for key in FLOW):
        return {"reason": "same-period operating differences exceed USD 1 million", "differences": differences}
    return {"differences": differences, "validated": True}


def continuous_window(rows, end):
    dates = sorted({row["end"] for row in rows if row["end"] <= end})[-4:]
    window = [known_by_end(rows, day) for day in dates]
    return len(window) == 4 and all(date.fromisoformat(b["start"]) - date.fromisoformat(a["end"]) == timedelta(days=1)
                                    for a, b in zip(window, window[1:]))


def write_version(directory, cid, facts_raw, subs_raw, accessions, inline, cutoff):
    token = hashlib.sha256("|".join(accessions).encode()).hexdigest()[:16]
    prefix = f"updates/{cid}/{token}"
    return {
        "retrievedOn": cutoff,
        "accessions": accessions,
        "facts": write_receipt(directory, f"{prefix}-companyfacts.json", facts_raw),
        "submissions": write_receipt(directory, f"{prefix}-submissions.json", subs_raw),
        "inline": write_receipt(directory, f"{prefix}-inline.json", json_bytes(inline)),
    }


def original_shares(client, config, report, facts):
    acc, end, name = report["accessionNumber"], report["reportDate"], report["primaryDocument"]
    if not SAFE_DOCUMENT.fullmatch(name):
        raise ValueError("Invalid original filing name")
    url = archive_url(config["cik"], acc, name)
    inline = inline_period_shares(client.get(url, f"{acc}.htm"), config["cik"], end, config)
    standard = as_filed(facts, {"accession": acc, "end": end}, ["CommonStockSharesOutstanding"], None, "shares")
    if not inline:
        raise ValueError("Original filing has no unambiguous XBRL period-end ordinary shares")
    if standard and standard["value"] != inline["value"]:
        raise ValueError("Company Facts and original iXBRL disagree on period-end ordinary shares")
    return {"sharesOutstanding": inline}


def refresh_issuer(client, candidate_dir, cid, config, baseline, manifest, cutoff):
    original = manifest[cid]
    current = baseline["companies"][cid]
    cik = config["cik"]
    incoming = client.get(f"{EDGAR}/submissions/CIK{cik}.json", f"{cid}-submissions.json")
    document = json.loads(incoming)
    if int(document["cik"]) != int(cik):
        raise ValueError("Submissions issuer differs from registry")
    index = submission_rows(document)
    snapshot_index = submission_rows(read_json(candidate_dir / original["submissions"]["path"]))
    known = set(baseline["sources"])
    latest = current["quarters"][-1]
    releases = latest_earnings(index, known, cutoff, latest["filed"])
    reports = periodic_candidates(index, current, cutoff, snapshot_index)
    statuses = []
    for report in reports:
        if report["form"].endswith("/A"):
            statuses.append({"accession": report["accessionNumber"], "periodEnd": report["reportDate"],
                             "status": "needs-review", "reason": "amendment scope and comparative periods require reconciliation"})
    main_reports = [report for report in reports if not report["form"].endswith("/A")]
    if not main_reports:
        return releases + statuses
    facts_raw = client.get(f"{EDGAR}/api/xbrl/companyfacts/CIK{cik}.json", f"{cid}-companyfacts.json")
    facts = json.loads(facts_raw)["facts"]["us-gaap"]
    manifest_path = candidate_dir / MANIFEST
    for report in sorted(main_reports, key=lambda item: (item["reportDate"], item["acceptanceDateTime"])):
        acc, end = report["accessionNumber"], report["reportDate"]
        item = {"accession": acc, "periodEnd": end, "form": report["form"],
                "filed": report["filingDate"], "acceptedAt": report["acceptanceDateTime"]}
        version = None
        try:
            inline = original_shares(client, config, report, facts)
            version = write_version(candidate_dir, cid, facts_raw, incoming, [acc], {acc: inline}, cutoff)
            original["updates"].append(version)
            manifest_path.write_bytes(json_bytes(manifest))
            proposal = build_data(candidate_dir, [cid])["companies"][cid]
            quarter = next((row for row in proposal["quarters"] if row["accession"] == acc), None)
            result = certified_fields(quarter, known_by_end(current["quarters"], end))
            if not quarter or not continuous_window(proposal["quarters"], end):
                result = {"reason": "latest fiscal window lacks four continuous official quarters", **result, "validated": False}
            if report["form"] == "10-K":
                annual = next((row for row in proposal["annual"] if row["accession"] == acc), None)
                annual_result = certified_fields(annual, known_by_end(current["annual"], end))
                if not annual_result.get("validated"):
                    result = {**result, "annual": annual_result, "validated": False}
            if result.get("validated"):
                current = proposal
                statuses.append({**item, "status": "validated", "differences": result["differences"]})
                continue
            statuses.append({**item, "status": "needs-review", **result})
        except (OSError, ValueError, KeyError, ET.ParseError) as error:
            statuses.append({**item, "status": "needs-review", "reason": str(error)})
        if version:
            original["updates"].pop()
            for kind in ("facts", "submissions", "inline"):
                (candidate_dir / version[kind]["path"]).unlink()
            manifest_path.write_bytes(json_bytes(manifest))
    return releases + statuses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True, help="An unused output directory")
    parser.add_argument("--from-dir", type=Path, help="Offline SEC fixture directory")
    parser.add_argument("--sources", type=Path, default=SOURCES)
    parser.add_argument("--company", action="append", help="Limit a check to a registry issuer")
    parser.add_argument("--as-of", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    args = parser.parse_args()
    target = args.out_dir.resolve()
    if target.exists() or args.sources.resolve() in target.parents:
        parser.error("--out-dir must be unused and outside the retained sources")
    agent = os.environ.get("SEC_USER_AGENT", "")
    if not args.from_dir and ("@" not in agent or not agent.strip()):
        parser.error("Set SEC_USER_AGENT to your research organization and contact email")
    registry = read_json(args.sources / ISSUERS)
    selected = args.company or list(registry)
    if not set(selected) <= set(registry):
        parser.error("Unknown research issuer")
    baseline = build_data(args.sources)
    sources = target / "data" / "sources"
    shutil.copytree(args.sources, sources)
    manifest = read_json(sources / MANIFEST)
    client = EdgarClient(agent, args.from_dir)
    cutoff = args.as_of.isoformat()
    results = {}
    for cid in dict.fromkeys(selected):
        try:
            results[cid] = refresh_issuer(client, sources, cid, registry[cid], baseline, manifest, cutoff)
        except (OSError, ValueError, KeyError) as error:
            results[cid] = [{"status": "source-unavailable", "reason": str(error)}]
    updated = build_data(sources)
    report = {"checkedAt": iso_now(), "asOf": cutoff,
              "changed": payload(updated) != payload(baseline), "companies": results}
    output = target / "src" / "data" / OUTPUT.name
    output.parent.mkdir(parents=True)
    output.write_bytes(payload(updated).encode("utf-8"))
    (target / "refresh-summary.json").write_bytes(json_bytes(report))
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
