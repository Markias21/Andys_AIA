"""한 종목에 여러 전략을 시험해 비교한다.

앞쪽 기간(학습)에서 전략마다 설정을 하나 고르고, 고를 때 보지 않은 뒤쪽 기간(검증)에서 성과를 잰다.
"""

from dataclasses import asdict
from typing import Any

import pandas as pd

from engine.backtest import ExitRules, Result, hold, measure, simulate
from engine.costs import Costs
from engine.errors import UserError
from engine.settings import TRADING_DAYS_PER_YEAR
from engine.strategies import STRATEGIES, Strategy

TRAIN_RATIO = 0.7
# 가장 긴 지표(120일선)가 만들어질 때까지 기다린다. 모든 전략을 같은 기간으로 비교하기 위해서다.
WARMUP_DAYS = 120
MIN_BARS = WARMUP_DAYS + 3 * TRADING_DAYS_PER_YEAR
# 학습 기간에 이보다 적게 거래한 설정은 고르지 않는다.
MIN_TRADES_TO_CHOOSE = 3
# 검증 기간의 거래가 이보다 적으면 결과를 믿기 어렵다고 표시한다.
MIN_TRADES_TO_TRUST = 10


def compare(bars: pd.DataFrame, costs: Costs, rules: ExitRules) -> dict[str, Any]:
    if len(bars) < MIN_BARS:
        raise UserError(f"백테스트에는 일봉이 {MIN_BARS}개 이상 필요합니다. 이 종목은 {len(bars)}개입니다.")
    split = WARMUP_DAYS + int((len(bars) - WARMUP_DAYS) * TRAIN_RATIO)
    periods = {"train": (WARMUP_DAYS, split), "test": (split, len(bars))}

    results = [_study(strategy, bars, periods, costs, rules) for strategy in STRATEGIES]
    return {
        "benchmark": {name: _report(hold(bars, *period, costs)) for name, period in periods.items()},
        "strategies": results,
        # 검증 성과로 고르면 검증의 의미가 없어지므로, 먼저 보여줄 전략도 학습 성과로 정한다.
        "best_in_train": max(results, key=lambda item: _score(item["train"]["metrics"]))["key"],
        "costs": asdict(costs),
        "rules": asdict(rules),
        "min_trades_to_trust": MIN_TRADES_TO_TRUST,
    }


def _study(strategy: Strategy, bars: pd.DataFrame, periods: dict, costs: Costs, rules: ExitRules) -> dict[str, Any]:
    best, best_score, best_signals = strategy.candidates[0], float("-inf"), None
    for params in strategy.candidates:
        signals = tuple(signal.to_numpy(dtype=bool) for signal in strategy.signals(bars, **params))
        score = _score(measure(simulate(bars, *signals, *periods["train"], costs, rules)))
        if best_signals is None or score > best_score:
            best, best_score, best_signals = params, score, signals
    return {
        "key": strategy.key,
        "name": strategy.name,
        "description": strategy.description,
        "setting": strategy.describe(best),
        "tried": len(strategy.candidates),
        **{name: _report(simulate(bars, *best_signals, *period, costs, rules)) for name, period in periods.items()},
    }


def _score(metrics: dict[str, Any]) -> float:
    if metrics["trades"] < MIN_TRADES_TO_CHOOSE or metrics["sharpe"] is None:
        return float("-inf")
    return metrics["sharpe"]


def _report(result: Result) -> dict[str, Any]:
    return {
        "metrics": measure(result),
        "dates": result.dates,
        "equity": [round(float(value), 5) for value in result.equity],
        "trades": [asdict(trade) for trade in result.trades],
    }
