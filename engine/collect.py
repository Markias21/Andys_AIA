"""시장 지표와 즐겨찾기한 종목의 결과를 미리 계산해 Supabase 에 올린다.

GitHub Actions 가 15분마다 실행한다(.github/workflows/collect.yml). 마지막으로 모은 뒤에 장이 마감된 것과
새로 즐겨찾기한 종목만 계산한다. 실패한 것은 저장하지 않으므로 다음 실행에서 다시 시도한다.
"""

import logging
import os
import sys
import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import requests

from engine import macro, screener
from engine.backtest import ExitRules
from engine.cache import Cache
from engine.errors import UserError
from engine.markets import KOSPI, US, Market, last_settlement, market_of
from engine.service import Service
from engine.settings import CACHE_PATH, DEFAULT_MAX_HOLDING_DAYS

log = logging.getLogger(__name__)

STOCK_KINDS = ("quote", "chart", "profile", "financials", "backtest")
MARKET_KEY = "all"
GOLD_KEY = "gold"

_AUDIENCE = "andys-aia-collect"  # supabase/functions/aia-collect/github.js 와 같은 값
_TIMEOUT_SECONDS = 60
# Supabase 는 가끔 'JWT issued at future' 같은 일시적인 오류로 답한다. 다시 보내기 전에 기다릴 시간이다.
_RETRY_DELAYS_SECONDS = (5, 15, 45)

Row = dict[str, Any]


class _ServerError(RuntimeError):
    """잠시 뒤에 다시 보내면 성공할 수 있는 오류."""


class Store:
    """aia-collect 함수. 실행할 때마다 GitHub 가 발급하는 토큰으로 이 저장소의 작업임을 증명한다."""

    def __init__(self, url: str, token_url: str, token_secret: str):
        self._url = url
        self._token_url = token_url
        self._token_secret = token_secret

    def state(self) -> dict[str, Any]:
        return self._send("GET")

    def save(self, rows: list[Row]) -> None:
        self._send("POST", {"rows": rows})

    def remove_unused(self) -> None:
        self._send("DELETE")

    def _send(self, method: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        """서버의 오류와 끊긴 연결은 다시 시도한다. 세 요청 모두 여러 번 보내도 결과가 같다."""
        for delay in _RETRY_DELAYS_SECONDS:
            try:
                return self._send_once(method, body)
            except (_ServerError, requests.ConnectionError, requests.Timeout) as failure:
                log.warning("%s 요청 실패, %d초 뒤에 다시 시도: %s", method, delay, failure)
                time.sleep(delay)
        return self._send_once(method, body)

    def _send_once(self, method: str, body: dict[str, Any] | None) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self._token()}"}
        response = requests.request(method, self._url, json=body, headers=headers, timeout=_TIMEOUT_SECONDS)
        if not response.ok:
            error = _ServerError if response.status_code >= 500 else RuntimeError
            raise error(f"aia-collect 가 {response.status_code} 로 답했다: {response.text[:200]}")
        return response.json()

    def _token(self) -> str:
        """토큰은 몇 분이면 만료되므로 요청마다 새로 받는다."""
        response = requests.get(
            self._token_url,
            params={"audience": _AUDIENCE},
            headers={"Authorization": f"Bearer {self._token_secret}"},
            timeout=_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        return response.json()["value"]


def collect(service: Service, store: Store, now: datetime) -> list[str]:
    """실패한 항목의 이름을 돌려준다."""
    state = store.state()
    saved = {(row["kind"], row["key"]): datetime.fromisoformat(row["updated_at"]) for row in state["snapshots"]}
    failed = []

    def run(
        name: str,
        targets: list[tuple[str, str]],
        markets: tuple[Market, ...],
        rows: Callable[[], list[Row]],
        has_better: Callable[[], bool] = lambda: False,  # 장이 새로 마감하지 않았어도 다시 저장할 이유가 있는지
    ) -> None:
        try:
            if not _is_due([saved.get(target) for target in targets], markets, now) and not has_better():
                return
            store.save(rows())
            log.info("%s 저장", name)
        except Exception:
            # 하나가 실패해도 나머지는 모은다.
            log.exception("%s 실패", name)
            failed.append(name)

    def run_lists(loads: dict[str, Callable[[str], Any]], name: str, market: Market, **options: Any) -> None:
        keys = {f"{kind}-{name}": load for kind, load in loads.items()}  # public/api.js 와 같은 이름
        rows = lambda: [_row("market", key, load(name)) for key, load in keys.items()]
        run(", ".join(keys), [("market", key) for key in keys], (market,), rows, **options)

    run("시장 지표", [("market", MARKET_KEY), ("market", GOLD_KEY)], (KOSPI, US), lambda: market_rows(service))
    for name, listing in screener.LISTINGS.items():
        run_lists({"stocks": service.stocks}, name, listing.market)
    # 계산 방법을 고쳤으면 장이 새로 마감하지 않았어도 모두 다시 계산한다.
    is_changed = service.is_backtest_changed()
    for symbol in state["symbols"]:
        targets = [(kind, symbol) for kind in STOCK_KINDS]
        run(symbol, targets, (market_of(symbol),), lambda symbol=symbol: stock_rows(service, symbol), has_better=lambda: is_changed)
    if not set(failed) & set(state["symbols"]):
        service.remember_backtest()
    # 미국의 목표주가는 요청이 많아 야후가 막을 수 있다. 다른 것을 막지 않도록 마지막에 모은다.
    # 두 목록은 같은 의견을 쓰므로 함께 모은다.
    lists = {"targets": service.outlook, "opinions": service.stock_opinions}
    for name, listing in screener.LISTINGS.items():
        # 최근 의견이 빠진 채 저장했으면 다시 받아 보고, 다 받았을 때만 새로 저장한다.
        is_completed = lambda name=name: service.has_partial_opinions(name) and not service.stock_opinions(name)["is_partial"]
        run_lists(lists, name, listing.market, has_better=is_completed)
    store.remove_unused()
    return failed


def market_rows(service: Service) -> list[Row]:
    summaries = service.market()
    rows = [_row("market", MARKET_KEY, summaries), _row("market", GOLD_KEY, service.gold_report())]
    # 받지 못한 지표는 요약에 이유가 담겨 있다.
    available = {summary["key"] for summary in summaries if "error" not in summary}
    return rows + [
        _row("series", indicator.key, service.market_series(indicator.key))
        for indicator in macro.INDICATORS
        if indicator.key in available
    ]


def stock_rows(service: Service, symbol: str) -> list[Row]:
    chart = service.chart(symbol)
    quote = {"date": chart["dates"][-1], "currency": chart["currency"], "closes": chart["close"][-2:]}
    return [
        _row("quote", symbol, quote),
        _row("chart", symbol, chart),
        _row("profile", symbol, service.profile(symbol)),
        _row("financials", symbol, service.financials(symbol)),
        _row("backtest", symbol, _backtest(service, symbol)),
    ]


def _backtest(service: Service, symbol: str) -> dict[str, Any]:
    try:
        return service.backtest(symbol, ExitRules(max_days=DEFAULT_MAX_HOLDING_DAYS))
    except UserError as failure:
        # 상장한 지 얼마 되지 않은 종목처럼 다시 해도 같은 결과면 그 이유를 저장한다.
        if failure.status >= 500:
            raise
        return {"error": str(failure)}


def _row(kind: str, key: str, payload: Any) -> Row:
    return {"kind": kind, "key": key, "payload": payload}


def _is_due(saved: list[datetime | None], markets: tuple[Market, ...], now: datetime) -> bool:
    settled = max(last_settlement(market, now) for market in markets)
    return any(at is None or at < settled for at in saved)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    store = Store(
        os.environ["AIA_COLLECT_URL"],
        os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"],
        os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"],
    )
    failed = collect(Service(Cache(CACHE_PATH)), store, datetime.now(timezone.utc))
    if failed:
        sys.exit(f"모으지 못한 항목: {', '.join(failed)}")


if __name__ == "__main__":
    main()
