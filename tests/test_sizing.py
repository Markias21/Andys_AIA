import unittest

import numpy as np
import pandas as pd

from engine.backtest import DEFAULT_RULES, ExitRules
from engine.costs import Costs
from engine.sizing import position

FREE = Costs(0.0, 0.0, 0.0)


def bars_of(closes, opens=None):
    closes = np.asarray(closes, dtype=float)
    opens = closes if opens is None else np.asarray(opens, dtype=float)
    dates = pd.date_range("2020-01-01", periods=len(closes)).strftime("%Y-%m-%d")
    return pd.DataFrame({"open": opens, "high": closes, "low": closes, "close": closes, "volume": 1.0}, index=dates)


class PositionTest(unittest.TestCase):
    def test_calm_stock_still_assumes_the_stop_loss(self):
        result = position(bars_of(np.full(700, 100.0)), FREE, DEFAULT_RULES)
        self.assertEqual((result["loss"], result["weight_percent"]), (0.15, 33))

    def test_gap_below_the_stop_loss_reduces_the_weight(self):
        # 하루에 30% 내렸다가 회복하기를 되풀이해, 15% 손절로도 30% 를 잃는다.
        closes = np.where(np.arange(1500) % 50 < 25, 100.0, 70.0)
        result = position(bars_of(closes), FREE, DEFAULT_RULES)
        self.assertAlmostEqual(result["loss"], 0.30)
        self.assertEqual(result["weight_percent"], 16)

    def test_without_rules_uses_the_default_period(self):
        result = position(bars_of(np.full(700, 100.0)), FREE, ExitRules())
        self.assertEqual((result["max_days"], result["weight_percent"]), (63, 100))

    def test_short_history_gives_no_answer(self):
        self.assertIsNone(position(bars_of(np.full(300, 100.0)), FREE, DEFAULT_RULES))


if __name__ == "__main__":
    unittest.main()
