import unittest
from datetime import date
from unittest.mock import patch

import pandas as pd

from engine import macro
from engine.macro import INDICATORS, SERIES, TROY_OUNCE_GRAMS, Indicator, fill_steps, gold_premium, summarize
from engine.sources import naver, official

PRICE = Indicator("a", "가격", "묶음", "원")
RATE = Indicator("b", "금리", "묶음", "%", is_rate=True)
STEP = Indicator("c", "기준금리", "묶음", "%", is_rate=True, frequency="step")
MONTHLY = Indicator("d", "물가", "묶음", "%", is_rate=True, frequency="monthly")


class DefinitionTest(unittest.TestCase):
    def test_every_indicator_can_be_built(self):
        used = set()

        def load(name):
            used.add(name)
            self.assertIn(name, SERIES)
            return pd.Series([1.0, 2.0], ["2026-01-01", "2026-01-02"])

        for indicator in INDICATORS:
            indicator.values(load)
        self.assertEqual(used, set(SERIES))
        self.assertEqual(len({indicator.key for indicator in INDICATORS}), len(INDICATORS))


class SummaryTest(unittest.TestCase):
    def test_price_changes_are_ratios(self):
        values = pd.Series([50.0, 80.0, 100.0, 110.0], ["2025-12-24", "2026-11-24", "2026-12-23", "2026-12-24"])
        result = summarize(PRICE, values)
        self.assertEqual((result["value"], result["date"]), (110, "2026-12-24"))
        for name, expected in (("day", 0.1), ("month", 0.375), ("year", 1.2)):
            self.assertAlmostEqual(result[name], expected)

    def test_rate_changes_are_differences(self):
        values = pd.Series([-0.5, 1.0], ["2026-12-23", "2026-12-24"])
        result = summarize(RATE, values)
        self.assertEqual((result["day"], result["month"], result["year"]), (1.5, None, None))

    def test_monthly_values_have_no_daily_change_and_skip_missing_month(self):
        # 10월이 발표되지 않았으면 그 전 달과 비교한다.
        result = summarize(MONTHLY, pd.Series([3.0, 3.5], ["2026-09-01", "2026-11-01"]))
        self.assertEqual((result["day"], result["month"]), (None, 0.5))

    def test_step_shows_the_day_it_changed(self):
        values = fill_steps(pd.Series([2.0, 2.5], ["2026-01-05", "2026-03-10"]), date(2026, 4, 1))
        self.assertEqual((values["2026-03-09"], values["2026-04-01"]), (2.0, 2.5))
        result = summarize(STEP, values)
        self.assertEqual((result["date"], result["month"]), ("2026-03-10", 0.5))

    def test_spark_keeps_the_last_value(self):
        days = pd.date_range("2026-01-01", periods=250).strftime("%Y-%m-%d")
        spark = summarize(PRICE, pd.Series(range(1, 251), days, dtype=float))["spark"]
        self.assertEqual(spark[-1], 250)
        self.assertLess(len(spark), 2 * macro.SPARK_POINTS)


class GoldPremiumTest(unittest.TestCase):
    def test_uses_the_international_price_known_at_korean_close(self):
        days = ["2026-12-21", "2026-12-22"]
        gold = pd.Series([TROY_OUNCE_GRAMS * 100, TROY_OUNCE_GRAMS * 999], days)
        rate = pd.Series([1000.0, 5000.0], days)
        result = gold_premium(pd.Series([110_000.0, 110_000.0], days), gold, rate)
        self.assertEqual(list(result.index), ["2026-12-22"])
        self.assertAlmostEqual(result.iloc[0], 10)

    def test_old_prices_are_not_used(self):
        old = pd.Series([1.0], ["2026-12-01"])
        self.assertTrue(gold_premium(pd.Series([1.0], ["2026-12-22"]), old, old).empty)


class SourceTest(unittest.TestCase):
    def test_bank_of_korea_table(self):
        page = """<tbody> <tr> <td class="fb">2026</td> <td>11월 26일</td> <td>3.25</td> </tr>
                  <tr> <td class="fb">2026</td> <td>08월 27일</td>\n<td>3.00</td> </tr></tbody>"""
        self.assertEqual(official.parse_bok(page), [["2026-08-27", 3.0], ["2026-11-26", 3.25]])
        with self.assertRaises(ValueError):
            official.parse_bok("<html>점검 중</html>")

    def test_official_series_are_sorted(self):
        rates = [{"effectiveDate": "2026-12-23", "targetRateTo": 4.25}, {"effectiveDate": "2026-12-22", "targetRateTo": 4.0}]
        self.assertEqual(official.parse_nyfed({"refRates": rates}), [["2026-12-22", 4.0], ["2026-12-23", 4.25]])
        text = "TIME_PERIOD,OBS_VALUE\n2026-02,3.1\n2026-01,2.8\n2026-03,\n"
        self.assertEqual(official.parse_oecd(text), [["2026-01-01", 2.8], ["2026-02-01", 3.1]])

    def test_market_index_reads_pages_until_start(self):
        def page_of(url, params):
            month = 13 - int(params["page"])
            return [{"localTradedAt": f"2026-{month:02}-{day:02}T00:00:00+09:00", "closePrice": "1,234.5"} for day in (2, 1)]

        with patch.object(naver, "_get_json", side_effect=page_of) as get, patch.object(naver, "_PAGE_SIZE", 2):
            points = naver.fetch_market_index("metals", "M0", date(2026, 10, 2))
        self.assertEqual((points[0], len(points), get.call_count), (["2026-10-02", 1234.5], 5, 3))


if __name__ == "__main__":
    unittest.main()
