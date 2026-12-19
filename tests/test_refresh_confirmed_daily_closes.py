from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_confirmed_daily_closes as closes
import stock_chart_history as charts


class ConfirmedCloseTests(unittest.TestCase):
    def test_korean_window_uses_seoul_trading_date(self):
        for utc, expected in [
            ("2026-12-18T06:29:59", set()),
            ("2026-12-18T06:49:59", set()),
            ("2026-12-18T06:50:00", {"korea"}),
            ("2026-12-18T14:59:59", {"korea"}),
            ("2026-12-18T15:00:00", set()),
            ("2026-12-19T06:50:00", set()),
            ("2026-12-25T06:50:00", set()),  # Scheduled KRX holiday
        ]:
            with self.subTest(utc=utc):
                now = datetime.fromisoformat(utc).replace(tzinfo=timezone.utc)
                self.assertEqual(set(closes.collection_sessions("korea", now)), expected)

    def test_market_slots_follow_local_dates_and_independent_dst_changes(self):
        for market, utc in [
            ("japan", "2026-12-18T06:50"), ("china", "2026-12-18T07:20"),
            ("europe", "2026-12-18T17:00"), ("us", "2026-12-18T21:30"),
            ("europe", "2026-07-10T16:00"), ("us", "2026-07-10T20:30"),
            ("europe", "2026-03-13T17:00"), ("us", "2026-03-13T20:30"),
        ]:
            with self.subTest(market=market, utc=utc):
                now = datetime.fromisoformat(utc).replace(tzinfo=timezone.utc)
                self.assertEqual(closes.collection_sessions(market, now - timedelta(seconds=1)), {})
                self.assertEqual(closes.collection_sessions(market, now), {market: utc[:10]})
        self.assertEqual(closes.collection_sessions("us", datetime(2026, 12, 25, 22, tzinfo=timezone.utc)), {})
        self.assertEqual(closes.collection_sessions("japan", datetime(2026, 12, 31, 7, tzinfo=timezone.utc)), {})

    def test_archive_keys_and_provider_symbols_share_market(self):
        for market, tickers in {
            "korea": ["005930.KS", "035900.KQ"], "us": ["AAPL", "BRK.B"],
            "japan": ["285A.T"], "china": ["600000.SS", "000002.SZ"],
            "europe": ["LSE:VOD", "XETR:SAP", "SIX:NESN", "EURONEXT:MC", "MC.PA", "ASML.AS"],
            "other": ["2330.TW", "7967.TWO", "0700.HK"],
        }.items():
            for ticker in tickers:
                self.assertEqual(closes.market_for(ticker), market)
                self.assertEqual(closes.market_for(closes.yahoo_symbol(ticker) or ticker), market)

    def test_automatic_backup_retries_stale_market_without_refetching_confirmed_markets(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder)
            roster = output / "roster.json"
            roster.write_text(json.dumps([{"ticker": ticker} for ticker in
                                          ("005930.KS", "7203.T", "000002.SZ", "AAPL", "XETR:SAP", "0700.HK")]))
            args = ["refresh", "--market", "auto", "--roster", str(roster), "--output", folder]
            day = "2026-12-18"
            stale = {"7203.T"}
            def batch(symbols):
                return {s: {"closes": [["2026-12-17" if s in stale else day, 100]]} for s in symbols}
            with (patch.object(sys, "argv", args), patch.object(closes, "datetime") as clock,
                  patch.object(closes, "get_batch", side_effect=batch) as fetch):
                clock.now.return_value = datetime(2026, 12, 18, 6, 50, tzinfo=timezone.utc)
                with self.assertRaisesRegex(SystemExit, "japan"):
                    closes.main()
                self.assertEqual(json.loads((output / "last-success.json").read_text()), {"korea": day})
                stale.clear()
                for minute, expected in [(0, ["7203.T"]), (20, ["000002.SZ"]), (30, [])]:
                    clock.now.return_value = datetime(2026, 12, 18, 7, minute, tzinfo=timezone.utc)
                    fetch.reset_mock()
                    closes.main()
                    self.assertEqual([s for call in fetch.call_args_list for s in call.args[0]], expected)

    def test_partial_closes_are_saved_but_do_not_suppress_a_retry(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder)
            roster = output / "roster.json"
            roster.write_text(json.dumps([{"ticker": "AAPL"}, {"ticker": "MSFT"}]))
            args = ["refresh", "--market", "auto", "--roster", str(roster), "--output", folder]
            today = {"closes": [["2026-12-18", 100]]}
            stale = {"closes": [["2026-12-17", 99]]}
            with (patch.object(sys, "argv", args), patch.object(closes, "datetime") as clock,
                  patch.object(closes, "get_batch", side_effect=[{"AAPL": today, "MSFT": stale},
                                                                 {"AAPL": today, "MSFT": today}]) as fetch):
                clock.now.return_value = datetime(2026, 12, 18, 21, 30, tzinfo=timezone.utc)
                closes.main()
                self.assertEqual(json.loads(gzip.decompress((output / "1.json.gz").read_bytes()))["AAPL"], today)
                self.assertEqual(json.loads((output / "last-success.json").read_text()), {})
                closes.main()
                closes.main()
                self.assertEqual(fetch.call_count, 2)
                self.assertEqual(json.loads((output / "last-success.json").read_text()), {"us": "2026-12-18"})

    def test_filter_before_fetch_and_keep_other_markets_in_shared_shards(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder)
            roster = output / "roster.json"
            roster.write_text(json.dumps([{"ticker": t} for t in ("005930.KS", "035900.KQ", "0700.HK")]))
            # All three tickers share shard 0. Even expired rows outside the run must survive.
            old = {"currency": "HKD", "closes": [["2025-01-02", 10]]}
            shard = output / "0.json.gz"
            shard.write_bytes(gzip.compress(json.dumps({"0700.HK": old}).encode()))
            args = ["refresh", "--roster", str(roster), "--output", folder]
            with patch.object(closes, "datetime") as clock, patch.object(closes, "get_batch") as fetch:
                clock.now.return_value = datetime(2026, 12, 18, 6, 50, tzinfo=timezone.utc)
                new = {"currency": "KRW", "closes": [["2026-12-18", 100]]}
                fetch.side_effect = lambda symbols: {symbol: new for symbol in symbols}
                with patch.object(sys, "argv", args + ["--market", "korea"]):
                    closes.main()
                fetch.assert_called_once_with(["005930.KS", "035900.KQ"])
                self.assertEqual(json.loads(gzip.decompress(shard.read_bytes())),
                                 {"005930.KS": new, "035900.KQ": new, "0700.HK": old})

                for market, hour in [("international", 7), ("all", 5), ("korea", 5)]:
                    fetch.reset_mock()
                    clock.now.return_value = datetime(2026, 12, 18, hour, tzinfo=timezone.utc)
                    with patch.object(sys, "argv", args + ["--market", market]):
                        closes.main()
                    if market == "korea":
                        fetch.assert_not_called()
                    else:
                        fetch.assert_called_once_with(["0700.HK"])

    def test_today_requires_provider_confirmation_even_after_scheduled_start(self):
        now = datetime(2026, 12, 18, 15, 50, tzinfo=ZoneInfo("Asia/Seoul"))
        symbol = "005930.KS"
        end = int(now.replace(minute=30).timestamp())
        meta = {"symbol": symbol, "instrumentType": "EQUITY", "currency": "KRW",
                "exchangeTimezoneName": "Asia/Seoul", "currentTradingPeriod": {"regular": {"end": end}}}
        result = {"meta": meta, "timestamp": [int((now - timedelta(days=i)).timestamp()) for i in (2, 1, 0)],
                  "indicators": {"quote": [{"close": [10, 11, 12]}]}}
        response = {"spark": {"result": [{"symbol": symbol, "response": [result]}]}}
        with (patch.object(closes, "fetch_json", return_value=response),
              patch.object(charts, "datetime", wraps=datetime) as clock):
            clock.now.return_value = now
            for market_time, expected in [(end - 1, "2026-12-17"), (end, "2026-12-18")]:
                meta["regularMarketTime"] = market_time
                self.assertEqual(closes.get_batch([symbol])[symbol]["closes"][-1][0], expected)
            # A later exchange close overrides the normal collection time.
            meta["currentTradingPeriod"]["regular"]["end"] = end + 3600
            meta["regularMarketTime"] = int(now.timestamp())
            self.assertEqual(closes.get_batch([symbol])[symbol]["closes"][-1][0], "2026-12-17")
