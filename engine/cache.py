"""받아 온 데이터를 PC 에 저장해 두고 다시 쓴다."""

import json
import logging
import sqlite3
import threading
import time
from collections import defaultdict
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from engine.errors import UserError

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Cached:
    value: Any
    fetched_at: float
    # 새로 받지 못해 유효 기간이 지난 값을 쓰고 있다.
    is_stale: bool


class Cache:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._path = path
        self._guard = threading.Lock()
        # 같은 데이터를 동시에 여러 번 받지 않도록 열쇠마다 잠근다.
        self._locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
        with closing(self._connect()) as connection, connection:
            connection.execute(
                "create table if not exists cache (key text primary key, fetched_at real not null, value text not null)"
            )

    def get(self, key: str, ttl: float, fetch: Callable[[], Any]) -> Cached:
        with self._guard:
            lock = self._locks[key]
        with lock:
            saved = self._load(key)
            if saved and time.time() - saved.fetched_at < ttl:
                return saved
            try:
                value = fetch()
            except UserError:
                raise
            except Exception as failure:
                log.warning("%s 를 받지 못했습니다: %r", key, failure)
                if saved is None:
                    raise UserError("데이터를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 502) from failure
                return Cached(saved.value, saved.fetched_at, is_stale=True)
            fetched_at = time.time()
            self._save(key, fetched_at, value)
            return Cached(value, fetched_at, is_stale=False)

    def read(self, key: str) -> Any | None:
        """언제 저장했는지와 관계없이 저장된 값."""
        saved = self._load(key)
        return saved.value if saved else None

    def write(self, key: str, value: Any) -> None:
        self._save(key, time.time(), value)

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self._path)

    def _load(self, key: str) -> Cached | None:
        with closing(self._connect()) as connection:
            row = connection.execute("select value, fetched_at from cache where key = ?", (key,)).fetchone()
        return Cached(json.loads(row[0]), row[1], is_stale=False) if row else None

    def _save(self, key: str, fetched_at: float, value: Any) -> None:
        text = json.dumps(value, ensure_ascii=False, allow_nan=False)
        with closing(self._connect()) as connection, connection:
            connection.execute("insert or replace into cache values (?, ?, ?)", (key, fetched_at, text))
