"""여러 모듈이 함께 쓰는 설정값."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
CACHE_PATH = ROOT / "data" / "cache.sqlite"

# 이 PC 에서만 접속할 수 있다. 0.0.0.0 으로 바꾸면 같은 네트워크의 다른 기기에도 열린다.
HOST = "127.0.0.1"
PORT = 3200

HISTORY_YEARS = 10
TRADING_DAYS_PER_YEAR = 252
# 스윙 매매의 최대 보유 기간인 6개월. 화면의 기본값(public/storage.js)과 같다.
DEFAULT_MAX_HOLDING_DAYS = 126

MINUTE = 60
HOUR = 60 * MINUTE
BARS_TTL = 30 * MINUTE
SEARCH_TTL = 24 * HOUR
PROFILE_TTL = 6 * HOUR
FINANCIALS_TTL = 24 * HOUR
STOCKS_TTL = 6 * HOUR
NEWS_TTL = 30 * MINUTE
PARTIAL_TTL = 10 * MINUTE  # 최근 의견이 빠졌을 수 있는 목표주가. 곧 다시 받아 본다
INDUSTRIES_TTL = 7 * 24 * HOUR  # 업종은 거의 바뀌지 않고, 받을 때 90번쯤 요청한다
