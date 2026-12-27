"""미국 종목의 목표주가 모으기.

종목마다 물어야 하는데, 야후는 요청이 많으면 막고 가끔 한 달 넘게 뒤처진 서버가 답한다.
그래서 목표주가의 집계가 바뀐 종목만 다시 받고, 받은 만큼 저장해 다음에 이어서 받는다.
"""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any

from engine import opinions
from engine.cache import Cache
from engine.sources import yahoo

log = logging.getLogger(__name__)

WORKERS = 6
_CHUNK = 100
# 의견이 자주 나오는 종목들. 셋 모두 최근 의견이 없으면 뒤처진 서버의 답으로 본다.
_CANARIES = ("NVDA", "AAPL", "MSFT")
_CANARY_DAYS = 21


def collect(cache: Cache, quotes: dict[str, dict[str, Any]], today: date) -> tuple[dict[str, list[opinions.Opinion]], bool]:
    """종목별 의견과, 최근 의견이 빠졌을 수 있는 종목이 있는지. 한 번도 받지 못한 종목이 남으면 오류를 낸다."""
    symbols = [symbol for symbol, quote in quotes.items() if quote["targets"]]
    saved = {symbol: value for symbol in symbols if (value := cache.read(_key(symbol))) is not None}
    missing = [symbol for symbol in symbols if symbol not in saved]
    changed = [symbol for symbol in saved if saved[symbol]["targets"] != quotes[symbol]["targets"]]
    since = opinions.oldest(today)
    failure = None
    try:
        for chunk, is_new in [*((part, True) for part in _chunks(missing)), *((part, False) for part in _chunks(changed))]:
            is_current = _is_current(today)
            if not is_current and not is_new:
                break  # 이미 받아 둔 값이 더 최근이다
            with ThreadPoolExecutor(WORKERS) as pool:
                found = list(pool.map(lambda symbol: yahoo.fetch_opinions(symbol, since), chunk))
            # 받는 사이에 뒤처진 서버로 바뀌었을 수 있다.
            is_current = is_current and _is_current(today)
            if not is_current and not is_new:
                break
            for symbol, rows in zip(chunk, found, strict=True):
                # targets 가 None 이면 다음에 다시 받는다.
                saved[symbol] = {"targets": quotes[symbol]["targets"] if is_current else None, "opinions": rows}
                cache.write(_key(symbol), saved[symbol])
    except Exception as error:
        log.warning("미국 목표주가를 끝까지 받지 못했습니다: %r", error)
        failure = error
    if failure and len(saved) < len(symbols):
        raise failure
    is_partial = any(value["targets"] != quotes[symbol]["targets"] for symbol, value in saved.items())
    return {symbol: value["opinions"] for symbol, value in saved.items() if value["opinions"]}, is_partial


def _is_current(today: date) -> bool:
    since = (today - timedelta(days=_CANARY_DAYS)).isoformat()
    return any(yahoo.fetch_opinions(symbol, since) for symbol in _CANARIES)


def _key(symbol: str) -> str:
    return f"us-opinions:{symbol}"


def _chunks(symbols: list[str]) -> list[list[str]]:
    return [symbols[start : start + _CHUNK] for start in range(0, len(symbols), _CHUNK)]
