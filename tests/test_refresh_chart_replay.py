from copy import deepcopy
from datetime import datetime, timezone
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
