import unittest
from scripts.backfill_reported_history import delta, merge, mops_table


class ReportedHistoryTest(unittest.TestCase):
    def test_difference_only_uses_matching_flow_facts(self):
        self.assertEqual(delta(dict(revenue=100, net_income=-2, eps=6, bps=14),
                               dict(revenue=80, net_income=7, eps=4, bps=10, operating_income=1)),
                         dict(revenue=20, net_income=-9))

    def test_same_day_types_and_source_are_retained(self):
        old = dict(type="annual", currency="KRW", period_end="1998-12-31", revenue=3, source="issuer")
        info = dict(financials=[old.copy()], historical_1998_coverage={})
        merge(info, [{**old, "source": "DART", "source_url": "https://dart.fss.or.kr", "eps": -3, "revenue": 2},
                     {**old, "type": "quarterly"}, {**old, "currency": "USD", "bps": 8}])
        annual, quarter = info["financials"]
        self.assertEqual(annual["revenue"], 3)
        self.assertEqual(annual["eps"], -3)
        self.assertNotIn("bps", annual)
        self.assertEqual(quarter["type"], "quarterly")
        self.assertEqual(info["historical_1998_coverage"]["annual_periods"], 1)
        self.assertEqual(info["historical_1998_coverage"]["quarterly_periods"], 1)

    def test_mops_amounts_and_per_share_units(self):
        text = """<tr><th>公司代號</th><th>營業收入</th><th>營業利益</th><th>基本每股盈餘（元）</th></tr>
        <tr><td>2330</td><td>1,000</td><td>-30</td><td>1.2</td></tr>"""
        self.assertEqual(dict(mops_table(text))["2330"], dict(revenue=1000000, operating_income=-30000, eps=1.2))
