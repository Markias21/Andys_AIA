"""화면이 요청하는 데이터를 조립한다."""

import math
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from hashlib import sha256
from pathlib import Path
from typing import Any

import pandas as pd

from engine import gold, indicators, korean, macro, opinions, research, screener, sizing, us_opinions
from engine.backtest import ExitRules
from engine.cache import Cache, Cached
from engine.costs import costs_for
from engine.errors import UserError
from engine.markets import Market, korean_code, last_settled_day, market_of
from engine.settings import (
    BARS_TTL,
    FINANCIALS_TTL,
    HISTORY_YEARS,
    INDUSTRIES_TTL,
    NEWS_TTL,
    PARTIAL_TTL,
    PROFILE_TTL,
    SEARCH_TTL,
    STOCKS_TTL,
)
from engine.sources import naver, yahoo

MOVING_AVERAGES = (20, 60, 120)
BETA_WEEKS = 104
MIN_BETA_WEEKS = 52
MACRO_WORKERS = 12
REPORT_WORKERS = 6

_METHOD_KEY = "backtest-method"
_METHOD_FILES = ("strategies.py", "indicators.py", "backtest.py", "research.py", "sizing.py", "costs.py")
_BAR_COLUMNS = ["date", "open", "high", "low", "close", "adjusted", "volume"]


class Service:
    def __init__(self, cache: Cache):
        self._cache = cache

    def search(self, query: str) -> list[dict[str, str]]:
        query = query.strip()
        if not query:
            return []
        return self._cache.get(f"search:{query.lower()}", SEARCH_TTL, lambda: naver.search(query)).value

    def chart(self, symbol: str) -> dict[str, Any]:
        market = market_of(symbol)
        bars, source = self._bars(symbol, market)
        line, signal = indicators.macd(bars["close"])
        columns = {name: bars[name] for name in ("open", "high", "low", "close", "volume")}
        columns |= {f"ma{window}": indicators.sma(bars["close"], window) for window in MOVING_AVERAGES}
        columns |= {"rsi": indicators.rsi(bars["close"]), "macd": line, "macd_signal": signal}
        year = bars.loc[_weeks_before(bars.index[-1], 52) :]
        return {
            "symbol": symbol,
            "currency": market.currency,
            "dates": list(bars.index),
            **{name: _numbers(values) for name, values in columns.items()},
            "high_52w": float(year["high"].max()),
            "low_52w": float(year["low"].min()),
            "is_stale": source.is_stale,
        }

    def profile(self, symbol: str) -> dict[str, Any]:
        market = market_of(symbol)
        info = self._info(symbol).value
        profile = {**info, "market": market.name, "pbr": self._price_to_book(symbol, info)}
        if code := korean_code(symbol):
            # 국내 종목은 야후에 PER 이 없고 이름이 영문이며, 시가총액에 우선주가 섞여 있다.
            naver_info = self._cache.get(f"naver:{code}", PROFILE_TTL, lambda: naver.fetch_indicators(code)).value
            profile |= {key: value for key, value in naver_info.items() if value is not None}
        profile["beta"] = self._beta(symbol, market)
        profile["beta_benchmark"] = market.benchmark_name
        return profile

    def financials(self, symbol: str) -> dict[str, Any]:
        market_of(symbol)
        return self._financials(symbol).value

    def is_backtest_changed(self) -> bool:
        """마지막으로 모은 뒤에 전략이나 계산 방법이 바뀌었는지."""
        return self._cache.read(_METHOD_KEY) != _backtest_method()

    def remember_backtest(self) -> None:
        self._cache.write(_METHOD_KEY, _backtest_method())

    def backtest(self, symbol: str, rules: ExitRules) -> dict[str, Any]:
        market = market_of(symbol)
        bars, source = self._bars(symbol, market)
        costs = costs_for(market, self._info(symbol).value["is_etf"])
        adjusted = adjust_for_dividends(bars)
        return {
            **research.compare(adjusted, costs, rules),
            "position": sizing.position(adjusted, costs, rules),
            "is_stale": source.is_stale,
        }

    def stocks(self, name: str) -> dict[str, Any]:
        """한 시장의 종목 목록. 거르고 정렬하는 것은 화면이 한다."""
        listing = screener.LISTINGS.get(name)
        if listing is None:
            raise UserError("없는 시장입니다.", 404)
        minimum = listing.min_market_cap
        if listing.market.is_korean:
            floor = minimum * screener.YAHOO_MARGIN
            requests = [
                ("ranking:kr", STOCKS_TTL, lambda: naver.fetch_ranking(minimum)),
                ("industries:kr", INDUSTRIES_TTL, naver.fetch_industries),
                ("stocks:kr", STOCKS_TTL, lambda: yahoo.fetch_stocks(listing.region, floor)),
            ]
            combine = screener.korean_stocks
        else:
            requests = [("stocks:us", STOCKS_TTL, lambda: yahoo.fetch_stocks(listing.region, minimum))]
            combine = screener.us_stocks
        with ThreadPoolExecutor() as pool:
            sources = list(pool.map(lambda request: self._cache.get(*request), requests))
        stocks = combine(*(source.value for source in sources))
        return {
            "currency": listing.market.currency,
            "stocks": stocks,
            "is_stale": any(source.is_stale for source in sources),
        }

    def outlook(self, name: str) -> dict[str, Any]:
        """한 시장에서 최근에 나온 목표주가가 있는 종목."""
        listing, found = self.stocks(name), self.stock_opinions(name)
        return {
            "currency": listing["currency"],
            "stocks": screener.with_targets(listing["stocks"], found["stocks"]),
            "is_partial": found["is_partial"],
            "is_stale": listing["is_stale"] or found["is_stale"],
        }

    def stock_opinions(self, name: str) -> dict[str, Any]:
        """한 시장의 종목별 목표주가. 의견이 없는 종목은 뺀다."""
        listing = self.stocks(name)
        symbols = [stock["symbol"] for stock in listing["stocks"]]
        quotes = self._cache.get(f"quotes:{name}", STOCKS_TTL, lambda: yahoo.fetch_quotes(symbols))

        def load() -> tuple[dict[str, list[opinions.Opinion]], bool]:
            return (self._korean_opinions(symbols), False) if name == "kr" else us_opinions.collect(self._cache, quotes.value, date.today())

        source = self._cache.get(f"opinions:{name}", PARTIAL_TTL if self.has_partial_opinions(name) else STOCKS_TTL, load)
        found, is_partial = source.value
        today = date.today()
        views = {
            symbol: opinions.view(rows, quotes.value[symbol]["price"], today)
            for symbol, rows in found.items()
            if symbol in quotes.value
        }
        return {
            "currency": listing["currency"],
            "stocks": {symbol: view for symbol, view in views.items() if view["opinions"]},
            "is_partial": is_partial,  # 최근에 나온 의견이 빠졌을 수 있다
            "is_stale": source.is_stale or quotes.is_stale,
        }

    def has_partial_opinions(self, name: str) -> bool:
        """마지막으로 모은 목표주가에 최근 의견이 빠졌을 수 있는지."""
        _, is_partial = self._cache.read(f"opinions:{name}") or ({}, False)
        return is_partial

    def analysts(self, symbol: str) -> dict[str, Any]:
        """한 종목의 목표주가."""
        market = market_of(symbol)
        quotes = self._cache.get(f"quote:{symbol}", BARS_TTL, lambda: yahoo.fetch_quotes([symbol])).value
        if symbol not in quotes:
            raise UserError("지금 가격을 알 수 없어 상승여력을 계산하지 못했습니다.", 502)
        code = korean_code(symbol)
        if code:
            found, is_partial = self._reported_opinions(code), False
            rows = found[code]
        else:
            found, is_partial = us_opinions.collect(self._cache, quotes, date.today())
            rows = found.get(symbol, [])
        return {"currency": market.currency, "is_partial": is_partial, **opinions.view(rows, quotes[symbol]["price"], date.today())}

    def _korean_opinions(self, symbols: list[str]) -> dict[str, list[opinions.Opinion]]:
        found = self._reported_opinions()
        return {symbol: found[code] for symbol in symbols if (code := korean_code(symbol)) in found}

    def _reported_opinions(self, code: str | None = None) -> dict[str, list[opinions.Opinion]]:
        """증권사마다 가장 최근 리포트의 목표주가. 리포트의 내용은 바뀌지 않으므로 한 번만 받는다."""
        listed = self._cache.get(f"reports:{code or 'all'}", PROFILE_TTL, lambda: naver.fetch_reports(opinions.oldest(date.today()), code)).value
        by_code: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in listed:
            by_code[row["code"]].append(row)
        latest = [(key, row["id"]) for key, rows in by_code.items() for row in opinions.latest_by_firm(rows)]
        found: dict[str, list[opinions.Opinion]] = defaultdict(list)
        with ThreadPoolExecutor(REPORT_WORKERS) as pool:
            reports = pool.map(lambda item: self._cache.get(f"report:{item[1]}", math.inf, lambda: naver.fetch_report(item[1])).value, latest)
            for (key, _), report in zip(latest, reports, strict=True):
                if report["target"]:
                    found[key].append(report)
        return found

    def news(self, symbol: str) -> list[dict[str, str]]:
        market_of(symbol)
        code = korean_code(symbol)
        fetch = (lambda: naver.fetch_news(code)) if code else (lambda: yahoo.fetch_news(symbol))
        return self._cache.get(f"news:{symbol}", NEWS_TTL, fetch).value

    def market(self) -> list[dict[str, Any]]:
        """모든 시장 지표의 요약. 받지 못한 지표는 오류만 담고 나머지는 그대로 보여준다."""
        with ThreadPoolExecutor(MACRO_WORKERS) as pool:
            return list(pool.map(self._indicator_summary, macro.INDICATORS))

    def market_series(self, key: str) -> dict[str, Any]:
        indicator = next((item for item in macro.INDICATORS if item.key == key), None)
        if indicator is None:
            raise UserError("없는 지표입니다.", 404)
        values = indicator.values(lambda name: self._macro(name)[0])
        return {**_describe(indicator), "dates": list(values.index), "values": _numbers(values)}

    def gold_report(self) -> dict[str, Any]:
        """금 괴리율의 지금 수준과 역대 기록."""
        sources = [self._macro(name) for name in ("gold_krx", "gold", "usd_krw")]
        return {**gold.report(*(values for values, _ in sources)), "is_stale": any(is_stale for _, is_stale in sources)}

    def _indicator_summary(self, indicator: macro.Indicator) -> dict[str, Any]:
        stale = []

        def load(name: str) -> pd.Series:
            values, is_stale = self._macro(name)
            stale.append(is_stale)
            return values

        try:
            summary = macro.summarize(indicator, indicator.values(load))
        except UserError as failure:
            return {**_describe(indicator), "error": str(failure)}
        return {**_describe(indicator), **summary, "is_stale": any(stale)}

    def _macro(self, name: str) -> tuple[pd.Series, bool]:
        series = macro.SERIES[name]
        start = _history_start()
        source = self._cache.get(f"macro:{name}", series.ttl, lambda: series.fetch(start))
        values = pd.Series(dict(source.value), dtype=float)
        if series.market:
            values = values.loc[: last_settled_day(series.market)]
        if series.is_step:
            values = macro.fill_steps(values, date.today()).loc[start.isoformat() :]
        return values, source.is_stale

    def _info(self, symbol: str) -> Cached:
        return self._cache.get(f"info:{symbol}", PROFILE_TTL, lambda: yahoo.fetch_info(symbol))

    def _financials(self, symbol: str) -> Cached:
        return self._cache.get(f"financials:{symbol}", FINANCIALS_TTL, lambda: _fetch_financials(symbol))

    def _bars(self, symbol: str, market: Market) -> tuple[pd.DataFrame, Cached]:
        """확정된 일봉만. 장중에는 오늘의 봉이 계속 바뀌므로 뺀다."""
        source = self._cache.get(f"bars:{symbol}", BARS_TTL, lambda: _fetch_bars(symbol))
        bars = pd.DataFrame(source.value, columns=_BAR_COLUMNS).set_index("date")
        return bars.loc[: last_settled_day(market)], source

    def _price_to_book(self, symbol: str, info: dict[str, Any]) -> float | None:
        """야후의 PBR 은 주식 종류가 여럿인 회사(BRK-B)에서 틀리므로 시가총액 ÷ 자본으로 계산한다."""
        financials = self._financials(symbol).value
        periods = financials["quarterly"] or financials["annual"]
        equity = periods[-1]["equity"] if periods else None
        if not equity or equity <= 0 or not info["market_cap"] or financials["currency"] != info["currency"]:
            return None
        return info["market_cap"] / equity

    def _beta(self, symbol: str, market: Market) -> float | None:
        bars, _ = self._bars(symbol, market)
        benchmark, _ = self._bars(market.benchmark, market)
        return beta(bars["adjusted"], benchmark["adjusted"])


def _fetch_bars(symbol: str) -> list[list[Any]]:
    bars = yahoo.fetch_bars(symbol)
    code = korean_code(symbol)
    return korean.merge_bars(bars, naver.fetch_bars(code, _history_start(), date.today())) if code else bars


def _fetch_financials(symbol: str) -> dict[str, Any]:
    financials = yahoo.fetch_financials(symbol)
    code = korean_code(symbol)
    return korean.merge_financials(financials, naver.fetch_financials(code)) if code else financials


def _backtest_method() -> str:
    """백테스트를 하는 코드의 지문."""
    folder = Path(__file__).parent
    return sha256(b"".join((folder / name).read_bytes() for name in _METHOD_FILES)).hexdigest()


def _history_start() -> date:
    return date.today() - timedelta(days=round(HISTORY_YEARS * 365.25))


def adjust_for_dividends(bars: pd.DataFrame) -> pd.DataFrame:
    """배당을 재투자한 것으로 보고 모든 가격을 조정한다. 배당락이 매도 신호로 잡히지 않는다."""
    ratio = bars["adjusted"] / bars["close"]
    return pd.DataFrame({name: bars[name] * ratio for name in ("open", "high", "low", "close")}, index=bars.index)


def beta(prices: pd.Series, benchmark: pd.Series) -> float | None:
    """최근 2년의 주간 수익률로 계산한 베타. 1년치가 안 되면 None."""
    both = pd.concat([prices, benchmark], axis=1, keys=["stock", "index"]).dropna()
    both.index = pd.to_datetime(both.index)
    weekly = both.resample("W-FRI").last().pct_change(fill_method=None).dropna().tail(BETA_WEEKS)
    variance = weekly["index"].var()
    if len(weekly) < MIN_BETA_WEEKS or not variance:
        return None
    return float(weekly["stock"].cov(weekly["index"]) / variance)


def _describe(indicator: macro.Indicator) -> dict[str, Any]:
    names = ("key", "name", "group", "unit", "term", "is_rate", "frequency")
    return {name: getattr(indicator, name) for name in names}


def _weeks_before(day: str, weeks: int) -> str:
    return (date.fromisoformat(day) - timedelta(weeks=weeks)).isoformat()


def _numbers(values: pd.Series) -> list[float | None]:
    return [round(value, 4) if math.isfinite(value) else None for value in values.astype(float).tolist()]
