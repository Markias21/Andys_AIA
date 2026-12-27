"""산업별 종목 목록과 목표주가 목록. 종목마다 조회하지 않고, 네이버와 야후가 주는 목록을 합친다."""

from dataclasses import dataclass
from typing import Any

from engine.markets import KOSPI, US, Market

Stock = dict[str, Any]


@dataclass(frozen=True)
class Listing:
    market: Market
    region: str  # 야후의 지역 이름
    # 이보다 작은 회사는 모으지 않는다. 화면에서 고를 수 있는 가장 작은 기준(public/stocks.js)과 같다.
    min_market_cap: float


LISTINGS = {"kr": Listing(KOSPI, "kr", 5e10), "us": Listing(US, "us", 5e8)}

# 야후의 국내 시가총액은 네이버와 다를 수 있어, 기준 근처의 종목이 빠지지 않도록 더 넓게 받는다.
YAHOO_MARGIN = 0.5


def korean_stocks(ranking: list[list[Any]], industries: dict[str, str], yahoo: list[Stock]) -> list[Stock]:
    """이름, 시가총액, 업종은 네이버, 성장률과 이익률은 야후. 야후에 없는 종목은 두 값을 비워 둔다."""
    known = {row["symbol"]: row for row in yahoo}
    return [
        {
            "symbol": symbol,
            "name": name,
            "sector": None,
            "industry": industries.get(symbol.split(".")[0]),
            "market_cap": market_cap,
            "revenue_growth": known.get(symbol, {}).get("revenue_growth"),
            "operating_margin": known.get(symbol, {}).get("operating_margin"),
        }
        for symbol, name, market_cap in ranking
        if is_common(symbol)
    ]


def is_common(symbol: str) -> bool:
    """국내 보통주의 코드는 0 으로 끝난다. 우선주는 같은 회사가 두 번 나오게 하므로 뺀다."""
    return symbol.split(".")[0].endswith("0")


def us_stocks(yahoo: list[Stock]) -> list[Stock]:
    """우선주(JPM-PC)와 산업이 없는 상장 채권을 빼고, 주식 종류가 여럿인 회사(GOOGL, GOOG)는 시가총액이 가장 큰 것만 남긴다."""
    companies: dict[str, Stock] = {}
    for row in sorted(yahoo, key=lambda row: -row["market_cap"]):
        if row["industry"] and "-P" not in row["symbol"]:
            companies.setdefault(row["name"], row)
    return list(companies.values())


def with_targets(stocks: list[Stock], targets: list[Stock]) -> list[Stock]:
    """목표주가가 있는 종목만. upside(상승여력)는 지금 가격에서 목표주가까지의 비율이다."""
    known = {row["symbol"]: row for row in targets}
    kept = ("symbol", "name", "sector", "industry", "market_cap")
    return [
        {name: stock[name] for name in kept}
        | {name: known[stock["symbol"]][name] for name in ("price", "target", "low", "high")}
        | {"upside": upside(known[stock["symbol"]])}
        for stock in stocks
        if stock["symbol"] in known
    ]


def upside(row: dict[str, Any]) -> float | None:
    return round(row["target"] / row["price"] - 1, 4) if row["target"] and row["price"] else None
