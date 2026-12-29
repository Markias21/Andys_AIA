"""과거 일봉으로 전략을 실행해 본다.

- 신호는 그날의 종가로 판단하고, 체결은 다음 거래일의 시가로 계산한다.
- 손절과 익절도 종가로 판단해 다음 거래일의 시가에 판다. 일봉만으로는 장중에 어떤 가격을
  먼저 거쳤는지 알 수 없기 때문이다. 그래서 실제 손실은 손절 기준보다 클 수 있다.
- 한 번에 전액을 사고 전액을 판다. 빌려서 사거나 공매도하지 않는다.
"""

from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd

from engine.costs import Costs
from engine.settings import TRADING_DAYS_PER_YEAR


@dataclass(frozen=True)
class ExitRules:
    """전략의 매도 신호와 별개로 파는 조건. None 이면 쓰지 않는다."""

    stop_loss: float | None = None
    take_profit: float | None = None
    max_days: int | None = None


# 화면의 기본값(public/storage.js)과 같다. 정한 이유는 Decisions.md 에 있다.
DEFAULT_RULES = ExitRules(stop_loss=0.15, max_days=63)


@dataclass
class Trade:
    entry_date: str
    entry_price: float
    exit_date: str | None = None
    exit_price: float | None = None
    # 비용을 뺀 수익률. 아직 팔지 않았으면 마지막 종가로 계산한 평가 수익률이다.
    profit: float = 0.0
    days: int = 0
    reason: str = "holding"


@dataclass(frozen=True)
class Result:
    dates: list[str]
    equity: np.ndarray  # 시작 금액을 1 로 둔 자산
    trades: list[Trade]
    exposure: float  # 주식을 들고 있던 날의 비율


def simulate(
    bars: pd.DataFrame,
    entries: np.ndarray,
    exits: np.ndarray,
    start: int,
    stop: int,
    costs: Costs,
    rules: ExitRules = ExitRules(),
) -> Result:
    """bars 의 [start, stop) 구간을 현금만 가진 상태에서 시작해 실행한다."""
    opens = bars["open"].to_numpy()
    closes = bars["close"].to_numpy()
    dates = bars.index

    cash, shares, entered, invested = 1.0, 0.0, 0, 0.0
    order: str | None = None  # 어제 종가로 정해 오늘 시가에 낼 주문
    trades: list[Trade] = []
    equity = np.empty(stop - start)
    held_days = 0

    for i in range(start, stop):
        if order == "buy":
            price = opens[i] * (1 + costs.slippage)
            invested, shares, cash, entered = cash, cash / (price * (1 + costs.commission)), 0.0, i
            trades.append(Trade(dates[i], price))
        elif order is not None:
            price = opens[i] * (1 - costs.slippage)
            cash, shares = shares * price * (1 - costs.commission - costs.sell_tax), 0.0
            trade = trades[-1]
            trade.exit_date, trade.exit_price, trade.reason = dates[i], price, order
            trade.profit, trade.days = cash / invested - 1, i - entered

        equity[i - start] = cash + shares * closes[i]
        if shares:
            held_days += 1
            order = _exit_reason(closes[i] / trades[-1].entry_price - 1, i - entered + 1, exits[i], rules)
        else:
            order = "buy" if entries[i] and not exits[i] else None

    if shares:
        trades[-1].profit, trades[-1].days = equity[-1] / invested - 1, stop - 1 - entered
    return Result(list(dates[start:stop]), equity, trades, held_days / (stop - start))


def _exit_reason(change: float, days: int, exit_signal: bool, rules: ExitRules) -> str | None:
    if rules.stop_loss is not None and change <= -rules.stop_loss:
        return "stop_loss"
    if rules.take_profit is not None and change >= rules.take_profit:
        return "take_profit"
    if exit_signal:
        return "signal"
    if rules.max_days is not None and days >= rules.max_days:
        return "max_days"
    return None


def hold(bars: pd.DataFrame, start: int, stop: int, costs: Costs) -> Result:
    """같은 날 사서 끝까지 들고 있었을 때. 전략과 비교할 기준이다."""
    always = np.ones(len(bars), dtype=bool)
    return simulate(bars, always, ~always, start, stop, costs)


def measure(result: Result) -> dict[str, float | int | None]:
    path = np.concatenate([[1.0], result.equity])
    returns = path[1:] / path[:-1] - 1
    volatility = float(returns.std(ddof=1)) if len(returns) > 1 else 0.0
    years = (date.fromisoformat(result.dates[-1]) - date.fromisoformat(result.dates[0])).days / 365.25
    closed = [trade for trade in result.trades if trade.exit_date]
    return {
        "total_return": float(path[-1] - 1),
        "annual_return": float(path[-1] ** (1 / years) - 1) if years > 0 else None,
        "max_drawdown": float((path / np.maximum.accumulate(path) - 1).min()),
        "volatility": volatility * TRADING_DAYS_PER_YEAR**0.5,
        "sharpe": float(returns.mean()) / volatility * TRADING_DAYS_PER_YEAR**0.5 if volatility > 0 else None,
        "trades": len(closed),
        "win_rate": sum(trade.profit > 0 for trade in closed) / len(closed) if closed else None,
        "average_days": sum(trade.days for trade in closed) / len(closed) if closed else None,
        "exposure": result.exposure,
    }
