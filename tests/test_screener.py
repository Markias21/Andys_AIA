import tempfile
import unittest
from pathlib import Path
from unittest import mock

from engine import screener
from engine.cache import Cache
from engine.errors import UserError
from engine.service import Service
from engine.settings import ROOT
from engine.sources import naver, yahoo


def listed(code, name, value, kind="stock"):
    return {"itemCode": code, "stockName": name, "marketValueRaw": str(value), "stockEndType": kind}


def record(ticker, name, cap, **values):
    return {"ticker": ticker, "companyName": name, "marketCap": cap, "sector": "Technology", "industry": "Software—Application"} | values


class SourceTest(unittest.TestCase):
    def test_ranking_keeps_stocks_above_minimum(self):
        items = [listed("005930", "가", 300), listed("069500", "나", 200, "etf"), listed("000660", "다", 99)]
        self.assertEqual(naver.parse_ranking(items, "KOSDAQ", 100), [["005930.KQ", "가", 300.0]])

    def test_ranking_stops_at_minimum(self):
        full = [listed("005930", "가", 300)] * naver._LIST_PAGE_SIZE
        pages = {1: full, 2: [*full[:-1], listed("000660", "나", 50)], 3: full}
        with mock.patch.object(naver, "_get_list", side_effect=lambda url, page: {"stocks": pages[page]}) as get:
            naver.fetch_ranking(100)
        self.assertEqual({call.args[1] for call in get.call_args_list}, {1, 2})

    def test_industries_read_every_page_and_skip_etfs(self):
        groups = [{"no": 1, "name": "제약", "totalCount": 101}, {"no": 2, "name": "기타", "totalCount": 5}]

        def answer(url, page):
            return {"groups": groups} if url.endswith("industry") else {"stocks": [{"itemCode": f"{url[-1]}-{page}"}]}

        with mock.patch.object(naver, "_get_list", side_effect=answer):
            self.assertEqual(naver.fetch_industries(), {"1-1": "제약", "1-2": "제약"})

    def test_ratios_are_unknown_without_values(self):
        known = yahoo.parse_stock(
            record("AAA", "A", 10, totalRevenueLtm=200, operatingIncomeLtm=-50, totalRevenue1YrGrowthPercentLtm=12.5)
        )
        self.assertEqual((known["revenue_growth"], known["operating_margin"]), (0.125, -0.25))
        self.assertEqual(known["industry"], "Software - Application")
        unknown = yahoo.parse_stock(record("BBB", "B", 10, totalRevenueLtm=0, operatingIncomeLtm=5))
        self.assertEqual((unknown["revenue_growth"], unknown["operating_margin"]), (None, None))


class ListingTest(unittest.TestCase):
    def test_korean_values_are_joined_and_preferred_shares_dropped(self):
        ranking = [["005930.KS", "삼성전자", 3.0], ["005935.KS", "삼성전자우", 2.0], ["000660.KS", "하이닉스", 1.0]]
        yahoo_rows = [{"symbol": "005930.KS", "name": "Samsung", "revenue_growth": 0.1, "operating_margin": 0.2, "market_cap": 9.0}]
        first, second = screener.korean_stocks(ranking, {"005930": "반도체"}, yahoo_rows)
        self.assertEqual((first["name"], first["industry"], first["market_cap"], first["operating_margin"]), ("삼성전자", "반도체", 3.0, 0.2))
        self.assertEqual((second["symbol"], second["industry"], second["revenue_growth"]), ("000660.KS", None, None))

    def test_us_company_appears_once(self):
        rows = [
            yahoo.parse_stock(item)
            for item in (
                record("GOOG", "Alphabet", 9),
                record("GOOGL", "Alphabet", 10),
                record("CTA-PB", "EIDP", 8),
                record("JSM", "Navient NT", 7, industry=None),
            )
        ]
        self.assertEqual([row["symbol"] for row in screener.us_stocks(rows)], ["GOOGL"])

    def test_upside_only_for_stocks_with_targets(self):
        quote = {"symbol": "AAA", "regularMarketPrice": 100, "targetPriceMedian": 150, "targetPriceLow": 90, "targetPriceHigh": 200}
        targets = [yahoo.parse_target(quote)]
        self.assertIsNone(yahoo.parse_target({**quote, "targetPriceMedian": None}))
        self.assertIsNone(yahoo.parse_target({**quote, "regularMarketPrice": 0}))
        stocks = [yahoo.parse_stock(record(symbol, symbol, 10)) for symbol in ("AAA", "BBB")]
        [found] = screener.with_targets(stocks, targets)
        self.assertEqual((found["symbol"], found["upside"], found["low"], found["high"]), ("AAA", 0.5, 90.0, 200.0))

    def test_analysts_without_opinions(self):
        found = yahoo.parse_analysts({"currency": "USD"})
        self.assertIsNone(screener.upside(found))
        self.assertIsNone(naver.parse_consensus({"consensusInfo": None}))

    def test_service_rejects_unknown_market(self):
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(UserError):
            Service(Cache(Path(folder) / "cache.sqlite")).stocks("jp")

    def test_smallest_choice_matches_collected_range(self):
        text = (ROOT / "public/stocks.js").read_text(encoding="utf-8")
        for name, listing in screener.LISTINGS.items():
            smallest = text.split(f"  {name}: [[")[1].split(",")[0]
            self.assertEqual(float(smallest), listing.min_market_cap)


if __name__ == "__main__":
    unittest.main()
