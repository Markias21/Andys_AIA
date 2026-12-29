"""한 종목에 얼마까지 넣을지 정한다.

손절 기준에 닿은 다음 날 시가에 팔기 때문에 실제 손실은 손절 기준보다 클 수 있다. 그래서 이 종목을
과거의 여러 날에 샀을 때 나빴던 경우의 손실을 구하고, 그만큼 잃어도 한도를 넘지 않는 비중을 계산한다.
"""

import math
from dataclasses import replace
from typing import Any

import numpy as np
import pandas as pd

from engine.backtest import DEFAULT_RULES, ExitRules, simulate
from engine.costs import Costs

# 한 종목에서 실패했을 때 잃어도 되는 금액. 액티브 자산에 대한 비율이다.
RISK_LIMIT = 0.05
BAD_CASES = 0.05
ENTRY_STEP_DAYS = 5
# 나쁜 5% 가 다섯 번은 되어야 한다.
MIN_ENTRIES = 100


def position(bars: pd.DataFrame, costs: Costs, rules: ExitRules) -> dict[str, Any] | None:
    """액티브 자산에서 이 종목이 차지해도 되는 최대 비중. 과거가 짧으면 None."""
    rules = replace(rules, max_days=rules.max_days or DEFAULT_RULES.max_days)
    # 첫날 종가로 정해 다음 날 사고, 기간이 끝난 다음 날 판다.
    window = rules.max_days + 2
    starts = range(0, len(bars) - window + 1, ENTRY_STEP_DAYS)
    if len(starts) < MIN_ENTRIES:
        return None
    always = np.ones(len(bars), dtype=bool)
    profits = np.sort(
        [simulate(bars, always, ~always, start, start + window, costs, rules).trades[0].profit for start in starts]
    )
    bad_loss = -float(profits[: math.ceil(len(profits) * BAD_CASES)].mean())
    # 운 좋게 크게 내린 적이 없던 종목도 손절 기준만큼은 잃는다고 본다.
    loss = max(bad_loss, rules.stop_loss or 0.0)
    return {
        "risk_limit": RISK_LIMIT,
        "loss": loss,
        "entries": len(starts),
        "max_days": rules.max_days,
        # 화면이 금액을 정수로 계산할 수 있도록 정수로 내림한 퍼센트.
        "weight_percent": 100 if loss <= RISK_LIMIT else math.floor(RISK_LIMIT / loss * 100),
    }
