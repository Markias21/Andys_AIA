"""이 PC 의 브라우저에 화면과 데이터를 보내는 서버."""

import json
import logging
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

from engine.backtest import ExitRules
from engine.errors import UserError
from engine.service import Service
from engine.settings import HOST, PUBLIC_DIR

log = logging.getLogger(__name__)

# 윈도우 레지스트리에 따라 .js 가 text/plain 으로 잡히면 모듈을 불러오지 못한다.
_CONTENT_TYPES = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json",
}
_SECURITY_HEADERS = {
    # 나머지 정책은 휴대폰 화면(GitHub Pages)과 함께 쓰도록 public/index.html 에 있다.
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}
_MAX_LOSS_PERCENT = 100
_MAX_PROFIT_PERCENT = 1000
_MAX_HOLDING_DAYS = 1000


def create_server(service: Service, port: int) -> ThreadingHTTPServer:
    class Handler(_Handler):
        pass

    Handler.service = service
    return ThreadingHTTPServer((HOST, port), Handler)


class _Handler(BaseHTTPRequestHandler):
    service: Service

    def do_GET(self) -> None:
        # 다른 웹사이트가 자기 도메인을 이 PC 로 돌려 데이터를 읽는 것(DNS 리바인딩)을 막는다.
        port = self.server.server_address[1]
        if self.headers.get("Host") not in {f"{HOST}:{port}", f"localhost:{port}"}:
            self._send_json({"error": "허용되지 않은 주소입니다."}, 403)
            return
        url = urlsplit(self.path)
        path = unquote(url.path)
        if not path.startswith("/api/"):
            self._send_file(path)
            return
        try:
            query = {key: values[-1] for key, values in parse_qs(url.query).items()}
            self._send_json(self._answer(path.removeprefix("/api/"), query))
        except UserError as failure:
            self._send_json({"error": str(failure)}, failure.status)
        except Exception:
            log.exception("%s 처리 중 오류", path)
            self._send_json({"error": "문제가 생겼습니다. 실행 창의 기록을 확인해 주세요."}, 500)

    def _answer(self, name: str, query: dict[str, str]) -> Any:
        if name == "search":
            return self.service.search(query.get("q", ""))
        if name == "market":
            return self.service.market()
        if name == "market/series":
            return self.service.market_series(query.get("key", ""))
        if name == "market/gold":
            return self.service.gold_report()
        if name == "stocks":
            return self.service.stocks(query.get("market", ""))
        if name == "outlook":
            return self.service.outlook(query.get("market", ""))
        symbol = query.get("symbol", "")
        if name == "chart":
            return self.service.chart(symbol)
        if name == "profile":
            return self.service.profile(symbol)
        if name == "financials":
            return self.service.financials(symbol)
        if name == "analysts":
            return self.service.analysts(symbol)
        if name == "news":
            return self.service.news(symbol)
        if name == "backtest":
            return self.service.backtest(symbol, parse_rules(query))
        raise UserError("없는 주소입니다.", 404)

    def _send_file(self, path: str) -> None:
        target = (PUBLIC_DIR / (path.lstrip("/") or "index.html")).resolve()
        if not target.is_relative_to(PUBLIC_DIR) or not target.is_file():
            self._send(b"Not found", "text/plain", 404)
            return
        kind = _CONTENT_TYPES.get(target.suffix) or mimetypes.guess_type(target.name)[0]
        self._send(target.read_bytes(), kind or "application/octet-stream")

    def _send_json(self, value: Any, status: int = 200) -> None:
        body = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        self._send(body, "application/json", status)

    def _send(self, body: bytes, content_type: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in _SECURITY_HEADERS.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: Any) -> None:
        log.debug(format, *args)


def parse_rules(query: dict[str, str]) -> ExitRules:
    """빈 칸은 그 조건을 쓰지 않는다는 뜻이다."""
    stop_loss = _positive(query.get("stop_loss"), "손절 기준", _MAX_LOSS_PERCENT)
    take_profit = _positive(query.get("take_profit"), "익절 기준", _MAX_PROFIT_PERCENT)
    max_days = _positive(query.get("max_days"), "최대 보유 기간", _MAX_HOLDING_DAYS)
    return ExitRules(
        stop_loss / 100 if stop_loss else None,
        take_profit / 100 if take_profit else None,
        int(max_days) if max_days else None,
    )


def _positive(text: str | None, name: str, limit: int) -> float | None:
    if not text:
        return None
    try:
        value = float(text)
    except ValueError:
        value = 0.0
    if not 0 < value <= limit:
        raise UserError(f"{name}: 0보다 크고 {limit} 이하인 숫자를 입력해 주세요.")
    return value
