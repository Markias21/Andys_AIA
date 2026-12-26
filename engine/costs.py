"""거래 비용. 요율은 이 파일에만 적는다.

2026년 기준. 백테스트는 앞으로의 거래를 판단하기 위한 것이므로 지난 기간에도 지금의 요율을 쓴다.

- 국내 수수료 0.015%: 키움증권 온라인 (https://www.kiwoom.com/h/domestic/stock/VStockMainView)
- 국내 매도 세금 0.20%: 위 페이지의 안내. 코스피는 증권거래세 0.05% + 농어촌특별세 0.15%,
  코스닥은 증권거래세 0.20%. ETF 는 주권이 아니어서 증권거래세가 없다.
- 미국 수수료 0.25%: 키움증권 온라인 기본 요율. 우대 요율을 받으면 실제 비용은 더 적다.
- 슬리피지 0.10%: 공식 수치가 아니라 가정이다. 거래가 적은 종목은 더 클 수 있다.

양도소득세와 환율 변동은 반영하지 않는다.
"""

from dataclasses import dataclass

from engine.markets import Market

KOREAN_COMMISSION = 0.00015
KOREAN_SELL_TAX = 0.0020
US_COMMISSION = 0.0025
SLIPPAGE = 0.0010


@dataclass(frozen=True)
class Costs:
    commission: float
    sell_tax: float
    slippage: float


def costs_for(market: Market, is_etf: bool) -> Costs:
    if market.is_korean:
        return Costs(KOREAN_COMMISSION, 0.0 if is_etf else KOREAN_SELL_TAX, SLIPPAGE)
    return Costs(US_COMMISSION, 0.0, SLIPPAGE)
