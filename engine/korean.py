"""국내 종목은 네이버의 값을 기본으로 쓰고, 네이버에 없는 것만 야후로 채운다.

휴대폰에서 바로 조회하는 supabase/functions/aia-stock/korean.js 와 같은 계산이다. 함께 고친다.
"""

from typing import Any

# 한국거래소가 이날부터 오후 8시까지 거래한다. 네이버의 종가는 그 마지막 가격이어서 정규장 종가가 아니다.
EXTENDED_HOURS_FROM = "2026-09-14"

_INCOME_KEYS = ("revenue", "operating_income", "net_income")
_PERIOD_KEYS = (*_INCOME_KEYS, "liabilities", "equity")


def merge_bars(yahoo: list[list[Any]], naver: list[list[Any]]) -> list[list[Any]]:
    """yahoo: [날짜, 시가, 고가, 저가, 종가, 배당까지 조정한 종가, 거래량], naver: [날짜, 시가, 고가, 저가, 종가, 거래량].

    야후는 거래가 있던 날을 빠뜨리거나, 거래량 0 과 전날 가격으로 채우거나, 종가를 틀리게 주는 날이 있다.
    네이버의 과거 가격은 유상증자와 ETF 분배금까지 조정한 값이므로, 두 곳의 시가 비율로 야후의 기준에 맞춘다.
    """
    by_day = {row[0]: row for row in yahoo}
    traded = {row[0]: row for row in naver if row[1] > 0 and row[5] > 0}
    both = [day for day in sorted(by_day.keys() & traded.keys()) if by_day[day][6] > 0]
    if not both:
        return yahoo

    merged = []
    known = both[0]  # 두 곳에 모두 거래가 있는 가장 가까운 앞날. 처음에는 뒷날을 쓴다.
    for day in sorted(by_day.keys() | {day for day in traded if day >= yahoo[0][0]}):
        ours, theirs = by_day.get(day), traded.get(day)
        is_known = ours is not None and theirs is not None and ours[6] > 0
        if is_known:
            known = day
        if theirs is None or (is_known and day >= EXTENDED_HOURS_FROM):
            merged.append(ours)
        elif day < EXTENDED_HOURS_FROM:
            base, reference = by_day[known], traded[known]
            scale = base[1] / reference[1]
            prices = [price * scale for price in theirs[1:5]]
            dividend = (ours or base)[5] / (ours or base)[4]
            volume = ours[6] if is_known else round(theirs[5] * base[6] / reference[5])
            merged.append([day, *prices, prices[3] * dividend, volume])
        # 남은 것은 거래가 있었지만 정규장 종가를 알 수 없는 날이다. 추정하지 않고 뺀다.
    return merged


def merge_financials(yahoo: dict[str, Any], naver: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    """매출과 이익은 네이버, 더 오래된 기간과 부채, 자본은 야후. 원화로 보고하지 않는 회사는 야후만 쓴다."""
    if yahoo["currency"] not in (None, "KRW") or not any(naver.values()):
        return yahoo
    return {"currency": "KRW"} | {kind: _merge_periods(yahoo[kind], naver[kind]) for kind in ("annual", "quarterly")}


def _merge_periods(yahoo: list[dict[str, Any]], naver: list[dict[str, Any]]) -> list[dict[str, Any]]:
    periods = {row["period"]: row for row in yahoo}
    for row in naver:
        known = {key: row[key] for key in _INCOME_KEYS if row[key] is not None}
        if known:
            empty = {"period": row["period"], **dict.fromkeys(_PERIOD_KEYS)}
            periods[row["period"]] = periods.get(row["period"], empty) | known
    return [periods[period] for period in sorted(periods)]
