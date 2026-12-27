import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from engine import opinions, us_opinions
from engine.cache import Cache
from engine.service import Service
from engine.settings import ROOT
from engine.sources import naver, yahoo

TODAY = date(2026, 12, 27)


def opinion(firm, day, target):
    return {"firm": firm, "date": day, "target": target, "rating": None}


class ViewTest(unittest.TestCase):
    def test_only_the_latest_opinion_of_each_firm_counts(self):
        rows = [opinion("가", "2026-10-01", 500.0), opinion("가", "2026-12-20", 100.0), opinion("나", "2026-11-01", 200.0), opinion("다", "2026-05-01", 900.0)]
        found = opinions.view(rows, 100.0, TODAY)
        self.assertEqual([item["firm"] for item in found["opinions"]], ["가", "나"])
        self.assertEqual(found["windows"]["30"] | {"low": 0}, {"count": 1, "target": 100, "low": 0, "high": 100, "upside": 0, "oldest": "2026-12-20", "latest": "2026-12-20"})
        self.assertEqual([found["windows"]["90"][name] for name in ("count", "upside", "oldest", "latest")], [2, 0.5, "2026-11-01", "2026-12-20"])

    def test_window_without_opinions_is_missing(self):
        found = opinions.view([opinion("가", "2026-08-01", 100.0)], 100.0, TODAY)
        self.assertEqual(set(found["windows"]), {"180"})

    def test_screen_offers_the_same_windows(self):
        text = (ROOT / "public/stocks.js").read_text(encoding="utf-8")
        line = next(line for line in text.splitlines() if "OPINION_WINDOWS =" in line)
        self.assertEqual([int(part.split(",")[0]) for part in line.split("[")[2:]], list(opinions.WINDOWS_DAYS))


class SourceTest(unittest.TestCase):
    def test_report_without_target(self):
        content = {"researchId": 7, "brokerName": "가나증권", "writeDate": "2026-12-23", "title": "가 &amp; 나", "opinion": "없음", "goalPrice": None}
        found = naver.parse_report({"researchContent": content})
        self.assertEqual((found["target"], found["rating"], found["title"]), (None, None, "가 & 나"))
        found = naver.parse_report({"researchContent": {**content, "goalPrice": "350000", "opinion": "매수"}})
        self.assertEqual((found["target"], found["rating"]), (350000, "매수"))

    def test_report_list_stops_at_the_oldest_day(self):
        def row(number, day):
            return {"researchId": number, "itemCode": "005930", "brokerName": "가", "writeDate": day}

        pages = {"1": [row(3, "2026-12-03"), row(2, "2026-12-02")], "2": [row(1, "2026-12-01"), row(0, "2026-11-30")], "3": []}
        with (
            mock.patch.object(naver, "_REPORT_PAGE_SIZE", 2),
            mock.patch.object(naver, "_get_json", side_effect=lambda url, params: {"result": pages[params["page"]]}) as get,
        ):
            self.assertEqual([item["id"] for item in naver.fetch_reports("2026-12-01")], [3, 2, 1])
        self.assertEqual(get.call_count, 2)

    def test_us_targets_before_a_split_are_dropped(self):
        history = [
            {"epochGradeDate": 1_765_197_644, "firm": "A", "toGrade": "Buy", "currentPriceTarget": 105.0},
            {"epochGradeDate": 1_764_000_000, "firm": "B", "toGrade": "Buy", "currentPriceTarget": 0.0},
            {"epochGradeDate": 1_762_171_939, "firm": "C", "toGrade": "Buy", "currentPriceTarget": 1350.0},
        ]
        result = {"upgradeDowngradeHistory": {"history": history}, "defaultKeyStatistics": {"lastSplitDate": 1_763_337_600}}
        found = yahoo.parse_opinions({"quoteSummary": {"result": [result]}})
        self.assertEqual(found, [{"firm": "A", "date": "2025-12-08", "target": 105.0, "rating": "Buy"}])
        self.assertEqual(yahoo.parse_opinions({"quoteSummary": {"result": None}}), [])


class ServiceTest(unittest.TestCase):
    def test_quote_without_price_or_targets(self):
        self.assertIsNone(yahoo.parse_quote({"symbol": "A", "regularMarketPrice": 0}))
        self.assertEqual(yahoo.parse_quote({"symbol": "A", "regularMarketPrice": 2}), {"price": 2, "targets": None})

    def test_reports_are_fetched_once_and_joined_by_stock(self):
        rows = [
            {"id": 3, "code": "005930", "firm": "가", "date": "2026-12-20"},
            {"id": 2, "code": "005930", "firm": "가", "date": "2026-12-01"},  # 같은 증권사의 지난 리포트
            {"id": 1, "code": "000660", "firm": "나", "date": "2026-12-01"},
        ]
        reports = {3: opinion("가", "2026-12-20", 100.0), 1: opinion("나", "2026-12-01", None)}
        with (
            tempfile.TemporaryDirectory() as folder,
            mock.patch.object(naver, "fetch_reports", return_value=rows),
            mock.patch.object(naver, "fetch_report", side_effect=reports.get) as fetch,
        ):
            service = Service(Cache(Path(folder) / "cache.sqlite"))
            for _ in range(2):
                found = service._korean_opinions(["005930.KS", "000660.KS", "035420.KS"])
                self.assertEqual({symbol: len(items) for symbol, items in found.items()}, {"005930.KS": 1})
        self.assertEqual(fetch.call_count, 2)


class UsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.cache = Cache(Path(folder.name) / "cache.sqlite")
        self.asked = []
        self.newest = "2026-12-20"
        self.broken = set()
        patch = mock.patch.object(yahoo, "fetch_opinions", side_effect=self.answer)
        patch.start()
        self.addCleanup(patch.stop)

    def answer(self, symbol, since):
        if symbol in self.broken:
            raise RuntimeError("막힘")
        if symbol not in us_opinions._CANARIES:
            self.asked.append(symbol)
        return [opinion("가", self.newest, 1.0)] if self.newest >= since else []

    def collect(self, **targets):
        self.asked.clear()
        found, is_partial = us_opinions.collect(self.cache, {symbol: {"price": 1.0, "targets": mark} for symbol, mark in targets.items()}, TODAY)
        return {symbol: rows[0]["date"] for symbol, rows in found.items()}, is_partial

    def test_only_changed_stocks_are_asked_again(self):
        self.assertEqual(self.collect(A="1", B="1", C=None), ({"A": "2026-12-20", "B": "2026-12-20"}, False))
        self.collect(A="1", B="2")
        self.assertEqual(self.asked, ["B"])

    def test_answers_from_an_old_server_do_not_replace_newer_ones(self):
        self.collect(A="1")
        self.newest = "2026-11-01"
        self.assertEqual(self.collect(A="2", B="1"), ({"A": "2026-12-20", "B": "2026-11-01"}, True))
        self.newest = "2026-12-24"
        self.assertEqual(self.collect(A="2", B="1"), ({"A": "2026-12-24", "B": "2026-12-24"}, False))

    def test_progress_is_kept_when_blocked(self):
        self.broken = {"B"}
        with mock.patch.object(us_opinions, "_CHUNK", 1), self.assertLogs("engine.us_opinions", "WARNING"):
            with self.assertRaises(RuntimeError):
                self.collect(A="1", B="1")
        self.broken = set()
        self.collect(A="1", B="1")
        self.assertEqual(self.asked, ["B"])
        self.broken = {"A"}
        with self.assertLogs("engine.us_opinions", "WARNING"):
            self.assertEqual(self.collect(A="2", B="1")[1], True)


if __name__ == "__main__":
    unittest.main()
