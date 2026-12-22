from copy import deepcopy
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import unittest
from unittest.mock import patch

from scripts import refresh_chart_replay as replay


def market(ticker, end):
    return {"ticker": ticker, "currency": "KRW" if ticker == "^KS11" else "USD",
            "source_url": "source", "bars": [
                {"date": f"2026-12-{day}", "open": 10, "high": 11, "low": 9,
                 "close": 10, "adjusted_close": 10, "volume": 123}
                for day in range(14, end + 1)]}


class ReplayRefreshTests(unittest.TestCase):
    def test_kospi_requires_publication_buffer_and_confirmed_index(self):
        now = datetime(2026, 12, 22, 6, 50, tzinfo=timezone.utc)
        items = ''.join(f'<item data="{(now - timedelta(days=i)):%Y%m%d}|10|11|9|10|123"/>'
                        for i in range(260, -2, -1))
        xml = f'<root><chartdata symbol="KOSPI">{items}</chartdata></root>'.encode()
        index = market("^KS11", 22)["bars"][-1]
        row = {"date": "2026-12-22", "status": "open", "markets": [{"market": "KOSPI", "index": index}]}

        def latest(at):
            with patch.object(replay.urllib.request, "urlopen", return_value=BytesIO(xml)), \
                    patch.object(replay.Path, "read_bytes", return_value=json.dumps({"history": [row]})), \
                    patch.object(replay, "FIRST_KOSPI_SESSION", "2026-12-01"):
                return replay.collect_kospi(at)["bars"][-1]["date"]

        self.assertEqual(latest(now), "2026-12-21")
        row["status"] = "closed"
        self.assertEqual(latest(now - timedelta(minutes=1)), "2026-12-21")
        self.assertEqual(latest(now), "2026-12-22")
        index["close"] = 11
        with self.assertRaises(ValueError):
            latest(now)

    def test_gold_local_close_and_evening_restart_in_both_seasons(self):
        for month, utc_hour in [(6, 21), (12, 22)]:
            now = datetime(2026, month, 22, utc_hour, 20, tzinfo=timezone.utc)
            midnight = now.astimezone(replay.ZoneInfo("America/New_York")).replace(hour=0, minute=0)
            stamps = [(midnight - timedelta(days=i)).timestamp() for i in range(260, -1, -1)]
            stamps.append((midnight + timedelta(hours=18)).timestamp())
            quote = {key: [10] * len(stamps) for key in ("open", "high", "low", "close")}
            result = {"meta": {"symbol": "GC=F", "currency": "USD"}, "timestamp": stamps,
                      "indicators": {"quote": [quote]}}

            def latest(at):
                return replay.parse_yahoo_replay({"chart": {"result": [result]}}, *replay.SYMBOLS[1],
                                                 "source", at)["bars"][-1]["date"]

            self.assertLess(latest(now - timedelta(minutes=1)), now.date().isoformat())
            self.assertEqual(latest(now), now.date().isoformat())
            self.assertEqual(latest(now + timedelta(hours=1)), now.date().isoformat())

    def test_append_only_preserves_verified_history_and_metadata(self):
        current = market("^KS11", 17)
        current["prior_snapshots"] = ["retained"]
        fresh = market("^KS11", 18)
        fresh["bars"][0]["volume"] = None
        self.assertTrue(replay.append_sessions(current, fresh))
        self.assertEqual(current["bars"], market("^KS11", 18)["bars"])
        self.assertEqual(current["prior_snapshots"], ["retained"])
        self.assertFalse(replay.append_sessions(current, fresh))
        self.assertFalse(replay.append_sessions(current, market("^KS11", 17)))

    def test_invalid_boundary_or_order_does_not_mutate_archive(self):
        current = market("^KS11", 17)
        for change in ("price", "gap", "duplicate", "ticker"):
            with self.subTest(change=change):
                fresh = market("^KS11", 18)
                if change == "price":
                    fresh["bars"][-2]["close"] += 1
                elif change == "gap":
                    fresh["bars"].pop(-2)
                elif change == "duplicate":
                    fresh["bars"].append(fresh["bars"][-1])
                else:
                    fresh["ticker"] = "GC=F"
                with self.assertRaises(ValueError):
                    replay.append_sessions(current, fresh)
                self.assertEqual(current, market("^KS11", 17))

    @patch.object(replay, "collect", side_effect=OSError("unavailable"))
    @patch.object(replay, "collect_kospi", return_value=market("^KS11", 18))
    def test_independent_markets_and_local_day_cutoffs(self, kospi, gold):
        snapshot = {"markets": [market("^KS11", 17), market("GC=F", 17)]}
        # Saturday in Seoul, still Friday in New York.
        now = datetime(2026, 12, 18, 17, tzinfo=timezone.utc)
        self.assertTrue(replay.update_snapshot(snapshot, now))
        kospi.assert_called_once()
        gold.assert_not_called()
        self.assertEqual(snapshot["markets"][0], market("^KS11", 18))
        saved = deepcopy(snapshot)
        self.assertFalse(replay.update_snapshot(snapshot, now.replace(day=20)))
        gold.assert_called_once()
        kospi.assert_called_once()
        self.assertEqual(saved, snapshot)

    @patch.object(replay, "collect", return_value=market("GC=F", 18))
    @patch.object(replay, "collect_kospi", side_effect=ValueError("bad data"))
    def test_gold_can_advance_during_kospi_outage(self, kospi, gold):
        snapshot = {"markets": [market("^KS11", 17), market("GC=F", 17)]}
        self.assertTrue(replay.update_snapshot(snapshot, datetime(2026, 12, 20, tzinfo=timezone.utc)))
        self.assertEqual(snapshot["markets"], [market("^KS11", 17), market("GC=F", 18)])
