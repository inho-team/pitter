import unittest

import numpy as np

from rests import check_reference, close_lips, weights


class RestTests(unittest.TestCase):
    def test_ease_only_within_long_complete_quiet_frames(self):
        signal = np.ones(20 * 3000)
        signal[3000 : 10 * 3000] = 0
        signal[12 * 3000 : 14 * 3000] = 0
        v = weights(signal, 20, [])
        self.assertEqual(v[0], 0)
        self.assertGreater(v[1], 0)
        self.assertLess(v[1], v[3])
        self.assertEqual(v[4], 1)
        self.assertFalse(any(v[10:]))
        shifted = weights(signal, 20, [[0.25, 0.33], [0.5, 0.57], [0.85, 0.85]])
        self.assertEqual(shifted[1], 0)
        self.assertGreater(shifted[5], 0)

    def test_only_use_tracked_closed_mouth_from_same_take(self):
        row = {
            "faces": 1,
            "eyes": [50, 60, 110, 60],
            "mouth": [80, 120],
            "opening": 0.003,
            "handNearFace": False,
        }
        spec = {"video": "v", "audio": "a", "frame": 0}
        self.assertEqual(check_reference([row], spec, "v", "a"), 0)
        for override in [{"handNearFace": True}, {"opening": 0.03}, {"faces": 2}]:
            with self.assertRaises(ValueError):
                check_reference([{**row, **override}], spec, "v", "a")
        with self.assertRaises(ValueError):
            check_reference([row], spec, "x", "a")

    def test_composite_keeps_everything_outside_lips(self):
        row = {
            "faces": 1,
            "eyes": [50, 60, 110, 60],
            "mouth": [80, 120],
            "opening": 0.003,
            "handNearFace": False,
        }
        img = np.full((180, 160, 3), 120, np.uint8)
        donor = img.copy()
        donor[118:123, 63:97] = 20
        out = close_lips(img, row, donor, row, 1.0)
        self.assertEqual(out[120, 80, 0], 20)
        self.assertTrue(np.array_equal(img[:90], out[:90]))
        self.assertTrue(np.array_equal(img, close_lips(img, row, donor, row, 0.0)))
        self.assertEqual(img[120, 80, 0], 120)

    def test_refuse_pose_mismatch_and_quiet_padding(self):
        row = {
            "faces": 1,
            "eyes": [50, 60, 110, 60],
            "mouth": [80, 120],
            "opening": 0.003,
            "handNearFace": False,
        }
        img = np.full((180, 160, 3), 120, np.uint8)
        with self.assertRaises(ValueError):
            close_lips(img, row, img, {**row, "eyes": [50, 60, 110, 85]}, 1.0)
        signal = np.zeros(14400)
        amounts = weights(signal, 9, [])
        self.assertFalse(any(amounts[4:]))
        with self.assertRaises(ValueError):
            weights(signal, 9, [[0.12, 0.14], [0.19, 0.12]])
