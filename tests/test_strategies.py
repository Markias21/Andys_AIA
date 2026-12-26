import unittest

import numpy as np
import pandas as pd

from engine import indicators
from engine.strategies import STRATEGIES
from tests.samples import random_bars


class IndicatorTest(unittest.TestCase):
    def test_rsi_extremes(self):
        rising = pd.Series(np.arange(1.0, 40.0))
        self.assertEqual(indicators.rsi(rising).iloc[-1], 100)
        self.assertEqual(indicators.rsi(rising[::-1].reset_index(drop=True)).iloc[-1], 0)

    def test_rsi_known_value(self):
        value = indicators.rsi(pd.Series([10.0, 12.0, 11.0, 14.0]), window=2)
        # 창이 2 이면 새 값의 비중이 1/2 이다. 변화는 +2, -1, +3 이고 +2 에서 시작한다.
        gain = (2 / 2) / 2 + 3 / 2
        loss = (1 / 2) / 2
        self.assertAlmostEqual(value.iloc[-1], 100 * gain / (gain + loss))

    def test_cross_happens_once(self):
        left, right = pd.Series([1, 1, 3, 4, 1]), pd.Series([2, 2, 2, 2, 2])
        self.assertEqual(indicators.crossed_above(left, right).tolist(), [False, False, True, False, False])
        self.assertEqual(indicators.crossed_below(left, right).tolist(), [False, False, False, False, True])

    def test_no_cross_while_indicator_is_empty(self):
        left = pd.Series([np.nan, 3.0, 3.0])
        self.assertFalse(indicators.crossed_above(left, 2.0).any())


class LookaheadTest(unittest.TestCase):
    def test_signals_do_not_change_when_future_is_removed(self):
        bars = random_bars(400)
        for strategy in STRATEGIES:
            for params in strategy.candidates:
                full = strategy.signals(bars, **params)
                self.assertTrue(full[0].any(), strategy.key)
                for length in (200, 333):
                    cut = strategy.signals(bars.iloc[:length], **params)
                    for whole, part in zip(full, cut):
                        pd.testing.assert_series_equal(whole.iloc[:length], part, obj=strategy.key)


if __name__ == "__main__":
    unittest.main()
