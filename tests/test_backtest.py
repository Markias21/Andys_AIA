import unittest

import numpy as np

from engine.backtest import ExitRules, hold, measure, simulate
from engine.costs import KOREAN_COMMISSION, KOREAN_SELL_TAX, Costs, costs_for
from engine.errors import UserError
from engine.markets import KOSPI, US
from engine.research import MIN_BARS, compare, fold_edges
from tests.samples import bars_from, random_bars

FREE = Costs(0, 0, 0)


def days(count, *marked):
    flags = np.zeros(count, dtype=bool)
    flags[list(marked)] = True
    return flags


class SimulateTest(unittest.TestCase):
    def test_fills_at_next_open(self):
        bars = bars_from([10, 20, 30, 40, 50], [11, 21, 31, 41, 51])
        result = simulate(bars, days(5, 0), days(5, 2), 0, 5, FREE)
        trade = result.trades[0]
        self.assertEqual((trade.entry_price, trade.exit_price, trade.days, trade.reason), (20, 40, 2, "signal"))
        self.assertAlmostEqual(trade.profit, 1.0)
        np.testing.assert_allclose(result.equity, [1, 21 / 20, 31 / 20, 2, 2])
        self.assertAlmostEqual(result.exposure, 2 / 5)

    def test_costs_are_charged_on_both_sides(self):
        bars = bars_from([100] * 4, [100] * 4)
        result = simulate(bars, days(4, 0), days(4, 1), 0, 4, Costs(0.01, 0.02, 0.03))
        self.assertAlmostEqual(result.equity[-1], 1 / (1.03 * 1.01) * 0.97 * (1 - 0.03))

    def test_stop_loss_uses_close_and_sells_next_open(self):
        bars = bars_from([100, 100, 100, 80, 80], [100, 100, 89, 80, 80])
        result = simulate(bars, days(5, 0), days(5), 0, 5, FREE, ExitRules(stop_loss=0.10))
        self.assertEqual((result.trades[0].reason, result.trades[0].exit_price), ("stop_loss", 80))

    def test_take_profit_and_max_days(self):
        bars = bars_from([100, 100, 120, 125, 125], [100, 105, 121, 125, 125])
        result = simulate(bars, days(5, 0), days(5), 0, 5, FREE, ExitRules(take_profit=0.20))
        self.assertEqual((result.trades[0].reason, result.trades[0].exit_price), ("take_profit", 125))
        result = simulate(bars, days(5, 0), days(5), 0, 5, FREE, ExitRules(max_days=2))
        self.assertEqual((result.trades[0].reason, result.trades[0].days), ("max_days", 2))

    def test_period_starts_with_cash_and_marks_open_trade(self):
        bars = bars_from([10, 10, 10, 10, 20], [10, 10, 10, 10, 25])
        result = simulate(bars, days(5, 0, 3), days(5), 2, 5, FREE)
        self.assertEqual(len(result.trades), 1)
        self.assertIsNone(result.trades[0].exit_date)
        self.assertAlmostEqual(result.trades[0].profit, 0.25)

    def test_no_trade_keeps_cash(self):
        bars = random_bars(50)
        metrics = measure(simulate(bars, days(50), days(50), 0, 50, FREE))
        self.assertEqual((metrics["total_return"], metrics["trades"], metrics["win_rate"]), (0, 0, None))
        self.assertIsNone(metrics["sharpe"])

    def test_max_drawdown(self):
        bars = bars_from([100] * 5, [100, 100, 200, 100, 150])
        self.assertAlmostEqual(measure(hold(bars, 0, 5, FREE))["max_drawdown"], -0.5)


class CompareTest(unittest.TestCase):
    def test_same_input_gives_same_result(self):
        bars, rules = random_bars(1500), ExitRules(max_days=126)
        costs = costs_for(KOSPI, is_etf=False)
        self.assertEqual(compare(bars, costs, rules), compare(bars, costs, rules))

    def test_results_do_not_change_when_the_future_does(self):
        bars = random_bars(1500)
        edges = fold_edges(1500)
        before = compare(bars, FREE, ExitRules())
        changed = bars.copy()
        changed.iloc[edges[2] :] = changed.iloc[edges[2] :].to_numpy()[::-1] * 3
        after = compare(changed, FREE, ExitRules())
        known = edges[2] - edges[0]
        for one, other in zip([before["follow"], *before["strategies"]], [after["follow"], *after["strategies"]], strict=True):
            self.assertEqual(one["equity"][:known], other["equity"][:known])
            self.assertEqual(one["folds"][:2], other["folds"][:2])
            # 세 번째 구간의 설정도 그 전까지의 값으로만 고른다.
            self.assertEqual(one["folds"][2]["setting"], other["folds"][2]["setting"])
        self.assertNotEqual(before["benchmark"]["equity"], after["benchmark"]["equity"])

    def test_folds_cover_the_period_and_multiply_to_the_total(self):
        result = compare(random_bars(1700), costs_for(US, is_etf=False), ExitRules(max_days=126))
        for study in (result["follow"], *result["strategies"]):
            folds = study["folds"]
            self.assertEqual((folds[0]["start"], folds[-1]["end"]), (study["dates"][0], study["dates"][-1]))
            self.assertAlmostEqual(np.prod([1 + fold["profit"] for fold in folds]) - 1, study["metrics"]["total_return"], 3)
            self.assertEqual(sum(fold["trades"] for fold in folds), len(study["trades"]))
            self.assertEqual(study["wins"], sum(fold["profit"] > fold["hold"] for fold in folds))

    def test_short_last_fold_is_merged(self):
        self.assertEqual(fold_edges(MIN_BARS), [624, 876])
        self.assertEqual(fold_edges(MIN_BARS + 125), [624, 1001])
        self.assertEqual(fold_edges(MIN_BARS + 126), [624, 876, 1002])

    def test_short_history_is_refused(self):
        with self.assertRaises(UserError):
            compare(random_bars(MIN_BARS - 1), FREE, ExitRules())


class CostsTest(unittest.TestCase):
    def test_tax_applies_only_to_korean_stocks(self):
        self.assertEqual(costs_for(KOSPI, is_etf=False).sell_tax, KOREAN_SELL_TAX)
        self.assertEqual(costs_for(KOSPI, is_etf=True).sell_tax, 0)
        self.assertEqual(costs_for(US, is_etf=False).sell_tax, 0)
        self.assertEqual(costs_for(KOSPI, is_etf=True).commission, KOREAN_COMMISSION)


if __name__ == "__main__":
    unittest.main()
