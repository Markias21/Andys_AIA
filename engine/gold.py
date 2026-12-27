"""금 괴리율: 국내 금(KRX 금현물)이 국제 금보다 얼마나 비싼지, 지금이 과거에 비해 어떤 수준인지."""

from typing import Any

import pandas as pd

TROY_OUNCE_GRAMS = 31.1034768

# 과거의 날들을 줄 세웠을 때의 위치로 수준을 나눈다. 높음과 낮음은 각각 바깥쪽 10%, '매우'는 2.5%다.
_QUANTILES = {"very_low": 0.025, "low": 0.1, "median": 0.5, "high": 0.9, "very_high": 0.975}
LEVELS = ("very_low", "low", "normal", "high", "very_high")

AVERAGE_DAYS = 5
HORIZONS = (20, 60)  # 약 1개월과 3개월(거래일)
MAX_EPISODES = 8


def compare(krx: pd.Series, gold: pd.Series, usd_krw: pd.Series) -> pd.DataFrame:
    """날짜별 국내 가격(1g)과 국제 가격을 원화 1g 으로 바꾼 값(fair), 괴리율(premium, %).

    KRX 는 뉴욕보다 먼저 마감한다. 같은 날짜의 국제 가격은 KRX 마감 뒤에 정해지므로 그 전 날짜의 값과 비교한다.
    """
    days = pd.to_datetime(krx.index)
    table = pd.DataFrame({"krx": krx.to_numpy()}, index=krx.index)
    for name, series in (("gold", gold), ("usd_krw", usd_krw)):
        known = pd.Series(series.to_numpy(), pd.to_datetime(series.index) + pd.Timedelta(days=1))
        # 연휴로 며칠 비어 있으면 가장 최근 값을 쓴다. 너무 오래된 값은 쓰지 않는다.
        table[name] = known.reindex(days, method="ffill", tolerance=pd.Timedelta(days=5)).to_numpy()
    table["fair"] = table["gold"] / TROY_OUNCE_GRAMS * table["usd_krw"]
    table["premium"] = (table["krx"] / table["fair"] - 1) * 100
    return table.dropna()


def thresholds(premium: pd.Series) -> dict[str, float]:
    return {name: float(premium.quantile(share)) for name, share in _QUANTILES.items()}


def level_of(value: float, limits: dict[str, float]) -> str:
    if value >= limits["very_high"]:
        return "very_high"
    if value >= limits["high"]:
        return "high"
    if value <= limits["very_low"]:
        return "very_low"
    if value <= limits["low"]:
        return "low"
    return "normal"


def level(premium: pd.Series) -> str:
    """마지막 날의 수준."""
    return level_of(float(premium.iloc[-1]), thresholds(premium))


def episodes(table: pd.DataFrame, limits: dict[str, float], is_high: bool) -> list[dict[str, Any]]:
    """괴리율이 '매우 높음(낮음)'에 이른 날부터 중앙값으로 돌아온 날까지를 한 번으로 본다. 정도가 큰 순서다.

    아직 돌아오지 않았으면 end 와 그 뒤의 값이 None 이다.
    """
    sign = 1 if is_high else -1
    values = (table["premium"] * sign).to_numpy()
    limit, normal = limits["very_high" if is_high else "very_low"] * sign, limits["median"] * sign
    found = []
    start = None
    for position, value in enumerate(values):
        if start is None and value >= limit:
            start = position
        elif start is not None and value <= normal:
            found.append(_episode(table, start, start + int(values[start:position].argmax()), position))
            start = None
    if start is not None:
        found.append(_episode(table, start, start + int(values[start:].argmax()), None))
    return sorted(found, key=lambda item: -abs(item["premium"]))[:MAX_EPISODES]


def _episode(table: pd.DataFrame, start: int, peak: int, end: int | None) -> dict[str, Any]:
    def since_peak(name: str) -> float | None:
        return None if end is None else round(float(table[name].iloc[end] / table[name].iloc[peak] - 1), 4)

    return {
        "start": table.index[start],
        "peak": table.index[peak],
        "premium": round(float(table["premium"].iloc[peak]), 2),
        "end": None if end is None else table.index[end],
        "days": None if end is None else end - peak,
        "krx": since_peak("krx"),
        "fair": since_peak("fair"),
    }


def outcomes(table: pd.DataFrame, limits: dict[str, float]) -> list[dict[str, Any]]:
    """수준별로, 그 뒤 일정 기간의 국내 금과 국제 금(원화)의 수익률 중앙값.

    이어진 날들은 거의 같은 기간을 보므로 days 가 많아도 독립된 사례는 runs 뿐이다.
    """
    levels = table["premium"].map(lambda value: level_of(value, limits)).to_numpy()
    rows = []
    for name in LEVELS:
        chosen = levels == name
        positions = chosen.nonzero()[0]
        runs = sum(1 for before, now in zip([None, *positions], positions) if before is None or now - before > min(HORIZONS))
        row: dict[str, Any] = {"level": name, "days": int(chosen.sum()), "runs": runs, "after": []}
        for horizon in HORIZONS:
            later = {column: (table[column].shift(-horizon) / table[column] - 1)[chosen].dropna() for column in ("krx", "fair")}
            medians = {column: round(float(values.median()), 4) if len(values) else None for column, values in later.items()}
            row["after"].append({"horizon": horizon, **medians})
        rows.append(row)
    return rows


def report(krx: pd.Series, gold: pd.Series, usd_krw: pd.Series) -> dict[str, Any]:
    table = compare(krx, gold, usd_krw)
    premium, last = table["premium"], table.iloc[-1]
    limits = thresholds(premium)
    return {
        "date": table.index[-1],
        **{name: round(float(last[name]), 4) for name in ("premium", "krx", "fair", "gold", "usd_krw")},
        "average": round(float(premium.tail(AVERAGE_DAYS).mean()), 4),
        "average_days": AVERAGE_DAYS,
        "level": level_of(float(last["premium"]), limits),
        # 과거 중 지금보다 괴리율이 낮았던 날의 비율
        "rank": round(float((premium < last["premium"]).mean()), 4),
        "thresholds": {name: round(value, 4) for name, value in limits.items()},
        "history": {
            "dates": list(table.index),
            **{name: [round(float(value), digits) for value in table[name]] for name, digits in (("premium", 3), ("krx", 0), ("fair", 0))},
        },
        "episodes": {"high": episodes(table, limits, True), "low": episodes(table, limits, False)},
        "outcomes": outcomes(table, limits),
    }
