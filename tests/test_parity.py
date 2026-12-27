"""휴대폰에서 바로 조회하는 함수(supabase/functions/aia-stock)와 이 프로그램의 계산이 같은지 확인한다.

같은 입력과 기대값을 담은 fixtures/stock.json 을 여기와 tests/js/stock.test.js 가 함께 쓴다.
계산을 일부러 바꾸었으면 `python -m tests.test_parity` 로 다시 만들고, JS 쪽도 같이 고친다.
"""

import json
import unittest
from pathlib import Path
from unittest import mock

from engine import korean
from engine.cache import Cached
from engine.service import Service, _fetch_analysts
from engine.sources import naver, yahoo
from tests.samples import random_bars

FIXTURE = Path(__file__).parent / "fixtures" / "stock.json"
SYMBOL = "AAPL"
INDICATORS = ("ma20", "ma60", "ma120", "rsi", "macd", "macd_signal", "high_52w", "low_52w")


# 야후: [날짜, 시가, 고가, 저가, 종가, 조정 종가, 거래량]. 네이버의 가격은 야후의 절반, 거래량은 1/10 이다.
YAHOO_BARS = [
    ["2026-09-01", 100.0, 110.0, 90.0, 100.0, 80.0, 1000],
    ["2026-09-02", 100.0, 100.0, 100.0, 100.0, 80.0, 0],  # 거래가 있었는데 전날 가격으로 채운 날
    # 09-03 은 빠뜨렸다
    ["2026-09-04", 120.0, 130.0, 110.0, 999.0, 799.2, 3000],  # 종가가 틀린 날
    ["2026-09-07", 126.0, 126.0, 126.0, 126.0, 100.8, 0],  # 거래가 정지된 날
    ["2026-09-14", 130.0, 140.0, 120.0, 132.0, 132.0, 4000],
    ["2026-09-15", 132.0, 132.0, 132.0, 132.0, 132.0, 0],  # 정규장 종가를 알 수 없는 날
]
NAVER_BARS = [
    ["2026-08-31", 40.0, 40.0, 40.0, 40.0, 10],  # 야후의 첫날보다 앞
    ["2026-09-01", 50.0, 55.0, 45.0, 50.0, 100],
    ["2026-09-02", 51.0, 56.0, 46.0, 52.0, 200],
    ["2026-09-03", 53.0, 58.0, 50.0, 56.0, 250],
    ["2026-09-04", 60.0, 65.0, 55.0, 63.0, 300],
    ["2026-09-07", 0.0, 0.0, 0.0, 63.0, 0],
    ["2026-09-14", 65.0, 75.0, 60.0, 74.0, 400],  # 종가가 오후 8시의 가격이다
    ["2026-09-15", 66.0, 75.0, 60.0, 70.0, 500],
]


def period(name: str, *values: float | None) -> dict:
    return dict(zip(("period", "revenue", "operating_income", "net_income", "liabilities", "equity"), (name, *values)))


YAHOO_FINANCIALS = {
    "currency": "KRW",
    "annual": [period("2024-12", 1.0, 2.0, 3.0, 4.0, 5.0), period("2025-12", 6.0, 7.0, 8.0, 9.0, 10.0)],
    "quarterly": [],
}
NAVER_FINANCIALS = {
    "annual": [period("2025-12", 60.0, 70.0, None), period("2026-12", None, None, None)],
    "quarterly": [period("2026-09", 11.0, None, 12.0)],
}


QUOTE_SUMMARY = {
    "currentPrice": 100.0,
    "targetMedianPrice": 133.33,
    "targetLowPrice": 90.0,
    "targetHighPrice": 200.0,
    "numberOfAnalystOpinions": 7,
    "recommendationMean": 1.8,
}
INTEGRATION = {"consensusInfo": {"createDate": "2026-12-24", "priceTargetMean": "1,234"}}
REPORTS = [{"title": "리포트", "brokerName": "가나증권", "writeDate": "2026-12-23", "researchId": 7}]
KOREAN_NEWS = [
    {"items": [{"titleFull": title, "officeName": "신문", "datetime": "202612271547", "mobileNewsUrl": f"https://example.test/{title[0]}"} for title in titles]}
    for titles in (["가 &quot;나&quot; &amp;amp; 다", "같은 사건"], ["라"], [])
]
NEWS = {
    "news": [
        {"title": f"News {ticker}", "publisher": "Paper", "providerPublishTime": 1798324502, "link": "https://example.test/n", "relatedTickers": [ticker]}
        for ticker in (SYMBOL, "MSFT")
    ]
    + [{"title": "No ticker", "publisher": "Paper", "providerPublishTime": 1, "link": "https://example.test/x"}]
}


def build_outlook() -> dict:
    with (
        mock.patch.object(yahoo, "fetch_analysts", return_value=yahoo.parse_analysts({**QUOTE_SUMMARY, "currency": "KRW"})),
        mock.patch.object(naver, "fetch_consensus", return_value=naver.parse_consensus(INTEGRATION)),
        mock.patch.object(naver, "fetch_reports", return_value=naver.parse_reports(REPORTS)),
    ):
        analysts = _fetch_analysts("005930.KS")
    details = {name: {"raw": value} for name, value in QUOTE_SUMMARY.items()}
    return {
        "quote_summary": {"quoteSummary": {"result": [{"price": {"currency": "KRW"}, "financialData": details}]}},
        "integration": INTEGRATION,
        "reports": REPORTS,
        "korean_news": KOREAN_NEWS,
        "news": NEWS,
        "expected": {"analysts": analysts, "korean_news": naver.parse_news(KOREAN_NEWS), "news": yahoo.parse_news(NEWS, SYMBOL)},
    }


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
        "korean": {
            "yahoo_bars": YAHOO_BARS,
            "naver_bars": NAVER_BARS,
            "bars": korean.merge_bars(YAHOO_BARS, NAVER_BARS),
            "yahoo_financials": YAHOO_FINANCIALS,
            "naver_financials": NAVER_FINANCIALS,
            "financials": korean.merge_financials(YAHOO_FINANCIALS, NAVER_FINANCIALS),
        },
        "outlook": build_outlook(),
        "expected": {**{name: chart[name] for name in INDICATORS}, "beta": service.profile(SYMBOL)["beta"]},
    }


class ParityTest(unittest.TestCase):
    def test_matches_fixture(self):
        saved, now = json.loads(FIXTURE.read_text(encoding="utf-8")), build()
        self.assertEqual(saved["bars"], now["bars"])
        self.assertEqual(saved["korean"], now["korean"])
        self.assertEqual(saved["outlook"], now["outlook"])
        for name, expected in saved["expected"].items():
            values = now["expected"][name]
            pairs = zip(expected, values, strict=True) if isinstance(expected, list) else [(expected, values)]
            for left, right in pairs:
                self.assertEqual(left is None, right is None, name)
                if left is not None:
                    self.assertAlmostEqual(left, right, 3, name)


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(build(), separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
