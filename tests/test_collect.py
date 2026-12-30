import json
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import requests

from engine import collect as collecting
from engine.backtest import DEFAULT_RULES
from engine.errors import UserError
from engine.markets import KOSPI, US, last_settlement
from engine.server import parse_rules
from engine.settings import ROOT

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
    def __init__(self, broken=(), backtest_error=None, partial=(), is_partial=False, is_changed=False):
        self._is_changed = is_changed
        self.remembered = False
        self._broken = broken
        self._partial = partial
        self._is_partial = is_partial
        self._backtest_error = backtest_error

    def market(self):
        return [{"key": "kospi"}, {"key": "kr_cpi", "error": "받지 못했습니다."}]

    def is_backtest_changed(self):
        return self._is_changed

    def remember_backtest(self):
        self.remembered = True

    def has_partial_opinions(self, name):
        return name in self._partial

    def gold_report(self):
        return {"premium": 1.0}

    def market_series(self, key):
        return {"key": key}

    def stocks(self, name):
        return {"stocks": [], "currency": "KRW"}

    outlook = stocks

    def stock_opinions(self, name):
        return {"stocks": {}, "is_partial": self._is_partial}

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
                *saved_at(after, "gold", ["market"]),
                *saved_at(before, "stocks-kr", ["market"]),
                *saved_at(before, "targets-kr", ["market"]),
                *saved_at(before, "opinions-kr", ["market"]),
                *saved_at(before, "targets-us", ["market"]),
                *saved_at(before, "opinions-us", ["market"]),
                *saved_at(before, "stocks-us", ["market"]),  # 미국은 아직 새로 마감하지 않았다
            ],
        )
        self.assertEqual(collecting.collect(FakeService(), store, NOW), [])
        self.assertEqual({key for _, key in store.saved}, {"stocks-kr", "targets-kr", "opinions-kr", "005930.KS", "MSFT"})
        self.assertTrue(store.cleaned)

    def test_partial_opinions_are_saved_again_once_complete(self):
        kinds = ("stocks", "targets", "opinions")
        rows = [row for kind in kinds for market in ("kr", "us") for row in saved_at(NOW, f"{kind}-{market}", ["market"])]
        for is_partial, expected in ((True, set()), (False, {"targets-us", "opinions-us"})):
            store = FakeStore([], [*saved_at(NOW, "all", ["market"]), *saved_at(NOW, "gold", ["market"]), *rows])
            self.assertEqual(collecting.collect(FakeService(partial=["us"], is_partial=is_partial), store, NOW), [])
            self.assertEqual({key for _, key in store.saved}, expected)

    def test_changed_method_recomputes_every_stock_until_all_succeed(self):
        for broken in ((), ("MSFT",)):
            store = FakeStore(["AAPL", "MSFT"], [*saved_at(NOW, "AAPL"), *saved_at(NOW, "MSFT")])
            service = FakeService(broken=broken, is_changed=True)
            with self.assertLogs("engine.collect"):
                collecting.collect(service, store, NOW)
            self.assertIn(("backtest", "AAPL"), store.saved)
            self.assertEqual(service.remembered, not broken)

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


def answer(status, body):
    response = requests.Response()
    response.status_code = status
    response._content = json.dumps(body).encode()
    return response


class RetryTest(unittest.TestCase):
    CLOCK_ERROR = answer(502, {"message": "JWT issued at future"})

    def setUp(self):
        self.sleep = self.patch("engine.collect.time.sleep")
        self.request = self.patch("engine.collect.requests.request")
        self.token = self.patch("engine.collect.requests.get", return_value=answer(200, {"value": "token"}))
        self.store = collecting.Store("https://example.test", "https://token.test", "secret")

    def patch(self, target, **options):
        patcher = mock.patch(target, **options)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def test_retries_temporary_failures_with_a_new_token(self):
        self.request.side_effect = [self.CLOCK_ERROR, requests.ConnectionError("끊김"), answer(200, {"symbols": []})]
        with self.assertLogs("engine.collect", "WARNING"):
            self.assertEqual(self.store.state(), {"symbols": []})
        self.assertEqual(self.token.call_count, 3)
        self.assertEqual([call.args[0] for call in self.sleep.call_args_list], [5, 15])

    def test_gives_up_after_the_last_retry(self):
        self.request.return_value = self.CLOCK_ERROR
        with self.assertLogs("engine.collect", "WARNING"), self.assertRaisesRegex(RuntimeError, "JWT issued at future"):
            self.store.state()
        self.assertEqual(self.request.call_count, 4)

    def test_does_not_retry_a_refusal(self):
        self.request.return_value = answer(403, {"message": "허용되지 않은 요청입니다."})
        with self.assertRaisesRegex(RuntimeError, "403"):
            self.store.state()
        self.assertEqual(self.request.call_count, 1)
        self.sleep.assert_not_called()


class SharedValuesTest(unittest.TestCase):
    """언어가 달라 한곳에 둘 수 없는 값들이 서로 같은지."""

    def read(self, path):
        return (ROOT / Path(path)).read_text(encoding="utf-8")

    def test_same_values(self):
        self.assertIn(f'AUDIENCE = "{collecting._AUDIENCE}"', self.read("supabase/functions/aia-collect/github.js"))
        screen = re.search(r"DEFAULT_RULES = \{(.+?)\}", self.read("public/signals.js")).group(1)
        self.assertEqual(parse_rules(dict(re.findall(r'(\w+): "(.*?)"', screen))), DEFAULT_RULES)
        address = re.search(r'SUPABASE_URL = "(.+?)"', self.read("public/config.js")).group(1)
        self.assertIn(f"connect-src 'self' {address};", self.read("public/index.html"))
        self.assertIn(f"{address}/functions/v1/aia-collect", self.read(".github/workflows/collect.yml"))


if __name__ == "__main__":
    unittest.main()
