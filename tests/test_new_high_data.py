from __future__ import annotations

import copy
import gzip
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import generate_new_high_data as new_highs  # noqa: E402


class NewHighDataTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.generated = self.root / "generated"
        self.frontend = self.root / "frontend"
        self.markets = {
            "schema_version": 1,
            "markets": [{
                "id": "korea", "label": "한국", "timezone": "Asia/Seoul", "default_exchange": "KOSPI",
                "exchanges": [{"id": "KOSPI", "label": "코스피"}, {"id": "KOSDAQ", "label": "코스닥"}],
            }],
        }
        self.write(self.source / "markets.json", self.markets)
        self.report = {
            "schema_version": 1, "market": "korea", "date": "2026-09-09",
            "category_reasons": {"반도체": "검증용 공통 사유"},
            "sources": [{"label": "검증용 자료", "url": "https://example.com/report"}],
            "entries": [{
                "ticker": "TEST1.KS", "name": "검증용 기업", "exchange": "KOSPI", "category": "반도체",
                "high_type": "all_time", "reason": "검증용 공통 사유", "description": "검증용 기업 설명", "change_pct": 1.5,
            }],
        }

    @staticmethod
    def write(path: Path, payload: dict) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    def write_report(self, payload: dict, market: str = "korea", filename: str | None = None) -> Path:
        path = self.source / "reports" / market / (filename or f"{payload['date']}.json")
        self.write(path, payload)
        return path

    def generate(self) -> dict:
        return new_highs.generate_new_high_data(self.source, self.generated, self.frontend)

    @staticmethod
    def read_published(path: Path) -> dict:
        raw = path.read_bytes() if path.exists() else path.with_suffix(".json.gz").read_bytes()
        return json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)

    def test_deployed_korea_market_defaults_to_all_exchanges(self) -> None:
        markets = new_highs.load_markets(new_highs.SOURCE_DIR)
        korea = next(market for market in markets if market["id"] == "korea")
        self.assertEqual(korea["default_exchange"], "all")

    def test_japan_october_second_archive_has_verified_advantest_close(self) -> None:
        path = new_highs.SOURCE_DIR / "reports" / "japan" / "2026-10-02.json"
        report = json.loads(path.read_text(encoding="utf-8"))
        markets = {market["id"]: market for market in new_highs.load_markets(new_highs.SOURCE_DIR)}
        new_highs.validate_report(report, path, new_highs.SOURCE_DIR / "reports", markets)
        self.assertEqual(len(report["entries"]), 47)
        self.assertEqual(sum(entry["high_type"] == "all_time" for entry in report["entries"]), 26)
        self.assertEqual(sum(entry["high_type"] == "52_week" for entry in report["entries"]), 21)
        advantest = next(entry for entry in report["entries"] if entry["ticker"] == "6857.T")
        self.assertEqual(advantest["session_close"], 38630)
        self.assertEqual(advantest["high_verification"]["close"], 38630)
        self.assertEqual([peer["ticker"] for peer in advantest["peers"]],
                         ["089030.KQ", "232140.KQ", "003160.KS"])

    def test_empty_archive_has_markets_and_no_invented_reports(self) -> None:
        index = self.generate()
        self.assertEqual(index, {**self.markets, "reports": [], "closures": []})
        self.assertEqual(list((self.generated / "new-highs").rglob("*.json")),
                         [self.generated / "new-highs" / "index.json"])
        self.assertEqual((self.frontend / "new-highs" / "index.json").read_bytes(),
                         (self.generated / "new-highs" / "index.json").read_bytes())

    def test_daily_append_keeps_history_counts_exchanges_and_peer_data(self) -> None:
        peer_files = [self.generated / "stocks" / "3026.TW.json", self.frontend / "stocks" / "3026.TW.json",
                      self.generated / "index.json", self.frontend / "index.json"]
        for peer_file in peer_files:
            self.write(peer_file, {"sentinel": "existing peer data"})
        initial_bytes = {path: path.read_bytes() for path in peer_files}
        self.write_report(self.report)
        self.generate()
        next_report = copy.deepcopy(self.report)
        next_report["date"] = "2026-09-10"
        next_report["entries"].extend([
            {**self.report["entries"][0], "ticker": "TEST2.KS", "high_type": "52_week"},
            {**self.report["entries"][0], "ticker": "TEST3.KQ", "exchange": "KOSDAQ", "high_type": "52_week"},
        ])
        self.write_report(next_report)
        index = self.generate()
        self.assertEqual([row["date"] for row in index["reports"]], ["2026-09-10", "2026-09-09"])
        latest = index["reports"][0]
        self.assertEqual(latest["counts"], {"total": 3, "high_52_week": 2, "high_all_time": 1})
        self.assertEqual(latest["exchanges"]["KOSPI"], {"total": 2, "high_52_week": 1, "high_all_time": 1})
        self.assertEqual(latest["exchanges"]["KOSDAQ"], {"total": 1, "high_52_week": 1, "high_all_time": 0})
        for destination in (self.generated, self.frontend):
            archived = destination / "new-highs" / "korea" / "2026-09-09.json"
            self.assertEqual(self.read_published(archived), self.report)
        first_index_bytes = (self.generated / "new-highs" / "index.json").read_bytes()
        self.generate()
        self.assertEqual(first_index_bytes, (self.generated / "new-highs" / "index.json").read_bytes())
        for path, original in initial_bytes.items():
            self.assertEqual(path.read_bytes(), original)

    def test_explicit_empty_report_is_a_recorded_zero_result_day(self) -> None:
        report = {"schema_version": 1, "market": "korea", "date": "2026-09-09", "entries": []}
        self.write_report(report)
        index = self.generate()
        self.assertEqual(len(index["reports"]), 1)
        zero = {"total": 0, "high_52_week": 0, "high_all_time": 0}
        self.assertEqual(index["reports"][0]["counts"], zero)
        self.assertEqual(index["reports"][0]["exchanges"], {"KOSPI": zero, "KOSDAQ": zero})

    def test_rejects_reported_zero_session_volume(self) -> None:
        report = copy.deepcopy(self.report)
        report["entries"][0]["session_volume"] = 0
        self.write_report(report)
        with self.assertRaisesRegex(new_highs.NewHighDataError, "session_volume"):
            self.generate()

    def test_publishes_catalog_peers_and_preserves_explicit_peers(self) -> None:
        self.write(self.source / "peer-map.json", {
            "schema_version": 1,
            "peers_by_ticker": {"TEST1.KS": [{"ticker": "PEER.KS", "name": "국내 비교 기업"}]},
        })
        self.write_report(self.report)
        self.generate()
        path = self.generated / "new-highs" / "korea" / "2026-09-09.json"
        published = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(published["entries"][0]["peers"], [{"ticker": "PEER.KS", "name": "국내 비교 기업"}])
        explicit = copy.deepcopy(self.report)
        explicit["entries"][0]["peers"] = [{"ticker": "OTHER.KS", "name": "직접 입력 peer"}]
        self.write_report(explicit)
        self.generate()
        published = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(published["entries"][0]["peers"], explicit["entries"][0]["peers"])

    def test_period_returns_require_report_date_and_close_basis(self) -> None:
        report = copy.deepcopy(self.report)
        report["entries"][0]["period_returns"] = {
            "1m": {"change_pct": 8.0, "start_date": "2026-08-10", "end_date": "2026-09-09",
                   "basis": "close_to_close"},
        }
        self.write_report(report)
        self.generate()
        report["entries"][0]["period_returns"]["1m"]["basis"] = "unknown"
        self.write_report(report)
        with self.assertRaisesRegex(new_highs.NewHighDataError, "close_to_close"):
            self.generate()

    def test_source_proven_weekday_gaps_are_published_as_market_closures(self) -> None:
        report = copy.deepcopy(self.report)
        report["date"] = "2026-09-28"
        report["source_metadata"] = {
            "scanner_exchanges": ["KRX"],
            "latest_session_by_exchange": {"KRX": "2026-09-28"},
            "previous_session_by_exchange": {"KRX": "2026-09-23"},
        }
        self.write_report(report)
        index = self.generate()
        self.assertEqual(index["closures"], [
            {"market": "korea", "date": "2026-09-25", "label": "휴장"},
            {"market": "korea", "date": "2026-09-24", "label": "휴장"},
        ])

    def test_official_closure_is_visible_before_next_trading_report(self) -> None:
        self.write(self.root / "market-closures" / "2026.json", {
            "schema_version": 1, "year": 2026, "markets": [{
                "market": "korea", "source_urls": ["https://example.com/krx"],
                "dates": {"2026-10-05": "개천절 대체공휴일"},
            }],
        })
        expected = {"market": "korea", "date": "2026-10-05", "label": "휴장",
                    "reason": "개천절 대체공휴일"}
        self.assertEqual(self.generate()["closures"], [expected])
        report = copy.deepcopy(self.report)
        report["date"] = "2026-10-05"
        self.write_report(report)
        self.assertEqual(self.generate()["closures"], [])

    def test_multi_exchange_market_closes_only_when_every_exchange_skips_date(self) -> None:
        report = copy.deepcopy(self.report)
        report["date"] = "2026-09-14"
        report["source_metadata"] = {
            "scanner_exchanges": ["ONE", "TWO"],
            "latest_session_by_exchange": {"ONE": "2026-09-14", "TWO": "2026-09-14"},
            "previous_session_by_exchange": {"ONE": "2026-09-11", "TWO": "2026-09-10"},
        }
        self.write_report(report)
        self.assertEqual(self.generate()["closures"], [])

    def test_missing_reports_do_not_invent_market_closures(self) -> None:
        first = copy.deepcopy(self.report)
        first["date"] = "2026-09-21"
        second = copy.deepcopy(self.report)
        second["date"] = "2026-09-28"
        self.write_report(first)
        self.write_report(second)
        self.assertEqual(self.generate()["closures"], [])

    def test_registered_report_takes_precedence_over_conflicting_closure_gap(self) -> None:
        open_report = copy.deepcopy(self.report)
        open_report["date"] = "2026-09-25"
        next_report = copy.deepcopy(self.report)
        next_report["date"] = "2026-09-28"
        next_report["source_metadata"] = {
            "scanner_exchanges": ["KRX"],
            "latest_session_by_exchange": {"KRX": "2026-09-28"},
            "previous_session_by_exchange": {"KRX": "2026-09-23"},
        }
        self.write_report(open_report)
        self.write_report(next_report)
        self.assertEqual(self.generate()["closures"], [
            {"market": "korea", "date": "2026-09-24", "label": "휴장"},
        ])

    def test_invalid_previous_session_metadata_is_rejected(self) -> None:
        report = copy.deepcopy(self.report)
        report["source_metadata"] = {
            "scanner_exchanges": ["KRX"],
            "latest_session_by_exchange": {"KRX": report["date"]},
            "previous_session_by_exchange": {"OTHER": "2026-09-08"},
        }
        self.write_report(report)
        with self.assertRaises(new_highs.NewHighDataError):
            self.generate()

    def test_session_cap_is_dated_and_separate_from_current_cap(self) -> None:
        self.write_report(self.report)
        day = self.report["date"]
        cap = dict(date=day, market_cap=1000, market_cap_currency="KRW", source="KRX")
        supplement = self.source / "session-caps.json.gz"
        supplement.write_bytes(gzip.compress(json.dumps({"korea": {day: {
            "KOSPI:TEST1.KS": cap, "KOSDAQ:TEST1.KS": {**cap, "market_cap": 1}
        }}}).encode()))
        current = SimpleNamespace(value=9000, currency="KRW", value_usd=6, source="TradingView")
        new_highs.generate_new_high_data(self.source, self.generated, self.frontend,
                                         market_caps={"TEST1.KS": current})
        self.generate()
        record = self.read_published(self.frontend / "new-highs/korea" / f"{day}.json")["entries"][0]
        self.assertEqual(record["session_cap"], cap)
        self.assertEqual(record["market_cap"], current.value)
        self.report["entries"][0]["session_cap"] = {**cap, "date": "2026-09-08"}
        self.write_report(self.report)
        with self.assertRaisesRegex(new_highs.NewHighDataError, "wrong session"):
            self.generate()

    def test_market_cap_is_published_without_changing_source_and_is_preserved(self) -> None:
        self.write_report(self.report)
        fetched_at = "2026-09-15T10:00:00+09:00"
        caps = {
            "TEST1.KS": SimpleNamespace(
                value=123_000_000_000,
                currency="KRW",
                value_usd=92_000_000,
                source="TradingView",
            ),
        }
        new_highs.generate_new_high_data(
            self.source,
            self.generated,
            self.frontend,
            market_caps=caps,
            market_cap_fetched_at=fetched_at,
        )

        source_entry = json.loads(
            (self.source / "reports" / "korea" / "2026-09-09.json").read_text(encoding="utf-8")
        )["entries"][0]
        self.assertNotIn("market_cap", source_entry)
        for destination in (self.generated, self.frontend):
            published_entry = self.read_published(destination / "new-highs" / "korea" / "2026-09-09.json")["entries"][0]
            self.assertEqual(published_entry["market_cap"], 123_000_000_000)
            self.assertEqual(published_entry["market_cap_currency"], "KRW")
            self.assertEqual(published_entry["market_cap_usd"], 92_000_000)
            self.assertEqual(published_entry["market_cap_fetched_at"], fetched_at)

        # The archive-only prebuild does not fetch, so it must retain the last fetched values.
        self.generate()
        preserved_entry = json.loads(
            (self.generated / "new-highs" / "korea" / "2026-09-09.json").read_text(encoding="utf-8")
        )["entries"][0]
        self.assertEqual(preserved_entry["market_cap"], 123_000_000_000)
        self.assertEqual(preserved_entry["market_cap_fetched_at"], fetched_at)

    def test_invalid_reports_fail_before_changing_published_archive(self) -> None:
        self.write_report(self.report)
        self.generate()
        original = {path: path.read_bytes() for directory in (self.generated, self.frontend) for path in directory.rglob("*.json")}
        cases = [
            ("impossible date", {"date": "2026-02-30"}),
            ("noncanonical date", {"date": "20260910"}),
            ("unknown market", {"market": "unknown"}),
            ("wrong schema", {"schema_version": True}),
            ("entries missing", {"entries": None}),
            ("unsafe URL", {"sources": [{"label": "bad", "url": "javascript:alert(1)"}]}),
            ("relative URL", {"sources": [{"label": "bad", "url": "/report"}]}),
            ("URL credentials", {"sources": [{"label": "bad", "url": "https://user:password@example.com"}]}),
            ("unused category reason", {"category_reasons": {"unknown": "reason"}}),
        ]
        for field, value in [("reason", " "), ("name", ""), ("exchange", "UNKNOWN"),
                             ("high_type", "daily"), ("description", []), ("change_pct", True),
                             ("change_pct", float("nan"))]:
            entry = {**self.report["entries"][0], field: value}
            cases.append((f"invalid {field}: {value}", {"entries": [entry]}))
        for field, value in [("session_open", 0), ("session_close", -1), ("session_close", float("inf")),
                             ("session_close", None)]:
            entry = {**self.report["entries"][0], field: value}
            cases.append((f"invalid {field}: {value}", {"entries": [entry]}))
        for value in ("usd", "US", "USDT", 123):
            entry = {**self.report["entries"][0], "currency": value}
            cases.append((f"invalid currency: {value}", {"entries": [entry]}))
        cases.append(("duplicate ticker across high types", {"entries": [
            self.report["entries"][0], {**self.report["entries"][0], "ticker": "test1.ks", "high_type": "52_week"},
        ]}))
        for label, updates in cases:
            with self.subTest(label=label):
                report = {**copy.deepcopy(self.report), "date": "2026-09-10", **updates}
                self.write_report(report, filename="2026-09-10.json")
                with self.assertRaises(new_highs.NewHighDataError):
                    self.generate()
                for path, contents in original.items():
                    self.assertEqual(path.read_bytes(), contents)
                self.assertFalse((self.generated / "new-highs" / "korea" / "2026-09-10.json").exists())

    def test_report_folder_and_filename_must_match_payload(self) -> None:
        path = self.write_report(self.report, filename="2026-09-08.json")
        with self.assertRaisesRegex(new_highs.NewHighDataError, "filename"):
            self.generate()
        path.unlink()
        self.write_report(self.report, market="us")
        with self.assertRaisesRegex(new_highs.NewHighDataError, "folder"):
            self.generate()

    def test_new_market_works_from_configuration_without_code_changes(self) -> None:
        self.markets["markets"].append({
            "id": "future-market", "label": "추가 시장", "timezone": "UTC", "default_exchange": "TEST",
            "exchanges": [{"id": "TEST", "label": "검증용 거래소"}],
        })
        self.write(self.source / "markets.json", self.markets)
        report = copy.deepcopy(self.report)
        report["market"] = "future-market"
        report["entries"][0]["exchange"] = "TEST"
        self.write_report(report, market="future-market")
        index = self.generate()
        self.assertEqual(index["reports"][0]["market"], "future-market")
        published = self.frontend / "new-highs" / "future-market" / "2026-09-09.json.gz"
        self.assertTrue(published.is_file())
        self.assertEqual(json.loads(gzip.decompress(published.read_bytes()))["entries"][0]["exchange"], "TEST")

    def test_invalid_market_configuration_is_rejected(self) -> None:
        for field, value in [("id", "../outside"), ("default_exchange", "UNKNOWN"), ("exchanges", []),
                             ("timezone", "Invalid/Nowhere"), ("timezone", "../Asia/Seoul")]:
            with self.subTest(field=field):
                markets = copy.deepcopy(self.markets)
                markets["markets"][0][field] = value
                self.write(self.source / "markets.json", markets)
                with self.assertRaises(new_highs.NewHighDataError):
                    self.generate()
                self.assertFalse(self.generated.exists())

    def test_all_exchanges_can_be_the_market_default(self) -> None:
        self.markets["markets"][0]["default_exchange"] = "all"
        self.write(self.source / "markets.json", self.markets)
        self.write_report(self.report)
        index = self.generate()
        self.assertEqual(index["markets"][0]["default_exchange"], "all")
        self.assertEqual(set(index["reports"][0]["exchanges"]), {"KOSPI", "KOSDAQ"})

    def test_regular_generator_copies_new_highs_with_peer_data(self) -> None:
        import generate_static_data as stock_data

        self.write_report(self.report)
        args = Namespace(now="2026-09-09T10:00:00+09:00", seed_dir=self.source, company_info_dir=self.source,
                         output_dir=self.generated, frontend_data_dir=self.frontend, new_high_source_dir=self.source,
                         copy_to_frontend=True, no_fetch=True, defer_reports=False,
                         turnover_source_dir=self.source / "turnover")

        def write_peer_files(*_args, **_kwargs) -> None:
            self.write(self.generated / "stocks" / "3026.TW.json", {"sentinel": "peer stock"})
            self.write(self.generated / "index.json", {"sentinel": "peer index"})

        with (
            patch.object(stock_data, "parse_args", return_value=args),
            patch.object(stock_data, "load_seed_configs", return_value=[]),
            patch.object(stock_data, "load_company_info", return_value={}),
            patch.object(stock_data, "build_catalog", return_value={"companies": {}}),
            patch.object(stock_data, "write_static_data", side_effect=write_peer_files),
            patch.object(stock_data, "generate_turnover_data"),
        ):
            args.defer_reports = True
            stock_data.main()
            self.assertTrue((self.frontend / "stocks" / "3026.TW.json").is_file())
            self.assertTrue((self.generated / "new-highs" / "korea" / "2026-09-09.json").is_file())
            self.assertFalse((self.frontend / "new-highs" / "korea" / "2026-09-09.json").exists())
            args.defer_reports = False
            stock_data.main()
        self.assertEqual(json.loads((self.frontend / "index.json").read_text()), {"sentinel": "peer index"})
        self.assertTrue((self.frontend / "stocks" / "3026.TW.json").is_file())
        self.assertTrue((self.frontend / "new-highs" / "korea" / "2026-09-09.json").is_file())
        index = json.loads((self.frontend / "new-highs" / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(index["reports"][0]["counts"]["high_all_time"], 1)


if __name__ == "__main__":
    unittest.main()
