"""기술적 지표. 모두 그날까지의 값만 사용하므로 미래의 정보가 섞이지 않는다."""

import pandas as pd

MACD_SHORT = 12
MACD_LONG = 26
MACD_SIGNAL = 9
RSI_WINDOW = 14


def sma(values: pd.Series, window: int) -> pd.Series:
    return values.rolling(window).mean()


def macd(close: pd.Series, short: int = MACD_SHORT, long: int = MACD_LONG, signal: int = MACD_SIGNAL):
    """(MACD, 시그널). 충분한 기간이 쌓이기 전은 비워 둔다."""
    line = _ema(close, short) - _ema(close, long)
    return line, _ema(line, signal)


def rsi(close: pd.Series, window: int = RSI_WINDOW) -> pd.Series:
    """와일더 방식의 RSI. 가격 변화가 전혀 없으면 비워 둔다."""
    change = close.diff()
    gain = _wilder(change.clip(lower=0), window)
    loss = _wilder(-change.clip(upper=0), window)
    return 100 * gain / (gain + loss)


def bollinger(close: pd.Series, window: int, width: float):
    """(하단, 중심, 상단)"""
    middle = sma(close, window)
    spread = close.rolling(window).std(ddof=0) * width
    return middle - spread, middle, middle + spread


def crossed_above(left: pd.Series, right: pd.Series | float) -> pd.Series:
    """어제는 아래(또는 같음)였고 오늘은 위인 날."""
    above = left > right
    below = left <= right
    return above & below.shift(1, fill_value=False)


def crossed_below(left: pd.Series, right: pd.Series | float) -> pd.Series:
    below = left < right
    above = left >= right
    return below & above.shift(1, fill_value=False)


def _ema(values: pd.Series, span: int) -> pd.Series:
    return values.ewm(span=span, adjust=False, min_periods=span).mean()


def _wilder(values: pd.Series, window: int) -> pd.Series:
    return values.ewm(alpha=1 / window, adjust=False, min_periods=window).mean()
