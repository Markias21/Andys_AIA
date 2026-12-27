import json
import unittest

import pandas as pd

from engine import gold

DAYS = pd.bdate_range("2024-01-01", periods=400).strftime("%Y-%m-%d")
OUNCE = gold.TROY_OUNCE_GRAMS
LIMITS = {"very_low": -5.0, "low": -2.0, "median": 0.0, "high": 2.0, "very_high": 5.0}


def table_of(premium: list[float]) -> pd.DataFrame:
    values = pd.Series(premium, DAYS[: len(premium)], dtype=float)
    return pd.DataFrame({"premium": values, "fair": 100.0, "krx": 100 + values})


class CompareTest(unittest.TestCase):
    def test_uses_the_international_price_known_at_korean_close(self):
        days = ["2026-12-21", "2026-12-22"]
        world, rate = pd.Series([OUNCE * 100, OUNCE * 999], days), pd.Series([1000.0, 5000.0], days)
        result = gold.compare(pd.Series([110_000.0, 110_000.0], days), world, rate)
        self.assertEqual(list(result.index), ["2026-12-22"])
        self.assertAlmostEqual(result["premium"].iloc[0], 10)
        self.assertAlmostEqual(result["fair"].iloc[0], 100_000)

    def test_old_prices_are_not_used(self):
        old = pd.Series([1.0], ["2026-12-01"])
        self.assertTrue(gold.compare(pd.Series([1.0], ["2026-12-22"]), old, old).empty)


class LevelTest(unittest.TestCase):
    def test_boundaries(self):
        cases = {-5: "very_low", -2: "low", -1.9: "normal", 1.9: "normal", 2: "high", 4.9: "high", 5: "very_high"}
        for value, expected in cases.items():
            self.assertEqual(gold.level_of(value, LIMITS), expected)

    def test_last_day_is_compared_with_history(self):
        values = pd.Series([*range(100), 200.0], dtype=float)
        self.assertEqual(gold.level(values), "very_high")
        self.assertEqual(gold.level(values.iloc[::-1]), "very_low")


class EpisodeTest(unittest.TestCase):
    def test_runs_from_limit_until_median(self):
        table = table_of([0, 6, 10, 4, 1, 0, 0, 7, 0])
        first, second = gold.episodes(table, LIMITS, True)
        self.assertEqual((first["start"], first["peak"], first["end"]), (DAYS[1], DAYS[2], DAYS[5]))
        self.assertEqual((first["premium"], first["days"], first["krx"], first["fair"]), (10, 3, -0.0909, 0))
        self.assertEqual(second["peak"], DAYS[7])
        self.assertEqual(gold.episodes(table, LIMITS, False), [])

    def test_unfinished_and_low_side(self):
        [open_one] = gold.episodes(table_of([0, -6, -8, -3]), LIMITS, False)
        self.assertEqual((open_one["peak"], open_one["end"], open_one["days"], open_one["krx"]), (DAYS[2], None, None, None))


class OutcomeTest(unittest.TestCase):
    def test_counts_separate_periods_and_ignores_unknown_future(self):
        premium = [0.0] * 200
        premium[10] = premium[11] = premium[100] = premium[199] = 10.0
        rows = {row["level"]: row for row in gold.outcomes(table_of(premium), LIMITS)}
        self.assertEqual((rows["very_high"]["days"], rows["very_high"]["runs"]), (4, 3))
        self.assertEqual(rows["very_high"]["after"][0], {"horizon": 20, "krx": -0.0909, "fair": 0.0})
        self.assertIsNone(rows["low"]["after"][0]["krx"])

    def test_report_can_be_sent_to_the_screen(self):
        krx = pd.Series([100_000.0 + (index % 7) * 500 for index in range(400)], DAYS)
        result = gold.report(krx, pd.Series(OUNCE * 100, DAYS), pd.Series(1000.0, DAYS))
        json.dumps(result, allow_nan=False)
        self.assertEqual(result["premium"], result["history"]["premium"][-1])
        self.assertEqual(len(result["history"]["dates"]), len(result["history"]["krx"]))


if __name__ == "__main__":
    unittest.main()
