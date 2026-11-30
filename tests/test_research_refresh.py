import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from build_research_data import ISSUERS, MANIFEST, SOURCES, build_data, payload, read_json
from read_sec_inline import inline_period_shares
from refresh_research_sources import (
    certified_fields, json_bytes, original_shares, periodic_candidates, refresh_issuer, write_receipt,
)

AMD_ACC = "0000002488-26-000191"
AMD_END = "2026-09-26"
NVDA_END = "2026-07-26"


def filing_xml(cik, end, amount, dimensions="", additional=""):
    return f"""<html xmlns:ix="http://www.xbrl.org/2013/inlineXBRL"
      xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi">
      <xbrli:context id="q"><xbrli:entity>
        <xbrli:identifier>{cik}</xbrli:identifier>{dimensions}
      </xbrli:entity><xbrli:period><xbrli:instant>{end}</xbrli:instant></xbrli:period></xbrli:context>
      <xbrli:context id="cover"><xbrli:entity><xbrli:identifier>{cik}</xbrli:identifier></xbrli:entity>
        <xbrli:period><xbrli:instant>2026-10-28</xbrli:instant></xbrli:period></xbrli:context>
      <xbrli:unit id="shr"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
      <ix:nonFraction id="f-cover" contextRef="cover" unitRef="shr" name="dei:EntityCommonStockSharesOutstanding">1640087251</ix:nonFraction>
      <ix:nonFraction id="f-eq" contextRef="q" unitRef="shr" scale="6" name="us-gaap:CommonStockSharesOutstanding">{amount}</ix:nonFraction>
      {additional}</html>""".encode("utf-8")


class FakeEdgar:
    def __init__(self, share_document=None, offline=False):
        self.share_document = share_document
        self.offline = offline

    def get(self, url, name):
        if self.offline:
            raise TimeoutError("EDGAR request timed out")
        if name.endswith(".htm"):
            return self.share_document
        return (SOURCES / name).read_bytes()


class ResearchRefreshTest(unittest.TestCase):
    registry = read_json(SOURCES / ISSUERS)

    def test_inline_counts_only_the_report_period_ordinary_share_class(self):
        config = self.registry["nvda"]
        dimension = """<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementEquityComponentsAxis">
          us-gaap:CommonStockMember</xbrldi:explicitMember></xbrli:segment>""".replace("\n          ", "")
        xml = filing_xml(config["cik"], NVDA_END, "24,147", dimension)
        metric = inline_period_shares(xml, config["cik"], NVDA_END, config)
        self.assertEqual(metric["value"], 24147)
        self.assertEqual(metric["inlineFactIds"], ["f-eq"])
        self.assertIsNone(inline_period_shares(xml, config["cik"], "2026-10-28", config))
        wrong_class = xml.replace(b"CommonStockMember", b"PreferredStockMember")
        self.assertIsNone(inline_period_shares(wrong_class, config["cik"], NVDA_END, config))
        wrong_issuer = xml.replace(b"0001045810", b"0000002488")
        self.assertIsNone(inline_period_shares(wrong_issuer, config["cik"], NVDA_END, config))
        duplicate = xml.replace(b"</html>", b'<ix:nonFraction contextRef="q" unitRef="shr" scale="6" name="us-gaap:CommonStockSharesOutstanding">24148</ix:nonFraction></html>')
        with self.assertRaisesRegex(ValueError, "Ambiguous"):
            inline_period_shares(duplicate, config["cik"], NVDA_END, config)

    def test_candidate_preserves_release_when_original_shares_are_missing_and_adds_verified_form_once(self):
        with tempfile.TemporaryDirectory() as work:
            directory = Path(work) / "sources"
            shutil.copytree(SOURCES, directory, ignore=shutil.ignore_patterns("updates"))
            manifest = read_json(directory / MANIFEST)
            for record in manifest.values():
                record["updates"] = []
            facts_doc = read_json(directory / manifest["amd"]["facts"]["path"])
            for namespace in facts_doc["facts"].values():
                for metric in namespace.values():
                    metric["units"] = {unit: [row for row in rows if row["accn"] != AMD_ACC]
                                       for unit, rows in metric["units"].items()}
            manifest["amd"]["facts"] = write_receipt(directory, "amd-companyfacts.json", json_bytes(facts_doc))
            (directory / MANIFEST).write_bytes(json_bytes(manifest))
            start = build_data(directory, ["amd"])
            config = self.registry["amd"]
            self.assertEqual(start["companies"]["amd"]["quarters"][-1]["accession"], "0000002488-26-000188")

            xml = filing_xml(config["cik"], AMD_END, "1,640")
            unavailable = FakeEdgar(xml.replace(b"us-gaap:CommonStockSharesOutstanding", b"us-gaap:CommonStockSharesIssued"))
            hold = refresh_issuer(unavailable, directory, "amd", config, start, manifest, "2026-11-30")
            self.assertEqual(hold[0]["status"], "needs-review")
            self.assertIn("ordinary shares", hold[0]["reason"])
            self.assertEqual(payload(build_data(directory, ["amd"])), payload(start))

            valid = FakeEdgar(xml)
            change = refresh_issuer(valid, directory, "amd", config, start, manifest, "2026-11-30")
            self.assertEqual(change[0]["status"], "validated")
            self.assertEqual(change[0]["differences"]["sharesOutstanding"], [None, 1640])
            updated = build_data(directory, ["amd"])
            versions = [row["accession"] for row in updated["companies"]["amd"]["quarters"] if row["end"] == AMD_END]
            self.assertEqual(versions, ["0000002488-26-000188", AMD_ACC])
            self.assertEqual(refresh_issuer(valid, directory, "amd", config, updated, manifest, "2026-12-01"), [])
            self.assertEqual(payload(build_data(directory, ["amd"])), payload(updated))
            with self.assertRaises(TimeoutError):
                refresh_issuer(FakeEdgar(offline=True), directory, "amd", config, updated, manifest, "2026-12-01")
            self.assertEqual(payload(build_data(directory, ["amd"])), payload(updated))

    def test_cutoff_discriminates_amendments_and_statement_discrepancy_blocks_promotion(self):
        original = build_data(SOURCES, ["amd"])
        quarter = next(row for row in original["companies"]["amd"]["quarters"] if row["accession"] == AMD_ACC)
        amended = {"0000002488-26-000999": {"form": "10-Q/A", "reportDate": AMD_END, "filingDate": "2026-11-25"}}
        self.assertEqual(periodic_candidates(amended, original["companies"]["amd"], "2026-11-24", {}), [])
        self.assertEqual(len(periodic_candidates(amended, original["companies"]["amd"], "2026-11-25", {})), 1)
        previous = {"fields": {**quarter["fields"], "totalRevenue": {"value": 13372}}}
        self.assertIn("differences exceed", certified_fields(quarter, previous)["reason"])
        self.assertEqual(certified_fields(quarter, quarter)["differences"], {})
        facts = read_json(SOURCES / "amd-companyfacts.json")["facts"]["us-gaap"]
        report = {"accessionNumber": AMD_ACC, "reportDate": AMD_END, "primaryDocument": "amd-20260926.htm"}
        with self.assertRaisesRegex(ValueError, "disagree"):
            original_shares(FakeEdgar(filing_xml(self.registry["amd"]["cik"], AMD_END, "1,638")),
                            self.registry["amd"], report, facts)


if __name__ == "__main__":
    unittest.main()
