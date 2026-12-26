"""휴대폰에서 바로 조회하는 함수(supabase/functions/aia-stock)와 이 프로그램의 계산이 같은지 확인한다.

같은 입력과 기대값을 담은 fixtures/stock.json 을 여기와 tests/js/stock.test.js 가 함께 쓴다.
계산을 일부러 바꾸었으면 `python -m tests.test_parity` 로 다시 만들고, JS 쪽도 같이 고친다.
"""

import json
import unittest
from pathlib import Path

from engine.cache import Cached
from engine.service import Service
from tests.samples import random_bars

FIXTURE = Path(__file__).parent / "fixtures" / "stock.json"
SYMBOL = "AAPL"
INDICATORS = ("ma20", "ma60", "ma120", "rsi", "macd", "macd_signal", "high_52w", "low_52w")


class FixedCache:
    def __init__(self, values):
        self._values = values

    def get(self, key, ttl, fetch):
        return Cached(self._values[key], 0, is_stale=False)


def rows(seed: int) -> list[list]:
    bars = random_bars(320, seed).round(3)
    return [[day, bar.open, bar.high, bar.low, bar.close, round(bar.close * 0.9, 3), 1000] for day, bar in bars.iterrows()]


def build() -> dict:
    bars, benchmark = rows(3), rows(4)
    service = Service(FixedCache({f"bars:{SYMBOL}": bars, "bars:^GSPC": benchmark, f"info:{SYMBOL}": {
        "market_cap": None, "currency": "USD"}, f"financials:{SYMBOL}": {"currency": "USD", "annual": [], "quarterly": []}}))
    chart = service.chart(SYMBOL)
    return {
        "symbol": SYMBOL,
        "bars": bars,
        "benchmark": benchmark,
        "expected": {**{name: chart[name] for name in INDICATORS}, "beta": service.profile(SYMBOL)["beta"]},
    }


class ParityTest(unittest.TestCase):
    def test_matches_fixture(self):
        saved, now = json.loads(FIXTURE.read_text(encoding="utf-8")), build()
        self.assertEqual(saved["bars"], now["bars"])
        for name, expected in saved["expected"].items():
            values = now["expected"][name]
            pairs = zip(expected, values, strict=True) if isinstance(expected, list) else [(expected, values)]
            for left, right in pairs:
                self.assertEqual(left is None, right is None, name)
                if left is not None:
                    self.assertAlmostEqual(left, right, 3, name)


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(build(), separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
