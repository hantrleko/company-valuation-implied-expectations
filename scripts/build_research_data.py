"""Compile as-filed financial periods from retained SEC snapshots and source notes."""

import argparse
import hashlib
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "data" / "sources"
OUTPUT = ROOT / "src" / "data" / "researchFacts.json"

FLOW = {
    "totalRevenue": ("Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"),
    "costOfGoodsSold": ("CostOfRevenue",),
    "operatingProfit": ("OperatingIncomeLoss",),
    "operatingCashFlow": ("NetCashProvidedByUsedInOperatingActivities",),
    "capex": ("PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"),
}
OPTIONAL_FLOW = {
    "netIncome": ("NetIncomeLoss", "ProfitLoss"),
    "rdExpense": ("ResearchAndDevelopmentExpense",),
    "sgaExpense": ("SellingGeneralAndAdministrativeExpense",),
    "depreciationAmortization": ("DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet"),
}
STOCK = {
    "cashAndEquivalents": ("CashAndCashEquivalentsAtCarryingValue",),
    "shortTermInvestments": ("ShortTermInvestments", "MarketableSecuritiesCurrent"),
    "debtCurrent": ("DebtCurrent", "LongTermDebtCurrent"),
    "debtNoncurrent": ("LongTermDebtNoncurrent", "LongTermDebt"),
    "sharesOutstanding": ("CommonStockSharesOutstanding",),
    "financeLeaseLiabilities": ("FinanceLeaseLiability",),
    "financeLeaseCurrent": ("FinanceLeaseLiabilityCurrent",),
    "financeLeaseNoncurrent": ("FinanceLeaseLiabilityNoncurrent",),
    "accountsReceivable": ("AccountsReceivableNetCurrent",),
    "inventory": ("InventoryNet",),
    "accountsPayable": ("AccountsPayableCurrent",),
}
VALUATION_FIELDS = (*FLOW, "cashAndEquivalents", "shortTermInvestments", "debtCurrent", "debtNoncurrent", "sharesOutstanding")
PERIODIC_FORMS = ("10-K", "10-Q", "10-K/A", "10-Q/A")
MANIFEST = "research-source-manifest.json"
ISSUERS = "research-issuers.json"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def checked_source(directory, receipt):
    raw = (directory / receipt["path"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != receipt["sha256"]:
        raise ValueError(f"Snapshot hash differs from manifest for {receipt['path']}")
    return json.loads(raw)


def submission_rows(document):
    recent = document["filings"]["recent"]
    return {acc: {key: column[index] for key, column in recent.items()}
            for index, acc in enumerate(recent["accessionNumber"])}


def archive_url(cik, accession, document):
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{document}"


def read_supplements(directory):
    data = read_json(directory / "research-supplements.json")
    extra = directory / "issuer-supplements.json"
    if extra.exists():
        for key, value in read_json(extra).items():
            if isinstance(value, dict):
                data.setdefault(key, {}).update(value)
            else:
                data.setdefault(key, []).extend(value)
    return data


def next_day(value):
    return (date.fromisoformat(value) + timedelta(days=1)).isoformat()


def as_filed(data, report, candidates, start, unit, end=None):
    for tag in candidates:
        series = data.get(tag, {}).get("units", {}).get(unit, [])
        matches = [
            item for item in series
            if item["accn"] == report["accession"] and item["end"] == (end or report["end"])
            and item.get("start") == start
        ]
        if matches:
            values = {item["val"] for item in matches}
            if len(values) != 1:
                raise ValueError(f"Ambiguous fact {report['accession']} {tag} {start}")
            return {"value": values.pop() / 1e6, "tag": f"us-gaap:{tag}", "start": start, "sourceIds": [report["accession"]]}
    return None


def with_filing_overrides(fields, report, overrides):
    for metric, detail in overrides.get(report["accession"], {}).items():
        fields[metric] = {
            "value": detail["value"],
            "tag": detail["line"],
            "start": None,
            "sourceIds": [report["accession"]],
            **{key: detail[key] for key in ("evidenceKind", "inlineFactIds", "sourceHash") if key in detail},
        }
    return fields


def filings(data, cid, config, index, accepted_at, accession_hashes, default_hash):
    first_by_accession = {}
    for tag in FLOW["totalRevenue"]:
        for item in data.get(tag, {}).get("units", {}).get("USD", []):
            if item["form"] not in PERIODIC_FORMS or item["end"] < "2022-12-31":
                continue
            acc = item["accn"]
            prior = first_by_accession.get(acc)
            if prior is not None and (item["end"], prior["start"]) <= (prior["end"], item["start"]):
                continue
            first_by_accession[acc] = item
    for item in sorted(first_by_accession.values(), key=lambda item: (item["end"], item["filed"])):
        accession, end = item["accn"], item["end"]
        metadata = index.get(accession, {})
        if metadata.get("reportDate") and metadata["reportDate"] != end:
            continue
        fiscal_year = int(end[:4]) + int(config["fiscalYearEndMonth"] == 1 and end[5:7] != "01")
        split = config.get("shareSplit")
        basis = "as-filed" if split is None else split["after" if item["filed"] >= split["effectiveDate"] else "before"]
        yield {
            "companyId": cid, "fiscalYear": fiscal_year, "quarter": 4 if item["fp"] == "FY" else int(item["fp"][1:]),
            "start": item["start"], "end": end, "form": item["form"], "filed": item["filed"],
            "accession": accession, "acceptedAt": metadata.get("acceptanceDateTime") or accepted_at.get(accession),
            "shareBasis": basis, "sourceHash": accession_hashes.get(accession, default_hash),
            "url": archive_url(config["cik"], accession, metadata.get("primaryDocument") or f"{cid}-{end.replace('-', '')}.htm"),
        }


def subtract(current, prior, compatible=()):
    if current is None or prior is None or current["start"] != prior["start"]:
        return None
    if current["tag"] != prior["tag"] and not {current["tag"], prior["tag"]} <= set(compatible):
        return None
    return {
        "value": current["value"] - prior["value"],
        "tag": current["tag"] + " · 本期累计减同财年前期累计",
        "start": current["start"],
        "sourceIds": current["sourceIds"] + prior["sourceIds"],
    }


def merge_accessions(facts, update, accessions):
    for tag, details in update.items():
        units = facts.setdefault(tag, {"units": {}})["units"]
        for unit, series in details["units"].items():
            units.setdefault(unit, []).extend(item for item in series if item["accn"] in accessions)


def load_company(directory, manifest, config):
    initial = checked_source(directory, manifest["facts"])
    if int(initial["cik"]) != int(config["cik"]):
        raise ValueError("Company Facts issuer differs from registry")
    facts = initial["facts"]["us-gaap"]
    index = submission_rows(checked_source(directory, manifest["submissions"]))
    hashes, overrides = {}, {}
    for update in manifest["updates"]:
        document = checked_source(directory, update["facts"])
        if int(document["cik"]) != int(config["cik"]):
            raise ValueError("Refresh issuer differs from registry")
        accepted = set(update["accessions"])
        if accepted.intersection(hashes):
            raise ValueError("Duplicate refresh accession")
        merge_accessions(facts, document["facts"]["us-gaap"], accepted)
        index.update({acc: meta for acc, meta in submission_rows(checked_source(directory, update["submissions"])).items()
                      if acc in accepted})
        hashes.update(dict.fromkeys(accepted, update["facts"]["sha256"]))
        overrides.update(checked_source(directory, update["inline"]))
    return facts, index, hashes, overrides


def stock_fields(facts, report, config, overrides):
    acc = report["accession"]
    stocks = with_filing_overrides({
        key: as_filed(facts, report, tags, None, "shares" if key == "sharesOutstanding" else "USD")
        for key, tags in {**STOCK, **config.get("stockTags", {})}.items()
    }, report, overrides)
    investment_tags = config.get("shortTermInvestmentComponents", [])
    if stocks["shortTermInvestments"] is None and investment_tags:
        components = [as_filed(facts, report, [tag], None, "USD") for tag in investment_tags]
        if all(components):
            stocks["shortTermInvestments"] = {
                "value": sum(item["value"] for item in components),
                "tag": " + ".join(investment_tags) + " · current assets",
                "start": None, "sourceIds": [acc], "evidenceKind": "derived",
            }
    asset_tags = config.get("currentAssetsWithoutSeparateInvestments", [])
    if stocks["shortTermInvestments"] is None and asset_tags:
        total = as_filed(facts, report, ["AssetsCurrent"], None, "USD")
        components = [as_filed(facts, report, [tag], None, "USD") for tag in asset_tags]
        if total and all(components) and total["value"] == sum(item["value"] for item in components):
            stocks["shortTermInvestments"] = {
                "value": 0, "tag": "流动资产合计与现金、应收、存货和其他流动资产勾稽 · 无独立抵扣项",
                "start": None, "sourceIds": [acc], "evidenceKind": "assumption",
            }
    if stocks["debtCurrent"] is None and report["companyId"] == "amd" and stocks["debtNoncurrent"]:
        total = as_filed(facts, report, ["DebtLongtermAndShorttermCombinedAmount"], None, "USD")
        if total and total["value"] == stocks["debtNoncurrent"]["value"]:
            stocks["debtCurrent"] = {
                "value": 0, "tag": "DebtLongtermAndShorttermCombinedAmount 等于非流动借款账面值",
                "start": None, "sourceIds": [acc], "evidenceKind": "derived",
            }
    if stocks["financeLeaseLiabilities"] is None and stocks["financeLeaseCurrent"] and stocks["financeLeaseNoncurrent"]:
        stocks["financeLeaseLiabilities"] = {
            "value": stocks["financeLeaseCurrent"]["value"] + stocks["financeLeaseNoncurrent"]["value"],
            "tag": "FinanceLeaseLiabilityCurrent + FinanceLeaseLiabilityNoncurrent",
            "start": None, "sourceIds": [acc], "evidenceKind": "derived",
        }
    return stocks


def flow_fact(facts, cid, key, report, tags, start):
    fact = as_filed(facts, report, tags, start, "USD")
    if cid != "amd" or key != "operatingCashFlow" or not fact or fact["tag"] != "us-gaap:NetCashProvidedByUsedInOperatingActivities":
        return fact
    discontinued = as_filed(facts, report, ["NetCashProvidedByUsedInOperatingActivitiesDiscontinuedOperations"], start, "USD")
    return None if discontinued and discontinued["value"] != 0 else fact


def compile_company(directory, cid, config, manifest, supplements, sources):
    facts, index, hashes, inline_overrides = load_company(directory, manifest, config)
    overrides = {**inline_overrides, **supplements["stockFields"]}
    flow_tags = {**FLOW, **(OPTIONAL_FLOW if cid in ("amd", "avgo") else {}), **config.get("flowTags", {})}
    reports = list(filings(facts, cid, config, index, supplements["acceptedAt"], hashes, manifest["facts"]["sha256"]))
    annual, quarters = [], []
    for report in reports:
        acc, year, quarter, start, end = (report[key] for key in ("accession", "fiscalYear", "quarter", "start", "end"))
        if report["form"].endswith("/A") and acc not in hashes:
            # The initial archive only adopts original statements. Refresh audits amendment scope before promotion.
            continue
        sources[acc] = {key: report[key] for key in ("url", "form", "filed", "acceptedAt", "start", "end", "companyId")}
        stocks = stock_fields(facts, report, config, overrides)
        cumulative = {key: flow_fact(facts, cid, key, report, tags, start) for key, tags in flow_tags.items()}
        if report["form"].startswith("10-K"):
            annual.append({**report, "fields": {**stocks, **cumulative}})
        if end < "2024-01-28":
            continue
        earlier = [item for item in reports if item["fiscalYear"] == year and item["quarter"] == quarter - 1
                   and item["start"] == start and item["end"] < end and item["accession"] in sources
                   and (item["filed"], item["acceptedAt"] or "") <= (report["filed"], report["acceptedAt"] or "")]
        prior = max(earlier, key=lambda item: (item["filed"], item["acceptedAt"] or ""), default=None)
        quarter_start = start if quarter == 1 else next_day(prior["end"]) if prior else None
        flows = {}
        for key, tags in flow_tags.items():
            direct = flow_fact(facts, cid, key, report, tags, quarter_start) if quarter_start else None
            if direct is None and prior:
                compatible = [f"us-gaap:{tag}" for tag in tags] if cid == "amd" and key == "operatingCashFlow" else ()
                direct = subtract(cumulative[key], flow_fact(facts, cid, key, prior, tags, start), compatible)
                if direct:
                    direct["start"] = quarter_start
            flows[key] = direct
        if quarter_start:
            quarters.append({**report, "start": quarter_start, "fields": {**stocks, **flows}})
    for release in supplements["quarterlyReleases"]:
        if release["companyId"] != cid or any(row["accession"] == release["accession"] for row in quarters):
            continue
        acc = release["accession"]
        sources[acc] = {key: release[key] for key in ("url", "form", "filed", "acceptedAt", "start", "end", "companyId")}
        income = acc + ":99.1"
        sources[income] = {**sources[acc], "url": release["incomeUrl"]}
        quarters.append({
            **{key: value for key, value in release.items() if key not in ("fields", "incomeUrl")},
            "fields": {
                key: {"value": detail["value"], "tag": detail["line"],
                      "start": release["start"] if key in FLOW else None,
                      "sourceIds": [income if key in ("totalRevenue", "costOfGoodsSold", "operatingProfit") else acc],
                      **{key: detail[key] for key in ("evidenceKind",) if key in detail}}
                for key, detail in release["fields"].items()
            },
        })
    return {"annual": annual, "quarters": sorted(quarters, key=lambda row: (row["end"], row["filed"], row["acceptedAt"] or ""))}


def build_data(directory=SOURCES, companies=None):
    supplements = read_supplements(directory)
    registry = read_json(directory / ISSUERS)
    manifest = read_json(directory / MANIFEST)
    ids = list(registry) if companies is None else companies
    sources = {}
    compiled = {cid: compile_company(directory, cid, registry[cid], manifest[cid], supplements, sources) for cid in ids}
    retrieval = {cid: max(item["retrievedOn"] for item in [manifest[cid], *manifest[cid]["updates"]]) for cid in ids}
    return {
        "retrievedOn": max(retrieval.values()), "retrievedByCompany": retrieval,
        "sourceHashes": {cid: manifest[cid]["facts"]["sha256"] for cid in ids},
        "sources": sources, "companies": compiled,
        "acceptedAt": {**supplements["acceptedAt"], **{key: row["acceptedAt"] for key, row in sources.items()}},
        "segments": supplements["segments"], "historyQuotes": supplements["historyQuotes"],
        "disclosureEvents": supplements["disclosureEvents"],
    }


def payload(output):
    return json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the generated file against fixed inputs")
    parser.add_argument("--sources", type=Path, default=SOURCES)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    output = build_data(args.sources)
    content = payload(output)
    if args.check:
        if args.output.read_text(encoding="utf-8") != content:
            raise SystemExit("Research data differ from retained sources. Run scripts/build_research_data.py.")
    else:
        args.output.write_text(content, encoding="utf-8", newline="\n")
    for cid, data in output["companies"].items():
        print(f"{cid.upper()}: {len(data['annual'])} annual filings, {len(data['quarters'])} quarterly versions through {data['quarters'][-1]['end']}")


if __name__ == "__main__":
    main()
