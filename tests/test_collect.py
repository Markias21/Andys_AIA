import json
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from engine import collect as collecting
from engine.errors import UserError
from engine.markets import KOSPI, US, last_settlement
from engine.settings import DEFAULT_MAX_HOLDING_DAYS, ROOT

NOW = datetime(2026, 12, 24, 8, 17, tzinfo=timezone.utc)  # 목요일. 한국은 마감 뒤, 미국은 개장 전


class FakeStore:
    def __init__(self, symbols=(), snapshots=()):
        self._state = {"symbols": list(symbols), "snapshots": list(snapshots)}
        self.saved = []
        self.cleaned = False

    def state(self):
        return self._state

    def save(self, rows):
        json.dumps(rows, allow_nan=False)
        self.saved += [(row["kind"], row["key"]) for row in rows]

    def remove_unused(self):
        self.cleaned = True


class FakeService:
    def __init__(self, broken=(), backtest_error=None):
        self._broken = broken
        self._backtest_error = backtest_error

    def market(self):
        return [{"key": "kospi"}, {"key": "kr_cpi", "error": "받지 못했습니다."}]

    def market_series(self, key):
        return {"key": key}

    def chart(self, symbol):
        if symbol in self._broken:
            raise UserError("받지 못했습니다.", 502)
        return {"dates": ["2026-12-23", "2026-12-24"], "currency": "KRW", "close": [1.0, 2.0]}

    def profile(self, symbol):
        return {}

    def financials(self, symbol):
        return {}

    def backtest(self, symbol, rules):
        if self._backtest_error:
            raise self._backtest_error
        return {"rules": rules.max_days}


def saved_at(at, symbol, kinds=collecting.STOCK_KINDS):
    return [{"kind": kind, "key": symbol, "updated_at": at.isoformat()} for kind in kinds]


class CollectTest(unittest.TestCase):
    def test_collects_only_what_is_due(self):
        settled = datetime(2026, 12, 24, 7, tzinfo=timezone.utc)
        before, after = settled - timedelta(minutes=1), settled + timedelta(minutes=1)
        store = FakeStore(
            ["005930.KS", "000660.KS", "AAPL", "MSFT"],
            [
                *saved_at(before, "005930.KS"),
                *saved_at(after, "000660.KS"),
                *saved_at(before, "AAPL"),  # 미국은 아직 새로 마감하지 않았다
                *saved_at(after, "all", ["market"]),
            ],
        )
        self.assertEqual(collecting.collect(FakeService(), store, NOW), [])
        self.assertEqual({key for _, key in store.saved}, {"005930.KS", "MSFT"})
        self.assertTrue(store.cleaned)

    def test_one_failure_does_not_stop_the_rest(self):
        store = FakeStore(["005930.KS", "000660.KS"])
        with self.assertLogs("engine.collect", "ERROR"):
            failed = collecting.collect(FakeService(broken=["005930.KS"]), store, NOW)
        self.assertEqual(failed, ["005930.KS"])
        self.assertNotIn(("chart", "005930.KS"), store.saved)
        self.assertIn(("backtest", "000660.KS"), store.saved)
        # 받지 못한 지표는 추이를 저장하지 않는다.
        self.assertIn(("series", "kospi"), store.saved)
        self.assertNotIn(("series", "kr_cpi"), store.saved)

    def test_backtest_reason_is_saved_but_outage_is_not(self):
        rows = collecting.stock_rows(FakeService(backtest_error=UserError("일봉이 부족합니다.")), "AAPL")
        self.assertEqual(rows[-1]["payload"], {"error": "일봉이 부족합니다."})
        with self.assertRaises(UserError):
            collecting.stock_rows(FakeService(backtest_error=UserError("장애", 502)), "AAPL")

    def test_last_settlement_skips_weekend(self):
        def settled(market, *when):
            return last_settlement(market, datetime(*when, tzinfo=timezone.utc)).astimezone(timezone.utc)

        self.assertEqual(settled(KOSPI, 2026, 12, 27, 12), datetime(2026, 12, 25, 7, tzinfo=timezone.utc))
        self.assertEqual(settled(KOSPI, 2026, 12, 28, 6, 59), datetime(2026, 12, 25, 7, tzinfo=timezone.utc))
        self.assertEqual(settled(US, 2026, 12, 28, 21, 30), datetime(2026, 12, 28, 21, 30, tzinfo=timezone.utc))
        self.assertEqual(settled(US, 2026, 7, 1, 21), datetime(2026, 7, 1, 20, 30, tzinfo=timezone.utc))


class SharedValuesTest(unittest.TestCase):
    """언어가 달라 한곳에 둘 수 없는 값들이 서로 같은지."""

    def read(self, path):
        return (ROOT / Path(path)).read_text(encoding="utf-8")

    def test_same_values(self):
        self.assertIn(f'AUDIENCE = "{collecting._AUDIENCE}"', self.read("supabase/functions/aia-collect/github.js"))
        self.assertIn(f'max_days: "{DEFAULT_MAX_HOLDING_DAYS}"', self.read("public/storage.js"))
        address = re.search(r'SUPABASE_URL = "(.+?)"', self.read("public/config.js")).group(1)
        self.assertIn(f"connect-src 'self' {address};", self.read("public/index.html"))
        self.assertIn(f"{address}/functions/v1/aia-collect", self.read(".github/workflows/collect.yml"))


if __name__ == "__main__":
    unittest.main()
