"""공식 기관의 통계: 한국은행, 뉴욕 연방준비은행, OECD. 모두 키 없이 받을 수 있다."""

import csv
import io
import re
from datetime import date
from typing import Any

import requests

_BOK_URL = "https://www.bok.or.kr/portal/singl/baseRate/list.do?dataSeCd=01&menuNo=200643"
_NYFED_URL = "https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json"
_OECD_URL = (
    "https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/{country}.M.N.CPI.PA._T.N.GY"
)
_HEADERS = {"User-Agent": "Mozilla/5.0"}
_TIMEOUT_SECONDS = 20

_BOK_ROW = re.compile(r"<td[^>]*>\s*(\d{4})\s*</td>\s*<td>\s*(\d{2})월\s*(\d{2})일\s*</td>\s*<td>\s*([\d.]+)\s*</td>")

Points = list[list[Any]]  # [날짜, 값]. 날짜순


def fetch_korean_base_rate(start: date) -> Points:
    """기준금리를 바꾼 날과 바꾼 뒤의 금리. start 이전의 변경도 담겨 있다."""
    return parse_bok(_get(_BOK_URL).text)


def parse_bok(page: str) -> Points:
    changes = sorted([f"{year}-{month}-{day}", float(rate)] for year, month, day, rate in _BOK_ROW.findall(page))
    if not changes:
        raise ValueError("한국은행 기준금리 표를 찾지 못했다")
    return changes


def fetch_us_base_rate(start: date) -> Points:
    """연방기금금리 목표 범위의 상단."""
    params = {"startDate": start.isoformat(), "endDate": date.today().isoformat()}
    return parse_nyfed(_get(_NYFED_URL, params).json())


def parse_nyfed(payload: dict[str, Any]) -> Points:
    rates = payload["refRates"]
    return sorted([rate["effectiveDate"], rate["targetRateTo"]] for rate in rates if rate.get("targetRateTo") is not None)


def fetch_inflation(country: str, start: date) -> Points:
    """소비자물가의 전년 같은 달 대비 상승률. 날짜는 그 달의 1일로 적는다."""
    params = {"startPeriod": start.strftime("%Y-%m"), "format": "csvfile"}
    return parse_oecd(_get(_OECD_URL.format(country=country), params).text)


def parse_oecd(text: str) -> Points:
    rows = csv.DictReader(io.StringIO(text))
    return sorted([f"{row['TIME_PERIOD']}-01", float(row["OBS_VALUE"])] for row in rows if row["OBS_VALUE"])


def _get(url: str, params: dict[str, str] | None = None) -> requests.Response:
    response = requests.get(url, params=params, headers=_HEADERS, timeout=_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response
