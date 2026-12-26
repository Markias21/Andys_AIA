import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from engine.cache import Cache
from engine.errors import UserError
from engine.markets import KOSPI, US, is_settled, market_of, yahoo_symbol
from engine.service import adjust_for_dividends, beta
from engine.sources import naver, yahoo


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
        self.assertFalse(is_settled(KOSPI, "2026-12-24", datetime(2026, 12, 24, 6, 0, tzinfo=timezone.utc)))
        self.assertTrue(is_settled(KOSPI, "2026-12-24", datetime(2026, 12, 24, 7, 0, tzinfo=timezone.utc)))
        self.assertFalse(is_settled(US, "2026-12-24", datetime(2026, 12, 24, 21, 0, tzinfo=timezone.utc)))
        self.assertTrue(is_settled(US, "2026-12-23", datetime(2026, 12, 24, 21, 0, tzinfo=timezone.utc)))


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
