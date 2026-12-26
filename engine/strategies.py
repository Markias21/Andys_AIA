"""매매 전략. 백테스트와 실제 신호가 같은 코드를 쓴다.

전략은 날마다 '매수 신호'와 '매도 신호'만 낸다. 체결, 비용, 손절과 익절은 backtest.py 가 맡는다.
새 전략은 신호 함수를 쓰고 STRATEGIES 에 더하면 된다.
"""

from collections.abc import Callable
from dataclasses import dataclass

import pandas as pd

from engine import indicators

Signals = tuple[pd.Series, pd.Series]
Params = dict[str, float]


@dataclass(frozen=True)
class Strategy:
    key: str
    name: str
    description: str
    signals: Callable[..., Signals]
    # 학습 기간에서 비교할 설정들. 첫 번째가 널리 쓰이는 기본 설정이다.
    # 후보가 많을수록 우연히 좋아 보이는 설정을 고르기 쉬우므로 적게 둔다.
    candidates: tuple[Params, ...]
    label: str

    def describe(self, params: Params) -> str:
        return self.label.format(**params)


def _moving_average_cross(bars: pd.DataFrame, short: int, long: int) -> Signals:
    fast = indicators.sma(bars["close"], short)
    slow = indicators.sma(bars["close"], long)
    return indicators.crossed_above(fast, slow), indicators.crossed_below(fast, slow)


def _macd_cross(bars: pd.DataFrame, short: int, long: int, signal: int) -> Signals:
    line, signal_line = indicators.macd(bars["close"], short, long, signal)
    return indicators.crossed_above(line, signal_line), indicators.crossed_below(line, signal_line)


def _rsi_rebound(bars: pd.DataFrame, low: float, high: float) -> Signals:
    value = indicators.rsi(bars["close"])
    return indicators.crossed_above(value, low), value >= high


def _bollinger_rebound(bars: pd.DataFrame, window: int, width: float) -> Signals:
    lower, middle, _ = indicators.bollinger(bars["close"], window, width)
    return indicators.crossed_above(bars["close"], lower), bars["close"] >= middle


def _breakout(bars: pd.DataFrame, high_days: int, low_days: int) -> Signals:
    # 오늘을 뺀 지난 며칠의 고점과 저점이 저항선과 지지선이다.
    resistance = bars["high"].rolling(high_days).max().shift(1)
    support = bars["low"].rolling(low_days).min().shift(1)
    return bars["close"] > resistance, bars["close"] < support


STRATEGIES: tuple[Strategy, ...] = (
    Strategy(
        "ma_cross",
        "이동평균 교차",
        "짧은 기간의 평균 가격이 긴 기간의 평균을 위로 넘으면 사고, 아래로 내려가면 팝니다. 추세를 따라갑니다.",
        _moving_average_cross,
        ({"short": 20, "long": 60}, {"short": 5, "long": 20}, {"short": 10, "long": 60}, {"short": 20, "long": 120}),
        "{short}일선과 {long}일선",
    ),
    Strategy(
        "macd",
        "MACD 교차",
        "MACD가 시그널을 위로 넘으면 사고, 아래로 내려가면 팝니다. 추세가 바뀌는 시점을 찾습니다.",
        _macd_cross,
        (
            {"short": 12, "long": 26, "signal": 9},
            {"short": 8, "long": 17, "signal": 9},
            {"short": 19, "long": 39, "signal": 9},
        ),
        "{short}, {long}, {signal}",
    ),
    Strategy(
        "rsi",
        "RSI 반등",
        "RSI가 과매도 기준 아래로 내려갔다가 다시 올라오면 사고, 과매수 기준에 이르면 팝니다. 많이 떨어진 뒤의 반등을 노립니다.",
        _rsi_rebound,
        ({"low": 30, "high": 70}, {"low": 35, "high": 65}, {"low": 40, "high": 70}),
        "{low} 회복 시 매수, {high} 도달 시 매도",
    ),
    Strategy(
        "bollinger",
        "볼린저 밴드 반등",
        "가격이 밴드 하단 아래로 내려갔다가 다시 들어오면 사고, 중심선에 이르면 팝니다. 평균으로 돌아오는 움직임을 노립니다.",
        _bollinger_rebound,
        ({"window": 20, "width": 2.0}, {"window": 20, "width": 1.5}, {"window": 60, "width": 2.0}),
        "{window}일, 표준편차 {width}배",
    ),
    Strategy(
        "breakout",
        "저항선 돌파",
        "최근 고점(저항선)을 넘으면 사고, 최근 저점(지지선)을 깨면 팝니다. 새로운 상승 추세의 시작을 노립니다.",
        _breakout,
        ({"high_days": 20, "low_days": 10}, {"high_days": 55, "low_days": 20}, {"high_days": 60, "low_days": 30}),
        "{high_days}일 고점 돌파, {low_days}일 저점 이탈",
    ),
)
