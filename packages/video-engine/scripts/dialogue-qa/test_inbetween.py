import unittest

import numpy as np

from inbetween import sample_frame, timeline


class InbetweenTests(unittest.TestCase):
    def test_fractional_start_and_pin(self):
        events = [{"ms": 2637.5, "shape": "close", "jamo": "ᄇ"}]
        clock = timeline(72960, 138240, 49, [[2.62, 2.65]], events)
        self.assertEqual(len(clock), 86)
        self.assertEqual(clock[78], 42)
        self.assertTrue(np.all(np.diff(clock) > 0))
        self.assertGreater(sum(t != int(t) for t in clock), 60)

    def test_no_crossing_cuts_or_padding(self):
        for pos, n, count, expected in [(0, 72960, 25, 46), (211200, 134400, 45, 84)]:
            clock = timeline(pos, n, count, [], [])
            self.assertEqual(len(clock), expected)
            self.assertTrue(all(0 <= t < count for t in clock))
            self.assertEqual(clock[0], 0)
        with self.assertRaises(ValueError):
            timeline(0, 72960, 20, [], [])
        with self.assertRaises(ValueError):
            timeline(0, 72960, 25, [[0.5, 0.7]], [])

    def test_consecutive_closure_and_release(self):
        events = [
            {"ms": 1935, "jamo": "review", "shape": "close"},
            {"ms": 1992.5, "jamo": "ᅡ", "shape": "open"},
        ]
        clock = timeline(211200, 134400, 45, [[1.935, 1.958], [1.971, 2.01]], events)
        self.assertEqual(clock[58:60], [31, 32])

    def test_model_runs_only_between_distinct_neighbors(self):
        frames = [0, 1, 2]
        self.assertEqual(sample_frame(frames, 2, None), 2)
        self.assertEqual(sample_frame(frames, 1.25, lambda a, b, t: (a, b, t)), (1, 2, 0.25))

    def test_reject_retimed_restoration(self):
        from inbetween import check_clock

        points = [[0.25, 0.31]]
        for key in ("speech", "rest"):
            record = {key: {"sync_points": points}}
            check_clock(record, points)
            with self.assertRaises(ValueError):
                check_clock(record, [])

    def test_stale_targets_and_repeated_contacts(self):
        with self.assertRaises(ValueError):
            timeline(0, 48000, 17, [], [{"ms": 1100, "jamo": "review", "shape": "close"}])
        clock = timeline(
            0,
            48000,
            17,
            [],
            [{"ms": 101, "jamo": "review", "shape": "close"}, {"ms": 110, "jamo": "ᆷ", "shape": "close"}],
        )
        self.assertEqual(clock[3], 1)
        self.assertTrue(np.all(np.diff(clock) >= 0))
