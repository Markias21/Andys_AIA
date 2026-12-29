"""야후 파이낸스: 일봉, 기업 정보, 재무제표, 조건 검색, 목표주가, 기사.

국내 종목은 틀리거나 빠진 값이 있어 engine/korean.py 에서 네이버의 값과 합친다.
"""

import math
from collections.abc import Callable
from datetime import date, datetime, timezone
from itertools import count
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf
from yfinance.data import YfData

from engine.errors import UserError
from engine.markets import US
from engine.settings import HISTORY_YEARS

_NOT_FOUND = "찾을 수 없는 종목입니다. 코드를 확인해 주세요."

# 화면에 쓰는 항목 → 야후의 항목 이름. 앞의 이름부터 찾는다.
_INCOME_ROWS = {
    "revenue": ("Total Revenue", "Operating Revenue"),
    "operating_income": ("Operating Income",),
    "net_income": ("Net Income",),
}
_BALANCE_ROWS = {
    "liabilities": ("Total Liabilities Net Minority Interest",),
    "equity": ("Stockholders Equity",),
}


_QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote"
_TARGET_FIELDS = ("targetPriceMean", "targetPriceMedian", "targetPriceLow", "targetPriceHigh")
_QUOTE_BATCH = 200  # 주소가 너무 길어지지 않는 종목 수
_SUMMARY_URL = "https://query2.finance.yahoo.com/v10/finance/quoteSummary/{symbol}"
_NEWS_URL = "https://query1.finance.yahoo.com/v1/finance/search"
_NEWS_COUNT = 10
_SCREENER_URL = "https://query1.finance.yahoo.com/v1/finance/screener"
_SCREENER_PAGE_SIZE = 250  # 한 번에 받을 수 있는 가장 많은 종목 수
_SCREENER_FIELDS = (
    "ticker",
    "companyshortname",
    "sector",
    "industry",
    "intradaymarketcap",
    "totalrevenues.lasttwelvemonths",
    "totalrevenues1yrgrowth.lasttwelvemonths",
    "operatingincome.lasttwelvemonths",
)
# 뉴욕증권거래소, 나스닥, NYSE American. 장외시장에는 외국 회사가 겹쳐 나오므로 쓰지 않는다.
_US_EXCHANGES = ("NYQ", "NMS", "NGM", "NCM", "ASE")


def fetch_bars(symbol: str) -> list[list[Any]]:
    """[날짜, 시가, 고가, 저가, 종가, 배당까지 조정한 종가, 거래량]. 가격은 액면분할을 조정한 값이다."""
    history = _request(lambda: yf.Ticker(symbol).history(period=f"{HISTORY_YEARS}y", auto_adjust=False))
    if history.empty:
        raise UserError(_NOT_FOUND, 404)
    return parse_history(history)


def parse_history(history: pd.DataFrame) -> list[list[Any]]:
    prices = history[["Open", "High", "Low", "Close", "Adj Close"]]
    # 값이 비었거나 0 인 날은 가격을 알 수 없는 날이다. 추정해서 채우지 않고 뺀다.
    valid = history[(prices.notna() & (prices > 0)).all(axis=1)]
    return [
        [day.strftime("%Y-%m-%d"), *(float(value) for value in row), int(volume)]
        for day, *row, volume in valid[[*prices.columns, "Volume"]].fillna({"Volume": 0}).itertuples(name=None)
    ]


def fetch_closes(symbol: str, start: date) -> list[list[Any]]:
    """[날짜, 종가]. 지수, 환율, 원자재에 쓴다. 유가처럼 음수가 될 수 있는 값도 그대로 둔다."""
    closes = _request(lambda: yf.Ticker(symbol).history(start=start.isoformat(), auto_adjust=False))["Close"].dropna()
    if closes.empty:
        raise ValueError(f"{symbol} 의 값이 없다")
    return [[day.strftime("%Y-%m-%d"), float(value)] for day, value in closes.items()]


def fetch_info(symbol: str) -> dict[str, Any]:
    info = _request(lambda: yf.Ticker(symbol).info)
    if not info.get("quoteType"):
        # 요청이 제한되어도 빈 값이 온다. 시세가 있으면 있는 종목이므로 나중에 다시 받는다.
        if _request(lambda: yf.Ticker(symbol).history(period="5d")).empty:
            raise UserError(_NOT_FOUND, 404)
        raise ValueError(f"{symbol} 의 정보가 비어 있다")
    return {
        "name": info.get("longName") or info.get("shortName") or symbol,
        "is_etf": info["quoteType"] == "ETF",
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "summary": info.get("longBusinessSummary"),
        "currency": info.get("currency"),
        "market_cap": _finite(info.get("marketCap")),
        "per": _finite(info.get("trailingPE")),
        "roe": _finite(info.get("returnOnEquity")),
        "dividend_yield": _finite(info.get("dividendYield")),
    }


def fetch_financials(symbol: str) -> dict[str, Any]:
    ticker = yf.Ticker(symbol)
    return {
        "currency": _request(lambda: ticker.info).get("financialCurrency"),
        "annual": parse_statements(ticker.income_stmt, ticker.balance_sheet),
        "quarterly": parse_statements(ticker.quarterly_income_stmt, ticker.quarterly_balance_sheet),
    }


def parse_statements(income: pd.DataFrame, balance: pd.DataFrame) -> list[dict[str, Any]]:
    """기간이 오래된 순서. 없는 항목은 None 이다."""
    periods = []
    for period in sorted(income.columns):
        row = {"period": period.strftime("%Y-%m")}
        row |= {key: _cell(income, names, period) for key, names in _INCOME_ROWS.items()}
        row |= {key: _cell(balance, names, period) for key, names in _BALANCE_ROWS.items()}
        # 야후는 값이 거의 없는 오래된 기간을 덧붙이기도 한다.
        if row["revenue"] is not None or row["net_income"] is not None:
            periods.append(row)
    return periods


def fetch_stocks(region: str, minimum: float) -> list[dict[str, Any]]:
    """시가총액이 minimum 보다 큰 주식. yf.screen 은 매출과 이익을 주지 않아 같은 주소를 직접 부른다."""
    conditions = [_condition("EQ", "region", region), _condition("GT", "intradaymarketcap", minimum)]
    if region == "us":
        conditions.append(_condition("OR", *(_condition("EQ", "exchange", name) for name in _US_EXCHANGES)))
    found: dict[str, dict[str, Any]] = {}
    for offset in count(0, _SCREENER_PAGE_SIZE):
        body = {
            "offset": offset,
            "size": _SCREENER_PAGE_SIZE,
            "sortField": "intradaymarketcap",
            "sortType": "DESC",
            "quoteType": "EQUITY",
            "query": _condition("AND", *conditions),
            "userId": "",
            "userIdType": "guid",
            "includeFields": _SCREENER_FIELDS,
        }
        response = YfData().post(_SCREENER_URL, body=body, params={"formatted": "false", "useRecordsResponse": "true"})
        response.raise_for_status()
        result = response.json()["finance"]["result"][0]
        found |= {row["symbol"]: row for row in map(parse_stock, result["records"])}
        if not result["records"] or offset + _SCREENER_PAGE_SIZE >= result["total"]:
            break
    if not found:
        raise ValueError(f"{region} 의 종목 목록이 비어 있다")
    return list(found.values())


def fetch_quotes(symbols: list[str]) -> dict[str, dict[str, Any]]:
    """지금 가격과 목표주가의 집계. 여러 종목을 한 번에 묻는다. 가격을 모르는 종목은 뺀다."""
    fields = ",".join(("regularMarketPrice", *_TARGET_FIELDS))
    found = {}
    for start in range(0, len(symbols), _QUOTE_BATCH):
        query = {"symbols": ",".join(symbols[start : start + _QUOTE_BATCH]), "fields": fields, "formatted": "false"}
        response = YfData().get(_QUOTE_URL, params=query)
        response.raise_for_status()
        found |= {quote["symbol"]: parsed for quote in response.json()["quoteResponse"]["result"] if (parsed := parse_quote(quote))}
    return found


def parse_quote(quote: dict[str, Any]) -> dict[str, Any] | None:
    """targets 는 의견이 바뀌었는지 알아보는 데만 쓴다. 날짜가 없어 화면에는 쓰지 않는다. 의견이 없으면 None 이다."""
    price = _finite(quote.get("regularMarketPrice"))
    if not price or price <= 0:
        return None
    values = [quote.get(name) for name in _TARGET_FIELDS]
    return {"price": price, "targets": "/".join(map(str, values)) if any(values) else None}


def fetch_opinions(symbol: str, since: str) -> list[dict[str, Any]]:
    """미국 종목에 증권사가 낸 목표주가. since 이후의 것만."""
    params = {"modules": "upgradeDowngradeHistory,defaultKeyStatistics", "formatted": "false"}
    response = YfData().get(_SUMMARY_URL.format(symbol=symbol), params=params)
    if response.status_code == 404:
        return []
    response.raise_for_status()
    return [opinion for opinion in parse_opinions(response.json()) if opinion["date"] >= since]


def parse_opinions(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """액면분할 전의 목표주가는 조정되어 있지 않아 지금 가격과 비교할 수 없으므로 뺀다."""
    [result] = payload["quoteSummary"]["result"] or [{}]
    split = result.get("defaultKeyStatistics", {}).get("lastSplitDate") or 0
    return [
        {
            "firm": row["firm"],
            "date": datetime.fromtimestamp(row["epochGradeDate"], ZoneInfo(US.timezone)).date().isoformat(),
            "target": float(row["currentPriceTarget"]),
            "rating": row.get("toGrade") or None,
        }
        for row in result.get("upgradeDowngradeHistory", {}).get("history", [])
        # 등급만 바꾸고 목표주가를 내지 않으면 0 이다.
        if row.get("currentPriceTarget") and row["epochGradeDate"] >= split
    ]


def fetch_news(symbol: str) -> list[dict[str, str]]:
    response = YfData().get(_NEWS_URL, params={"q": symbol, "newsCount": _NEWS_COUNT, "quotesCount": 0})
    response.raise_for_status()
    return parse_news(response.json(), symbol)


def parse_news(payload: dict[str, Any], symbol: str) -> list[dict[str, str]]:
    """검색 결과에는 관계없는 기사가 섞일 수 있어, 이 종목을 다룬다고 표시된 기사만 쓴다."""
    return [
        {
            "title": item["title"],
            "source": item["publisher"],
            "at": datetime.fromtimestamp(item["providerPublishTime"], timezone.utc).isoformat(),
            "url": item["link"],
        }
        for item in payload.get("news", [])
        if symbol in item.get("relatedTickers", [])
    ]


def _condition(operator: str, *operands: Any) -> dict[str, Any]:
    return {"operator": operator, "operands": operands}


def parse_stock(record: dict[str, Any]) -> dict[str, Any]:
    """성장률과 이익률은 최근 12개월의 비율(0.1 = 10%)이다."""
    revenue = _finite(record.get("totalRevenueLtm"))
    income = _finite(record.get("operatingIncomeLtm"))
    growth = _finite(record.get("totalRevenue1YrGrowthPercentLtm"))
    industry = record.get("industry")
    return {
        "symbol": record["ticker"],
        "name": record["companyName"],
        "sector": record.get("sector"),
        # 기업 정보(fetch_info)와 같은 표기로 맞춘다.
        "industry": industry and industry.replace("—", " - "),
        "market_cap": float(record["marketCap"]),
        "revenue_growth": None if growth is None else round(growth / 100, 4),
        "operating_margin": round(income / revenue, 4) if income is not None and revenue and revenue > 0 else None,
    }


def _request[T](send: Callable[[], T]) -> T:
    """없는 종목이라는 응답(404)은 일시적인 실패와 구분한다."""
    try:
        return send()
    except Exception as failure:
        if getattr(getattr(failure, "response", None), "status_code", None) == 404:
            raise UserError(_NOT_FOUND, 404) from failure
        raise


def _cell(statement: pd.DataFrame, names: tuple[str, ...], period: Any) -> float | None:
    if period not in statement.columns:
        return None
    return next((_finite(statement.at[name, period]) for name in names if name in statement.index), None)


def _finite(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if math.isfinite(value) else None
