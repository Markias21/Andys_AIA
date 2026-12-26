"""네이버 증권: 한글 종목 검색과 국내 종목의 투자 지표."""

import re
from typing import Any

import requests

from engine.markets import yahoo_symbol

_SEARCH_URL = "https://ac.stock.naver.com/ac"
_INTEGRATION_URL = "https://m.stock.naver.com/api/stock/{code}/integration"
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


def _get_json(url: str, params: dict[str, str] | None = None) -> dict[str, Any]:
    response = requests.get(url, params=params, headers=_HEADERS, timeout=_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()
