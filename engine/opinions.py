"""증권사의 목표주가. 증권사마다 가장 최근 의견 하나만 쓰고, 나온 지 얼마나 되었는지에 따라 나누어 집계한다.

의견(Opinion)은 {firm, date, target, rating, title, url} 이다. title 과 url 은 리포트가 있을 때만 있다.
"""

from datetime import date, timedelta
from statistics import median
from typing import Any

Opinion = dict[str, Any]

WINDOWS_DAYS = (30, 90, 180)  # public/stocks.js 의 OPINION_WINDOWS 와 같다


def oldest(today: date) -> str:
    """이보다 앞서 나온 의견은 받지도 쓰지도 않는다."""
    return (today - timedelta(days=max(WINDOWS_DAYS))).isoformat()


def latest_by_firm(opinions: list[Opinion]) -> list[Opinion]:
    """최근 순서."""
    found: dict[str, Opinion] = {}
    for opinion in sorted(opinions, key=lambda item: item["date"], reverse=True):
        found.setdefault(opinion["firm"], opinion)
    return list(found.values())


def view(opinions: list[Opinion], price: float, today: date) -> dict[str, Any]:
    """windows 는 기간(일)별 집계다. 의견이 없는 기간은 뺀다.

    opinions 는 최근 순서이므로, 어떤 기간의 의견은 앞에서부터 그 기간의 count 개다.
    """
    recent = [opinion for opinion in latest_by_firm(opinions) if opinion["date"] >= oldest(today)]
    windows = {}
    for days in WINDOWS_DAYS:
        since = (today - timedelta(days=days)).isoformat()
        within = [opinion for opinion in recent if opinion["date"] >= since]
        if within:
            targets = [opinion["target"] for opinion in within]
            middle = median(targets)
            windows[str(days)] = {
                "count": len(targets),
                "target": middle,
                "low": min(targets),
                "high": max(targets),
                "upside": upside(middle, price),
                "oldest": within[-1]["date"],
                "latest": within[0]["date"],
            }
    return {"price": price, "windows": windows, "opinions": [{**item, "upside": upside(item["target"], price)} for item in recent]}


def upside(target: float, price: float) -> float:
    return round(target / price - 1, 4)
