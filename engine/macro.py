"""시장 지표의 정의와 계산.

새 지표는 SERIES 에 받는 방법을, INDICATORS 에 보여주는 방법을 더하면 된다. 적은 순서가 화면의 순서다.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any

import pandas as pd

from engine.markets import KOSPI, US, Market
from engine.settings import HOUR
from engine.sources import naver, official, yahoo

TROY_OUNCE_GRAMS = 31.1034768
SPARK_DAYS = 365
SPARK_POINTS = 60

_DAILY_TTL = 3 * HOUR
_OFFICIAL_TTL = 12 * HOUR


@dataclass(frozen=True)
class Series:
    """받아 오는 원본. fetch 는 시작일을 받아 [날짜, 값] 을 날짜순으로 돌려준다."""

    fetch: Callable[[date], list[list[Any]]]
    # 마감 전의 값을 빼기 위한 시장. 발표되는 통계는 None 이다.
    market: Market | None = None
    ttl: int = _DAILY_TTL
    # 바뀐 날만 적힌 값. 다음에 바뀔 때까지 같은 값이 이어진다.
    is_step: bool = False


def _yahoo(symbol: str, market: Market = US) -> Series:
    return Series(lambda start: yahoo.fetch_closes(symbol, start), market)


def _naver(category: str, code: str, market: Market) -> Series:
    return Series(lambda start: naver.fetch_market_index(category, code, start), market)


SERIES: dict[str, Series] = {
    "kospi": _yahoo("^KS11", KOSPI),
    "kosdaq": _yahoo("^KQ11", KOSPI),
    "sp500": _yahoo("^GSPC"),
    "nasdaq": _yahoo("^IXIC"),
    "vix": _yahoo("^VIX"),
    "usd_krw": _yahoo("KRW=X"),
    "jpy_krw": _yahoo("JPYKRW=X"),
    "usd_cny": _yahoo("CNY=X"),
    "dollar_index": _yahoo("DX-Y.NYB"),
    "gold": _yahoo("GC=F"),
    "gold_krx": _naver("metals", "M04020000", KOSPI),
    "wti": _yahoo("CL=F"),
    "kr_base": Series(official.fetch_korean_base_rate, ttl=_OFFICIAL_TTL, is_step=True),
    "kr_3y": _naver("bond", "KR3YT=RR", KOSPI),
    "kr_10y": _naver("bond", "KR10YT=RR", KOSPI),
    "us_base": Series(official.fetch_us_base_rate, ttl=_OFFICIAL_TTL, is_step=True),
    "us_3m": _yahoo("^IRX"),
    "us_2y": _naver("bond", "US2YT=RR", US),
    "us_10y": _yahoo("^TNX"),
    "kr_cpi": Series(lambda start: official.fetch_inflation("KOR", start), ttl=_OFFICIAL_TTL),
    "us_cpi": Series(lambda start: official.fetch_inflation("USA", start), ttl=_OFFICIAL_TTL),
}

Load = Callable[[str], pd.Series]


@dataclass(frozen=True)
class Indicator:
    key: str
    name: str
    group: str
    unit: str
    term: str | None = None  # 설명이 있는 용어 (glossary.js)
    # 금리처럼 값 자체가 비율이면 변화율이 아니라 차이(%p)로 비교한다.
    is_rate: bool = False
    frequency: str = "daily"  # daily, monthly, step
    build: Callable[[Load], pd.Series] | None = None  # 없으면 같은 이름의 원본을 그대로 쓴다

    def values(self, load: Load) -> pd.Series:
        return self.build(load) if self.build else load(self.key)


def _yen_per_hundred(load: Load) -> pd.Series:
    return load("jpy_krw") * 100


def _yuan(load: Load) -> pd.Series:
    # 야후의 위안/원은 과거 값이 없어 달러를 거쳐 계산한다.
    return (load("usd_krw") / load("usd_cny")).dropna()


def _yield_spread(load: Load) -> pd.Series:
    return (load("us_10y") - load("us_3m")).dropna()


def gold_premium(krx: pd.Series, gold: pd.Series, usd_krw: pd.Series) -> pd.Series:
    """KRX 금이 국제 금보다 얼마나 비싼지(%).

    KRX 는 뉴욕보다 먼저 마감한다. 같은 날짜의 국제 가격은 KRX 마감 뒤에 정해지므로 그 전 날짜의 값과 비교한다.
    """
    dollars = pd.Series(gold.to_numpy(), pd.to_datetime(gold.index) + pd.Timedelta(days=1))
    rates = pd.Series(usd_krw.to_numpy(), pd.to_datetime(usd_krw.index) + pd.Timedelta(days=1))
    days = pd.to_datetime(krx.index)
    # 연휴로 며칠 비어 있으면 가장 최근 값을 쓴다. 너무 오래된 값은 쓰지 않는다.
    latest = [series.reindex(days, method="ffill", tolerance=pd.Timedelta(days=5)).to_numpy() for series in (dollars, rates)]
    fair = latest[0] / TROY_OUNCE_GRAMS * latest[1]
    return ((krx / fair - 1) * 100).dropna()


def _gold_premium(load: Load) -> pd.Series:
    return gold_premium(load("gold_krx"), load("gold"), load("usd_krw"))


INDICATORS: tuple[Indicator, ...] = (
    Indicator("kospi", "코스피", "주가지수", ""),
    Indicator("kosdaq", "코스닥", "주가지수", ""),
    Indicator("sp500", "S&P 500", "주가지수", ""),
    Indicator("nasdaq", "나스닥", "주가지수", ""),
    Indicator("vix", "VIX", "주가지수", "", "VIX"),
    Indicator("usd_krw", "달러", "환율", "원"),
    Indicator("jpy100_krw", "엔 (100엔)", "환율", "원", build=_yen_per_hundred),
    Indicator("cny_krw", "위안", "환율", "원", build=_yuan),
    Indicator("dollar_index", "달러인덱스", "환율", "", "달러인덱스"),
    Indicator("gold", "국제 금 (1온스)", "금과 원자재", "달러"),
    Indicator("gold_krx", "KRX 금현물 (1g)", "금과 원자재", "원"),
    Indicator("gold_premium", "금 괴리율", "금과 원자재", "%", "금 괴리율", is_rate=True, build=_gold_premium),
    Indicator("wti", "WTI 유가 (1배럴)", "금과 원자재", "달러"),
    Indicator("kr_cpi", "한국 물가 상승률", "물가", "%", "물가 상승률", is_rate=True, frequency="monthly"),
    Indicator("us_cpi", "미국 물가 상승률", "물가", "%", "물가 상승률", is_rate=True, frequency="monthly"),
    Indicator("kr_base", "한국 기준금리", "한국 금리", "%", "기준금리", is_rate=True, frequency="step"),
    Indicator("kr_3y", "국채 3년", "한국 금리", "%", "국채 금리", is_rate=True),
    Indicator("kr_10y", "국채 10년", "한국 금리", "%", "국채 금리", is_rate=True),
    Indicator("us_base", "미국 기준금리", "미국 금리", "%", "기준금리", is_rate=True, frequency="step"),
    Indicator("us_2y", "국채 2년", "미국 금리", "%", "국채 금리", is_rate=True),
    Indicator("us_10y", "국채 10년", "미국 금리", "%", "국채 금리", is_rate=True),
    Indicator("us_spread", "장단기 금리차", "미국 금리", "%p", "장단기 금리차", is_rate=True, build=_yield_spread),
)


def fill_steps(points: pd.Series, until: date) -> pd.Series:
    """바뀐 날만 있는 값을 until 까지 날마다 이어 쓴다."""
    days = pd.date_range(points.index[0], until.isoformat(), freq="D").strftime("%Y-%m-%d")
    return points.reindex(days).ffill()


def summarize(indicator: Indicator, values: pd.Series) -> dict[str, Any]:
    latest = float(values.iloc[-1])
    today = pd.Timestamp(values.index[-1])

    def change(before: pd.Series) -> float | None:
        if before.empty:
            return None
        old = float(before.iloc[-1])
        if indicator.is_rate:
            return latest - old
        return latest / old - 1 if old > 0 else None

    def since(offset: pd.DateOffset) -> float | None:
        return change(values.loc[: (today - offset).strftime("%Y-%m-%d")])

    recent = values.loc[(today - pd.Timedelta(days=SPARK_DAYS)).strftime("%Y-%m-%d") :]
    step = max(1, len(recent) // SPARK_POINTS)
    return {
        "value": latest,
        "date": _changed_on(values) if indicator.frequency == "step" else values.index[-1],
        "day": change(values.iloc[:-1]) if indicator.frequency == "daily" else None,
        "month": since(pd.DateOffset(months=1)),
        "year": since(pd.DateOffset(years=1)),
        # 마지막 값이 빠지지 않도록 끝에서부터 고른다.
        "spark": [round(float(value), 4) for value in recent.iloc[::-1].iloc[::step].iloc[::-1]],
    }


def _changed_on(values: pd.Series) -> str:
    """지금의 값이 시작된 날."""
    changed = values.ne(values.shift())
    return values.index[changed.to_numpy().nonzero()[0][-1]]
