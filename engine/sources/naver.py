"""네이버 증권: 한글 종목 검색, 국내 종목의 투자 지표, 국채 금리와 금현물."""

import re
from datetime import date
from itertools import count
from typing import Any

import requests

from engine.markets import yahoo_symbol

_SEARCH_URL = "https://ac.stock.naver.com/ac"
_INTEGRATION_URL = "https://m.stock.naver.com/api/stock/{code}/integration"
_MARKET_INDEX_URL = "https://api.stock.naver.com/marketindex/{category}/{code}/prices"
_PAGE_SIZE = 60  # 한 번에 받을 수 있는 가장 많은 날수
_HEADERS = {"User-Agent": "Mozilla/5.0"}
_TIMEOUT_SECONDS = 10
_UNITS = {"조": 1e12, "억": 1e8}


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


def _get_json(url: str, params: dict[str, str] | None = None) -> Any:
    response = requests.get(url, params=params, headers=_HEADERS, timeout=_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()
