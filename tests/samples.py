"""시험용 가짜 일봉."""

import numpy as np
import pandas as pd


def bars_from(opens, closes) -> pd.DataFrame:
    dates = pd.bdate_range("2020-01-01", periods=len(opens)).strftime("%Y-%m-%d")
    frame = pd.DataFrame({"open": opens, "close": closes}, index=dates, dtype=float)
    frame["high"], frame["low"] = frame.max(axis=1), frame.min(axis=1)
    return frame


def random_bars(count: int, seed: int = 7) -> pd.DataFrame:
    random = np.random.default_rng(seed)
    closes = 100 * np.exp(np.cumsum(random.normal(0.0003, 0.02, count)))
    opens = closes * np.exp(random.normal(0, 0.005, count))
    return bars_from(opens, closes)
