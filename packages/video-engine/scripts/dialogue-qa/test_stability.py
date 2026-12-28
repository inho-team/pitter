import unittest

import numpy as np
from scipy.ndimage import gaussian_filter

from stability import acuity, compare, focus_trace, pause_runs


class StabilityTests(unittest.TestCase):
    def test_blur_is_detected_even_if_the_blurred_image_has_more_contrast(self):
        step = np.zeros((90, 90))
        step[:, 45:] = 50
        self.assertGreater(acuity(step), acuity(gaussian_filter(step * 2, 3)))
        with self.assertRaises(ValueError):
            acuity(np.ones((90, 90)))

    def test_split_pauses_and_keep_peak(self):
        trace = [{"ms": i * 1000 / 30, "opening": i * 0.001} for i in range(10)]
        runs = pause_runs({"trace": trace, "quiet_ms": [0, 33, 67, 167, 200]})
        self.assertEqual(len(runs), 2)
        self.assertEqual(runs[1]["peak"], 0.006)
        trace[1]["opening"] = None
        with self.assertRaises(ValueError):
            pause_runs({"trace": trace, "quiet_ms": [0, 33, 67]})

    def test_incomplete_or_ambiguous_track_is_rejected(self):
        with self.assertRaises(ValueError):
            focus_trace([{"faces": 2, "time": 0}], [np.zeros((432, 768))], 30)
        with self.assertRaises(ValueError):
            focus_trace([], [], 30)

    def test_different_audio_is_not_a_matched_comparison(self):
        with self.assertRaises(ValueError):
            compare({"mix": "a"}, {"mix": "b"})
