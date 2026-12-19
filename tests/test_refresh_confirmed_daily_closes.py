from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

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
                self.assertEqual(closes.collection_markets("korea", now), expected)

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
        now = datetime(2026, 12, 18, 15, 50, tzinfo=closes.KST)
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
