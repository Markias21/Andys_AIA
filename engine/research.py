"""한 종목에 여러 전략을 시험해 비교한다.

걸어가며 검증(walk-forward): 그때까지의 과거로 설정을 고르고 다음 1년에 써 본 뒤, 1년 나아가 다시 고르기를 되풀이한다.
써 본 1년들을 이어 붙인 것이 검증 결과다. 어느 날의 매매도 그날보다 뒤의 값으로 고른 설정을 쓰지 않는다.
"""

from dataclasses import asdict, dataclass
from typing import Any

import numpy as np
import pandas as pd

from engine.backtest import ExitRules, Result, hold, measure, simulate
from engine.costs import Costs
from engine.errors import UserError
from engine.settings import TRADING_DAYS_PER_YEAR
from engine.strategies import STRATEGIES, Strategy

# 가장 긴 지표(120일선)가 만들어질 때까지 기다린다. 모든 전략을 같은 기간으로 비교하기 위해서다.
WARMUP_DAYS = 120
# 처음 설정을 고를 때 쓰는 과거. 그 뒤로는 지난 구간이 더해져 점점 길어진다.
FIRST_TRAIN_DAYS = 2 * TRADING_DAYS_PER_YEAR
FOLD_DAYS = TRADING_DAYS_PER_YEAR
# 마지막에 남은 날이 이보다 적으면 앞 구간에 붙인다.
MIN_FOLD_DAYS = FOLD_DAYS // 2
MIN_BARS = WARMUP_DAYS + FIRST_TRAIN_DAYS + FOLD_DAYS
# 학습 기간에 이보다 적게 거래한 설정은 고르지 않는다.
MIN_TRADES_TO_CHOOSE = 3
# 검증 기간의 거래가 이보다 적으면 결과를 믿기 어렵다고 표시한다.
MIN_TRADES_TO_TRUST = 10


@dataclass(frozen=True)
class _Candidate:
    """시험할 설정 하나와 전체 기간의 신호."""

    strategy: Strategy
    setting: str
    entries: np.ndarray
    exits: np.ndarray
    # 다시 고르는 날마다, 그 전날까지의 성과
    scores: list[float]


def compare(bars: pd.DataFrame, costs: Costs, rules: ExitRules) -> dict[str, Any]:
    if len(bars) < MIN_BARS:
        raise UserError(f"백테스트에는 일봉이 {MIN_BARS}개 이상 필요합니다. 이 종목은 {len(bars)}개입니다.")
    edges = fold_edges(len(bars))
    candidates = [
        _prepare(strategy, params, bars, edges, costs, rules) for strategy in STRATEGIES for params in strategy.candidates
    ]
    benchmark = hold(bars, edges[0], edges[-1], costs)

    def study(pool: list[_Candidate], describe) -> dict[str, Any]:
        # 마지막 선택은 모든 과거를 쓴 것으로, 앞으로 1년에 쓸 설정이다.
        *chosen, upcoming = [max(pool, key=lambda item: item.scores[order]) for order in range(len(edges))]
        result = simulate(bars, *_joined(chosen, edges), edges[0], edges[-1], costs, rules)
        folds = _folds(result, benchmark, edges, [describe(item) for item in chosen])
        return {
            "setting": describe(upcoming),
            "tried": len(pool),
            "wins": sum(fold["profit"] > fold["hold"] for fold in folds),
            "folds": folds,
            **_report(result),
        }

    return {
        "benchmark": _report(benchmark),
        # 전략까지 그때그때 골랐을 때. 검증 결과를 보고 가장 나은 전략을 고르는 것보다 실제에 가깝다.
        "follow": study(candidates, lambda item: f"{item.strategy.name} ({item.setting})"),
        "strategies": [
            {
                "key": strategy.key,
                "name": strategy.name,
                "description": strategy.description,
                **study([item for item in candidates if item.strategy is strategy], lambda item: item.setting),
            }
            for strategy in STRATEGIES
        ],
        "costs": asdict(costs),
        "rules": asdict(rules),
        "min_trades_to_trust": MIN_TRADES_TO_TRUST,
    }


def fold_edges(length: int) -> list[int]:
    """검증 구간들의 경계. 구간 i 는 [edges[i], edges[i + 1]) 이다."""
    first = WARMUP_DAYS + FIRST_TRAIN_DAYS
    return [*range(first, length - MIN_FOLD_DAYS + 1, FOLD_DAYS), length]


def _prepare(strategy: Strategy, params: dict, bars: pd.DataFrame, edges: list[int], costs: Costs, rules: ExitRules) -> _Candidate:
    entries, exits = (signal.to_numpy(dtype=bool) for signal in strategy.signals(bars, **params))
    scores = [_score(measure(simulate(bars, entries, exits, WARMUP_DAYS, edge, costs, rules))) for edge in edges]
    return _Candidate(strategy, strategy.describe(params), entries, exits, scores)


def _joined(chosen: list[_Candidate], edges: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """구간마다 고른 설정의 신호를 이어 붙인다. 구간이 바뀔 때 들고 있던 주식은 팔지 않고 새 설정의 매도 신호를 따른다."""
    entries, exits = np.zeros(edges[-1], dtype=bool), np.zeros(edges[-1], dtype=bool)
    for item, start, stop in zip(chosen, edges, edges[1:], strict=False):
        entries[start:stop], exits[start:stop] = item.entries[start:stop], item.exits[start:stop]
    return entries, exits


def _folds(result: Result, benchmark: Result, edges: list[int], settings: list[str]) -> list[dict[str, Any]]:
    def profit(equity: np.ndarray, start: int, stop: int) -> float:
        return round(float(equity[stop - 1] / (equity[start - 1] if start else 1) - 1), 5)

    folds = []
    for setting, first, last in zip(settings, edges, edges[1:], strict=False):
        start, stop = first - edges[0], last - edges[0]
        begin, end = result.dates[start], result.dates[stop - 1]
        folds.append(
            {
                "start": begin,
                "end": end,
                "setting": setting,
                "profit": profit(result.equity, start, stop),
                "hold": profit(benchmark.equity, start, stop),
                "trades": sum(begin <= trade.entry_date <= end for trade in result.trades),
            }
        )
    return folds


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
