"""시장마다 다른 것: 장 마감 시각, 비교 지수, 통화, 종목 코드 규칙."""

import re
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from engine.errors import UserError


@dataclass(frozen=True)
class Market:
    name: str
    currency: str
    timezone: str
    # 이 시각이 지나야 그날의 종가를 확정된 값으로 본다. 정규장 마감에 여유를 더했다.
    settled_at: time
    benchmark: str
    benchmark_name: str
    is_korean: bool


KOSPI = Market("코스피", "KRW", "Asia/Seoul", time(16, 0), "^KS11", "코스피", True)
KOSDAQ = Market("코스닥", "KRW", "Asia/Seoul", time(16, 0), "^KQ11", "코스닥", True)
US = Market("미국", "USD", "America/New_York", time(16, 30), "^GSPC", "S&P 500", False)

_SATURDAY = 5

_KOREAN_SYMBOL = re.compile(r"^\d[0-9A-Z]{5}\.(KS|KQ)$")
_US_SYMBOL = re.compile(r"^[A-Z][A-Z0-9]{0,5}(-[A-Z]{1,2})?$")

# 네이버 검색 결과의 시장 구분. 여기에 없는 시장(코넥스, 일본 등)은 다루지 않는다.
_KOREAN_SUFFIXES = {"KOSPI": ".KS", "KOSDAQ": ".KQ"}


def market_of(symbol: str) -> Market:
    """야후 형식의 종목 코드(005930.KS, AAPL, BRK-B)가 속한 시장."""
    if _KOREAN_SYMBOL.match(symbol):
        return KOSPI if symbol.endswith(".KS") else KOSDAQ
    if _US_SYMBOL.match(symbol):
        return US
    raise UserError("한국과 미국의 종목 코드만 사용할 수 있습니다.")


def korean_code(symbol: str) -> str | None:
    """005930.KS → 005930. 국내 종목이 아니면(지수도) None."""
    return symbol.split(".")[0] if _KOREAN_SYMBOL.match(symbol) else None


def yahoo_symbol(code: str, market_type: str, nation: str) -> str | None:
    """네이버 검색 결과를 야후 형식으로 바꾼다. 다루지 않는 종목이면 None."""
    if nation == "KOR":
        suffix = _KOREAN_SUFFIXES.get(market_type)
        symbol = f"{code}{suffix}" if suffix else ""
    elif nation == "USA":
        symbol = code.replace(".", "-")
    else:
        return None
    return symbol if _KOREAN_SYMBOL.match(symbol) or _US_SYMBOL.match(symbol) else None


def last_settlement(market: Market, now: datetime) -> datetime:
    """평일 중에서 종가가 마지막으로 확정된 시각. 휴장일인지는 따지지 않는다."""
    local = now.astimezone(ZoneInfo(market.timezone))
    settled = local.replace(hour=market.settled_at.hour, minute=market.settled_at.minute, second=0, microsecond=0)
    while settled > local or settled.weekday() >= _SATURDAY:
        settled -= timedelta(days=1)
    return settled


def last_settled_day(market: Market, now: datetime | None = None) -> str:
    """종가가 확정된 가장 늦은 날짜(YYYY-MM-DD). 휴장일인지는 따지지 않는다."""
    local = (now or datetime.now(tz=ZoneInfo("UTC"))).astimezone(ZoneInfo(market.timezone))
    settled = local.date() if local.time() >= market.settled_at else local.date() - timedelta(days=1)
    return settled.isoformat()
