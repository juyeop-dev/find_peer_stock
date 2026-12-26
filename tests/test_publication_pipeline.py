import contextlib
import gzip
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import audit_publication as audit
import publication_stocks as stocks
import watch_publication as monitor


class PublicationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state = self.root / "completed.json"
        self.public = self.root / "dist/data"
        self.data = self.root / "data"
        for module in (audit, stocks, audit.audit_publication_2012):
            edit = patch.object(module, "ROOT", self.root)
            edit.start()
            self.addCleanup(edit.stop)
        redirect = contextlib.redirect_stdout(io.StringIO())
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)

    def write(self, path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        raw = json.dumps(value).encode()
        path.write_bytes(gzip.compress(raw, mtime=0) if path.suffix == ".gz" else raw)

    def test_resume_after_failure_and_invalidation(self):
        first = audit.Checks(self.state, "v1")
        self.assertEqual(first.run("good", "a", lambda: 1), 1)
        with self.assertRaises(ZeroDivisionError):
            first.run("bad", "a", lambda: 1 / 0)
        retry = audit.Checks(self.state, "v1")
        self.assertEqual(retry.run("good", "a", lambda: self.fail("repeated")), 1)
        self.assertEqual(retry.run("bad", "a", lambda: 2), 2)
        self.assertEqual(retry.run("good", "b", lambda: 3), 3)
        self.assertEqual(audit.Checks(self.state, "v2").run("good", "b", lambda: 4), 4)
        self.assertFalse(audit.Checks(self.state, "v2", force=True).done)
        self.state.write_text("{")
        self.assertFalse(audit.Checks(self.state, "v2").done)

    def test_invalid_receipt_requires_new_check(self):
        checks = audit.Checks(self.state, "v1")
        checks.run("good", "x", lambda: 1)
        state = json.loads(self.state.read_bytes())
        state["done"]["good"]["result"] = 2
        self.write(self.state, state)
        self.assertEqual(audit.Checks(self.state, "v1").run("good", "x", lambda: 3), 3)

    def test_year_scope_includes_source_output_calendar_index_and_neighbors(self):
        for year in audit.YEARS:
            self.write(self.data / f"market-closures/{year}.json", {})
        for kind in ("new-highs", "turnover"):
            self.write(self.public / kind / "index.json", {"reports": []})
        def keys():
            return audit.annual_inputs(self.public, audit.pages_data.file_hashes(self.public.parent),
                                       self.data / "generated")
        previous = keys()
        for path, value in [
            (self.data / "new-highs/reports/us/2011-01-04.json", {}),
            (self.public / "turnover/us/2011_01/2011-01-04.json.gz", {}),
            (self.data / "market-closures/2011.json", {"changed": True}),
            (self.public / "new-highs/index.json", {"reports": [{"market": "us", "date": "2011-01-04"}]}),
        ]:
            self.write(path, value)
            current = keys()
            changed = [y for y in audit.YEARS if audit.boundary_keys(previous, y) != audit.boundary_keys(current, y)]
            self.assertEqual(changed, [2010, 2011, 2012])
            previous = current
        self.write(self.data / "generated/turnover/us/2017_01/2017-01-04.json", {})
        self.assertNotEqual(previous[2017], keys()[2017])

    def test_missing_session_fails(self):
        for kind in ("new-highs", "turnover"):
            self.write(self.public / kind / "index.json", {"reports": []})
        with self.assertRaises(AssertionError):
            audit.audit_publication_2012.audit_reports(self.public, 2011, {"korea": {"2011-01-03"}})

    def test_modified_price_fails_even_outside_target_year(self):
        proof = self.data / "information-audit"
        self.write(self.data / "market-closures/2014.json", {"markets": []})
        self.write(proof / "2014/source-price-calendar.json.gz", {"listings": {}})
        self.write(proof / "2014/coverage-results.json", [])
        self.write(proof / "2014/taiwan-official-recovery-2014-12-27.json", {"members": {}})
        value = {"ticker": "ABC", "currency": "USD", "prices": [["2025-01-02", 100, 100]]}
        for year in stocks.EARLY:
            self.write(proof / f"{year}/price-collection.json", {})
            value[f"historical_{year}_extension"] = True
        self.write(self.data / "stock-history/0.json.gz", {"ABC": value})
        out = self.public / "stock-history/ABC.json.gz"
        self.write(out, value)
        self.assertEqual(stocks.verify_prices(self.public)["totals"]["continuous_stock_histories"], 1)
        value["prices"][0][1] = 101
        self.write(out, value)
        with self.assertRaisesRegex(AssertionError, "ABC"):
            stocks.verify_prices(self.public)

    def test_prices_already_stored_before_the_2008_extension_are_counted(self):
        benchmarks = {year: {} for year in stocks.EARLY}
        totals = {year: {"published_observations": 0, "updated_listings": 0} for year in stocks.EARLY}
        row = {"prices": [["2008-12-30", 1, 1], ["2009-01-02", 2, 2]]}
        stocks.verify_early_prices("XYZ", row, benchmarks, totals)
        for year in (2008, 2009):
            self.assertEqual(totals[year], {"published_observations": 1, "updated_listings": 0})
        benchmarks[2008]["XYZ"] = 2
        with self.assertRaises(AssertionError):
            stocks.verify_early_prices("XYZ", row, benchmarks, totals)

    def test_missing_financial_period_fails(self):
        value = {"ticker": "XYZ", "financials": [{"period_end": "2010-03-31"}]}
        self.write(self.data / "stock-information/0.json.gz", {"XYZ": value})
        self.write(self.public / "stock-information/XYZ.json.gz", {"ticker": "XYZ", "financials": []})
        with self.assertRaisesRegex(AssertionError, "financials"):
            stocks.verify_financials(self.public)

    def test_candidate_and_manifest_must_agree_before_reuse(self):
        site = self.public.parent
        self.write(site / "index.html", "ok")
        manifest = site / audit.pages_data.MANIFEST
        self.write(manifest, {"files": audit.pages_data.file_hashes(site)})
        report = self.root / "report.json"
        args = ["verify", "--state", str(self.state), "--report", str(report), "--site", str(site),
                "--manifest-sha256", audit.file_digest(manifest)]
        with patch.object(sys, "argv", args), patch.object(audit, "audit", return_value={}) as verify:
            audit.main()
            verify.assert_called_once()
            self.write(site / "index.html", "changed")
            with self.assertRaisesRegex(AssertionError, "Candidate files"):
                audit.main()
            self.write(manifest, {"files": audit.pages_data.file_hashes(site)})
            with self.assertRaisesRegex(AssertionError, "Unexpected Pages manifest"):
                audit.main()
            verify.assert_called_once()
        self.assertEqual(json.loads(report.read_bytes())["status"], "failed")

    def test_live_history_must_match_expected_hash(self):
        pages = audit.pages_data
        samples = [f"data/new-highs/korea/{year}-01-02.json.gz" for year in audit.YEARS]
        files = {path: audit.hashlib.sha256(b"ok").hexdigest() for path in
                 ["index.html", "404.html", pages.STOCK_INDEX, pages.CREDIT, pages.PACKED_REPLAY, *samples,
                  "data/stock-history/005930.KS.delta-v1.json.gz"]}
        with patch.object(pages, "check_live_manifest", return_value={"files": files, "source_commit": "abc"}), \
             patch.object(pages, "credit_snapshot"), patch.object(pages, "replay_snapshot"), \
             patch.object(pages.gzip, "decompress", return_value=b"ok"), patch.object(pages, "read_published", return_value=b"ok"):
            pages.verify_live("base", "hash")
            files[pages.PACKED_REPLAY] = "wrong"
            with self.assertRaisesRegex(ValueError, "chart-replay"):
                pages.verify_live("base", "hash")
            files[pages.PACKED_REPLAY] = files[pages.CREDIT]
            files[samples[0]] = "wrong"
            with self.assertRaisesRegex(ValueError, "2004-01-02"):
                pages.verify_live("base", "hash")
            del files[samples[0]]
            with self.assertRaisesRegex(ValueError, "Missing history"):
                pages.verify_live("base", "hash")

    def test_monitor_requires_real_deployment_and_live_files(self):
        run = dict(id=1, head_sha="abc", run_attempt=1, html_url="url", status="completed", conclusion="success")
        def step(name, outcome):
            return {"name": name, "status": "completed", "conclusion": outcome}
        for deploy, live, expected in [("skipped", "skipped", "not-published"),
                                       ("success", "skipped", "published-unverified"),
                                       ("success", "success", "verified")]:
            jobs = [{"steps": [step(monitor.PUBLISH, deploy), step(monitor.LIVE, live)]}]
            self.assertEqual(monitor.summarize(run, jobs)["status"], expected)

    def test_full_workflows_share_audit_and_single_push_owner(self):
        workflows = ROOT / ".github/workflows"
        regular = (workflows / "build-site.yml").read_text(encoding="utf8")
        prepared = (workflows / "deploy-prepared-snapshots.yml").read_text(encoding="utf8")
        self.assertNotIn("\n  push:", regular)
        self.assertIn("\n  push:", prepared)
        for workflow in (regular, prepared):
            self.assertIn("uses: ./.github/workflows/verify-history.yml", workflow)
            self.assertIn("needs: [build, verify]", workflow)
            self.assertNotIn("scripts/audit_publication_201", workflow)
            self.assertIn("verify-live", workflow)
        self.assertIn("needs.verify.result == 'success'", prepared)
        self.assertIn("steps.plan.outputs.mode != 'full'", prepared)
