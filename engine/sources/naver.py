"""네이버 증권: 한글 종목 검색, 국내 종목의 일봉과 실적과 투자 지표, 리포트와 기사, 국채 금리와 금현물."""

import html
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from itertools import count
from typing import Any

import requests

from engine.markets import yahoo_symbol

_SEARCH_URL = "https://ac.stock.naver.com/ac"
_INTEGRATION_URL = "https://m.stock.naver.com/api/stock/{code}/integration"
_BARS_URL = "https://api.stock.naver.com/chart/domestic/item/{code}/day"
_FINANCE_URL = "https://m.stock.naver.com/api/stock/{code}/finance/{frequency}"
_MARKET_INDEX_URL = "https://api.stock.naver.com/marketindex/{category}/{code}/prices"
_REPORTS_URL = "https://m.stock.naver.com/front-api/research/list"
_STOCK_REPORTS_URL = "https://m.stock.naver.com/api/research/stock/{code}"
_REPORT_URL = "https://m.stock.naver.com/api/research/company/{id}"
_REPORT_PAGE = "https://m.stock.naver.com/investment/research/company/{id}"
_NEWS_URL = "https://m.stock.naver.com/api/news/stock/{code}"
_NEWS_COUNT = 10
_REPORT_PAGE_SIZE = 1000
_NO_RATING = "없음"
_RANKING_URL = "https://m.stock.naver.com/api/stocks/marketValue/{market}"
_INDUSTRIES_URL = "https://m.stock.naver.com/api/stocks/industry"
_LIST_PAGE_SIZE = 100  # 종목 목록에서 한 번에 받을 수 있는 가장 많은 수
_LIST_WORKERS = 4
_NO_INDUSTRY = "기타"  # ETF 와 ETN 이 모인 묶음
_PAGE_SIZE = 60  # 한 번에 받을 수 있는 가장 많은 날수
_HEADERS = {"User-Agent": "Mozilla/5.0"}
_TIMEOUT_SECONDS = 10
# 리포트처럼 여러 번 묻는 자료를 빨리 받으려고 연결을 다시 쓴다.
_session = requests.Session()
_session.headers.update(_HEADERS)
_UNITS = {"조": 1e12, "억": 1e8}
_FREQUENCIES = {"annual": "annual", "quarterly": "quarter"}  # 화면의 이름 → 네이버의 이름
_INCOME_TITLES = {"revenue": "매출액", "operating_income": "영업이익", "net_income": "지배주주순이익"}


def search(query: str) -> list[dict[str, str]]:
    return parse_search(_get_json(_SEARCH_URL, {"q": query, "target": "stock"}))


def parse_search(payload: dict[str, Any]) -> list[dict[str, str]]:
    found = []
    for item in payload.get("items", []):
        symbol = yahoo_symbol(item["code"], item["typeCode"], item["nationCode"])
        if symbol:
            found.append({"symbol": symbol, "name": item["name"], "market": item["typeCode"]})
    return found


def fetch_indicators(code: str) -> dict[str, Any]:
    return parse_indicators(_get_json(_INTEGRATION_URL.format(code=code)))


def parse_indicators(payload: dict[str, Any]) -> dict[str, Any]:
    values = {item["code"]: item["value"] for item in payload.get("totalInfos", [])}
    return {
        "name": payload.get("stockName"),
        "per": _number(values.get("per")),
        "pbr": _number(values.get("pbr")),
        "dividend_yield": _number(values.get("dividendYieldRatio")),
        "market_cap": parse_amount(values.get("marketValue")),
    }


def fetch_reports(since: str, code: str | None = None) -> list[dict[str, Any]]:
    """since 이후에 나온 증권사 리포트의 목록. 최근 순서다. code 가 없으면 모든 종목이다. 목표주가는 fetch_report 로 따로 받는다."""
    found: list[dict[str, Any]] = []
    for page in count(1):
        params = {"page": str(page), "pageSize": str(_REPORT_PAGE_SIZE)}
        if code:
            rows = _get_json(_STOCK_REPORTS_URL.format(code=code), params)
        else:
            rows = _get_json(_REPORTS_URL, {**params, "category": "company"})["result"]
        found += [parse_report_row(row) for row in rows if row["writeDate"] >= since]
        if len(rows) < _REPORT_PAGE_SIZE or rows[-1]["writeDate"] < since:
            return found


def parse_report_row(row: dict[str, Any]) -> dict[str, Any]:
    return {"id": row["researchId"], "code": row["itemCode"], "firm": row["brokerName"], "date": row["writeDate"]}


def fetch_report(report_id: int) -> dict[str, Any]:
    return parse_report(_get_json(_REPORT_URL.format(id=report_id)))


def parse_report(payload: dict[str, Any]) -> dict[str, Any]:
    """목표주가를 내지 않은 리포트는 target 이 None 이다."""
    content = payload["researchContent"]
    rating = content.get("opinion")
    return {
        "firm": content["brokerName"],
        "date": content["writeDate"],
        "target": _number(content.get("goalPrice")) or None,
        "rating": None if rating == _NO_RATING else rating,
        "title": html.unescape(content["title"]),
        "url": _REPORT_PAGE.format(id=content["researchId"]),
    }


def fetch_news(code: str) -> list[dict[str, str]]:
    return parse_news(_get_json(_NEWS_URL.format(code=code), {"page": "1", "pageSize": str(_NEWS_COUNT)}))


def parse_news(groups: list[dict[str, Any]]) -> list[dict[str, str]]:
    """같은 사건을 다룬 기사는 묶여 있다. 묶음마다 첫 기사만 쓴다."""
    return [
        {
            "title": html.unescape(item["titleFull"]),
            "source": item["officeName"],
            "at": f"{datetime.strptime(item['datetime'], '%Y%m%d%H%M').isoformat()}+09:00",
            "url": item["mobileNewsUrl"],
        }
        for item in (group["items"][0] for group in groups if group["items"])
    ]


def fetch_bars(code: str, start: date, end: date) -> list[list[Any]]:
    """[날짜, 시가, 고가, 저가, 종가, 거래량]. 거래가 정지된 날은 시가가 0 이다."""
    period = {"startDateTime": f"{start:%Y%m%d}0000", "endDateTime": f"{end:%Y%m%d}0000"}
    return parse_bars(_get_json(_BARS_URL.format(code=code), period))


def parse_bars(rows: list[dict[str, Any]]) -> list[list[Any]]:
    prices = ("openPrice", "highPrice", "lowPrice", "closePrice", "accumulatedTradingVolume")
    return [[date.fromisoformat(row["localDate"]).isoformat(), *(row[name] for name in prices)] for row in rows]


def fetch_financials(code: str) -> dict[str, list[dict[str, Any]]]:
    return {
        kind: parse_financials(_get_json(_FINANCE_URL.format(code=code, frequency=name)))
        for kind, name in _FREQUENCIES.items()
    }


def parse_financials(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """증권사의 추정치(isConsensus)는 뺀다. ETF 처럼 재무제표가 없으면 빈 목록이다."""
    info = payload.get("financeInfo") or {}
    rows = {row["title"]: row["columns"] for row in info.get("rowList", [])}

    def amount(title: str, key: str) -> float | None:
        value = _number(rows.get(title, {}).get(key, {}).get("value"))
        return None if value is None else value * _UNITS["억"]

    return [
        {"period": f"{key[:4]}-{key[4:6]}"} | {name: amount(title, key) for name, title in _INCOME_TITLES.items()}
        for key in (item["key"] for item in info.get("trTitleList", []) if item["isConsensus"] == "N")
    ]


def fetch_market_index(category: str, code: str, start: date) -> list[list[Any]]:
    """[날짜, 종가]. 최근 날짜부터 한 쪽씩 주므로 start 에 닿거나 끝날 때까지 받는다."""
    url = _MARKET_INDEX_URL.format(category=category, code=code)
    points: dict[str, float] = {}
    for page in count(1):
        rows = parse_market_index(_get_json(url, {"page": str(page), "pageSize": str(_PAGE_SIZE)}))
        points |= dict(rows)
        if len(rows) < _PAGE_SIZE or min(points) < start.isoformat():
            break
    if not points:
        raise ValueError(f"{code} 의 값이 없다")
    return [[day, value] for day, value in sorted(points.items()) if day >= start.isoformat()]


def parse_market_index(rows: list[dict[str, Any]]) -> list[tuple[str, float]]:
    return [(row["localTradedAt"][:10], float(row["closePrice"].replace(",", ""))) for row in rows]


def fetch_ranking(minimum: float) -> list[list[Any]]:
    """[종목 코드, 이름, 시가총액]. 코스피와 코스닥에서 시가총액이 minimum 이상인 주식."""

    def ranking(market: str) -> list[list[Any]]:
        found = []
        for page in count(1):
            stocks = _get_list(_RANKING_URL.format(market=market), page)["stocks"]
            found += parse_ranking(stocks, market, minimum)
            # 시가총액이 큰 순서로 준다.
            if len(stocks) < _LIST_PAGE_SIZE or float(stocks[-1]["marketValueRaw"]) < minimum:
                return found

    with ThreadPoolExecutor() as pool:
        found = [row for rows in pool.map(ranking, ("KOSPI", "KOSDAQ")) for row in rows]
    if not found:
        raise ValueError("시가총액 순위가 비어 있다")
    return found


def parse_ranking(stocks: list[dict[str, Any]], market: str, minimum: float) -> list[list[Any]]:
    """ETF 와 ETN 은 뺀다."""
    rows = [
        [yahoo_symbol(item["itemCode"], market, "KOR"), item["stockName"], float(item["marketValueRaw"])]
        for item in stocks
        if item["stockEndType"] == "stock"
    ]
    return [row for row in rows if row[0] and row[2] >= minimum]


def fetch_industries() -> dict[str, str]:
    """종목 코드 → 업종 이름."""
    groups = _get_list(_INDUSTRIES_URL, 1)["groups"]
    pages = [
        (group, page)
        for group in groups
        if group["name"] != _NO_INDUSTRY
        for page in range(1, math.ceil(group["totalCount"] / _LIST_PAGE_SIZE) + 1)
    ]

    def codes(target: tuple[dict[str, Any], int]) -> dict[str, str]:
        group, page = target
        return {item["itemCode"]: group["name"] for item in _get_list(f"{_INDUSTRIES_URL}/{group['no']}", page)["stocks"]}

    with ThreadPoolExecutor(_LIST_WORKERS) as pool:
        return {code: name for found in pool.map(codes, pages) for code, name in found.items()}


def _number(text: str | None) -> float | None:
    """ "1,234.5배" → 1234.5. 값이 없거나("-", "N/A") 숫자가 아니면 None."""
    if text is None:
        return None
    try:
        return float(text.replace(",", "").rstrip("배%원"))
    except ValueError:
        return None


def parse_amount(text: str | None) -> float | None:
    """ "1,075조 1,306억" → 1075130600000000.0"""
    parts = re.findall(r"([\d,]+)(조|억)", text or "")
    return sum(float(digits.replace(",", "")) * _UNITS[unit] for digits, unit in parts) or None


def _get_list(url: str, page: int) -> dict[str, Any]:
    return _get_json(url, {"page": str(page), "pageSize": str(_LIST_PAGE_SIZE)})


def _get_json(url: str, params: dict[str, str] | None = None) -> Any:
    response = _session.get(url, params=params, timeout=_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()
