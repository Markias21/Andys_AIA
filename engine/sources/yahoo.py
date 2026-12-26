"""야후 파이낸스: 일봉, 기업 정보, 재무제표.

국내 일봉의 종가는 정규장 종가다. 네이버 차트의 종가는 2026년 9월 무렵부터 정규장 종가와 다른 날이 많아 쓰지 않는다.
"""

import math
from collections.abc import Callable
from datetime import date
from typing import Any

import pandas as pd
import yfinance as yf

from engine.errors import UserError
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
        raise UserError(_NOT_FOUND, 404)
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
