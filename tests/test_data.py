import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd

from engine import korean
from engine.cache import Cache
from engine.errors import UserError
from engine.markets import KOSPI, US, korean_code, last_settled_day, market_of, yahoo_symbol
from engine.service import adjust_for_dividends, beta
from engine.sources import naver, yahoo
from tests.test_parity import NAVER_BARS, NAVER_FINANCIALS, YAHOO_BARS, YAHOO_FINANCIALS, period


class MarketTest(unittest.TestCase):
    def test_symbols(self):
        self.assertEqual(yahoo_symbol("005930", "KOSPI", "KOR"), "005930.KS")
        self.assertEqual(yahoo_symbol("247540", "KOSDAQ", "KOR"), "247540.KQ")
        self.assertEqual(yahoo_symbol("BRK.B", "NYSE", "USA"), "BRK-B")
        self.assertIsNone(yahoo_symbol("2788", "TOKYO", "JPN"))
        self.assertIsNone(yahoo_symbol("123456", "KONEX", "KOR"))
        self.assertIs(market_of("0162Z0.KS"), KOSPI)
        for wrong in ("", "^KS11", "../etc", "7203.T", "aapl"):
            with self.assertRaises(UserError):
                market_of(wrong)

    def test_today_is_settled_only_after_close(self):
        # 한국은 UTC+9, 뉴욕의 겨울은 UTC-5 이다.
        def settled(market, hour):
            return last_settled_day(market, datetime(2026, 12, 24, hour, tzinfo=timezone.utc))

        self.assertEqual((settled(KOSPI, 6), settled(KOSPI, 7)), ("2026-12-23", "2026-12-24"))
        self.assertEqual((settled(US, 21), settled(US, 22)), ("2026-12-23", "2026-12-24"))
        # 한국은 이미 다음 날 새벽이다.
        self.assertEqual(settled(KOSPI, 20), "2026-12-24")


class SourceTest(unittest.TestCase):
    def test_naver_indicators(self):
        infos = [("per", "5.78배"), ("pbr", "-"), ("dividendYieldRatio", "3.27%"), ("marketValue", "10조 1,591억")]
        payload = {"stockName": "가나", "totalInfos": [{"code": code, "value": value} for code, value in infos]}
        self.assertEqual(
            naver.parse_indicators(payload),
            {"name": "가나", "per": 5.78, "pbr": None, "dividend_yield": 3.27, "market_cap": 10_159_100_000_000},
        )
        self.assertEqual(naver.parse_amount("295억"), 29_500_000_000)
        self.assertIsNone(naver.parse_amount(None))

    def test_days_without_price_are_dropped(self):
        index = pd.to_datetime(["2026-01-02", "2026-01-05", "2026-01-06"])
        frame = pd.DataFrame({name: [1.0, np.nan, 2.0] for name in ("Open", "High", "Low", "Close", "Adj Close")}, index)
        frame.loc[index[2], "Open"] = 0
        frame["Volume"] = [5, 5, np.nan]
        self.assertEqual(yahoo.parse_history(frame), [["2026-01-02", 1.0, 1.0, 1.0, 1.0, 1.0, 5]])

    def test_statements(self):
        old, new = pd.Timestamp("2024-12-31"), pd.Timestamp("2025-12-31")
        income = pd.DataFrame({new: [5.0, 1.0], old: [np.nan, np.nan]}, index=["Operating Revenue", "Net Income"])
        balance = pd.DataFrame({new: [9.0]}, index=["Stockholders Equity"])
        self.assertEqual(
            yahoo.parse_statements(income, balance),
            [{"period": "2025-12", "revenue": 5.0, "operating_income": None, "net_income": 1.0,
              "liabilities": None, "equity": 9.0}],
        )


    def test_naver_bars(self):
        prices = {"openPrice": 1.0, "highPrice": 3.0, "lowPrice": 0.5, "closePrice": 2.0, "accumulatedTradingVolume": 9}
        self.assertEqual(naver.parse_bars([{"localDate": "20260102", **prices}]), [["2026-01-02", 1.0, 3.0, 0.5, 2.0, 9]])

    def test_naver_financials_without_estimates(self):
        columns = {"202512": {"value": "1,234"}, "202612": {"value": "9"}}
        info = {
            "trTitleList": [{"key": "202512", "isConsensus": "N"}, {"key": "202612", "isConsensus": "Y"}],
            "rowList": [{"title": "매출액", "columns": columns}, {"title": "영업이익", "columns": {"202512": {"value": "-"}}}],
        }
        self.assertEqual(
            naver.parse_financials({"financeInfo": info}),
            [{"period": "2025-12", "revenue": 123_400_000_000, "operating_income": None, "net_income": None}],
        )
        self.assertEqual(naver.parse_financials({"financeInfo": None}), [])


class EmptyInfoTest(unittest.TestCase):
    def fetch(self, bars):
        with patch.object(yahoo.yf, "Ticker") as ticker:
            ticker.return_value.info = {"trailingPegRatio": None}
            ticker.return_value.history.return_value = pd.DataFrame({"Close": bars})
            yahoo.fetch_info("AAPL")

    def test_limited_request_is_not_an_unknown_stock(self):
        with self.assertRaises(ValueError):
            self.fetch([1.0])

    def test_unknown_stock(self):
        with self.assertRaises(UserError):
            self.fetch([])


class KoreanTest(unittest.TestCase):
    def test_code(self):
        self.assertEqual([korean_code(symbol) for symbol in ("005930.KS", "^KS11", "AAPL")], ["005930", None, None])

    def test_bars(self):
        bars = {row[0]: row[1:] for row in korean.merge_bars(YAHOO_BARS, NAVER_BARS)}
        expected = {
            "2026-09-01": [100, 110, 90, 100, 80, 1000],
            "2026-09-02": [102, 112, 92, 104, 83.2, 2000],
            "2026-09-03": [106, 116, 100, 112, 89.6, 2500],
            "2026-09-04": [120, 130, 110, 126, 100.8, 3000],
            "2026-09-07": [126, 126, 126, 126, 100.8, 0],
            "2026-09-14": [130, 140, 120, 132, 132, 4000],
        }
        self.assertEqual(list(bars), list(expected))
        for day, values in expected.items():
            np.testing.assert_allclose(bars[day], values, err_msg=day)
        self.assertEqual(korean.merge_bars(YAHOO_BARS, []), YAHOO_BARS)

    def test_financials(self):
        merged = korean.merge_financials(YAHOO_FINANCIALS, NAVER_FINANCIALS)
        self.assertEqual(merged["annual"], [YAHOO_FINANCIALS["annual"][0], period("2025-12", 60.0, 70.0, 8.0, 9.0, 10.0)])
        self.assertEqual(merged["quarterly"], [period("2026-09", 11.0, None, 12.0, None, None)])
        foreign = YAHOO_FINANCIALS | {"currency": "USD"}
        self.assertEqual(korean.merge_financials(foreign, NAVER_FINANCIALS), foreign)
        self.assertEqual(korean.merge_financials(YAHOO_FINANCIALS, {"annual": [], "quarterly": []}), YAHOO_FINANCIALS)


class CalculationTest(unittest.TestCase):
    def test_dividend_adjustment(self):
        bars = pd.DataFrame({"open": [10.0], "high": [12.0], "low": [8.0], "close": [10.0], "adjusted": [5.0]})
        self.assertEqual(adjust_for_dividends(bars).iloc[0].tolist(), [5, 6, 4, 5])

    def test_beta(self):
        random = np.random.default_rng(1)
        dates = pd.bdate_range("2023-01-02", periods=600).strftime("%Y-%m-%d")
        index = pd.Series(100 * np.cumprod(1 + random.normal(0, 0.01, 600)), dates)
        self.assertAlmostEqual(beta(index, index), 1)
        self.assertGreater(beta(index**2, index), 1.9)
        self.assertIsNone(beta(index[:100], index[:100]))


class CacheTest(unittest.TestCase):
    def test_reuses_then_falls_back_to_old_value(self):
        def fail():
            raise ConnectionError

        with tempfile.TemporaryDirectory() as folder:
            cache = Cache(Path(folder) / "cache.sqlite")
            with self.assertLogs("engine.cache"), self.assertRaises(UserError):
                cache.get("a", 60, fail)
            self.assertEqual(cache.get("a", 60, lambda: [1]).value, [1])
            self.assertFalse(cache.get("a", 60, fail).is_stale)
            with self.assertLogs("engine.cache"):
                old = cache.get("a", 0, fail)
            self.assertEqual((old.value, old.is_stale), ([1], True))


if __name__ == "__main__":
    unittest.main()
