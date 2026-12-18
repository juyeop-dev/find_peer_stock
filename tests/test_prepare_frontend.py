from pathlib import Path
import subprocess
import sys
from threading import Barrier
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import prepare_frontend as build


class PrepareFrontendTests(unittest.TestCase):
    def test_parallel_chains_keep_sector_reader_after_prices(self):
        started = Barrier(2, timeout=10)
        calls = []

        def run(command, *, cwd, check):
            self.assertEqual(cwd, build.ROOT)
            self.assertTrue(check)
            if command in (build.CHARTS[0], build.REPORTS[0]):
                started.wait()
            calls.append(Path(command[1]).name)

        with patch.object(build.subprocess, "run", side_effect=run):
            build.prepare()
        self.assertCountEqual(calls, [
            "generate_new_high_data.py", "generate_turnover_data.py", "rebound_data.py",
            "generate_calendar_stock_data.py", "stock_chart_history.py", "stock_information.py",
            "generate_semiconductor_data.py", "refresh_sectors.mjs", "refresh_investors.mjs",
        ])
        self.assertLess(calls.index("stock_chart_history.py"), calls.index("refresh_sectors.mjs"))

    def test_failed_price_publisher_prevents_sector_publication_and_fails_build(self):
        def run(command, **kwargs):
            if command == build.CHARTS[0]:
                raise subprocess.CalledProcessError(1, command)

        with patch.object(build.subprocess, "run", side_effect=run) as runner:
            with self.assertRaises(subprocess.CalledProcessError):
                build.prepare()
        self.assertNotIn(build.CHARTS[1], [call.args[0] for call in runner.call_args_list])
