import unittest

import numpy as np

from restore import blend, face_mask, protect_lips, region


class RestorationTest(unittest.TestCase):
    def test_region_fails_closed_on_partial_tracks(self):
        eyes = [140, 85, 200, 85]
        row = {"eyes": eyes, "faces": 1}
        with self.assertRaises(ValueError):
            region([row, {"faces": 0}], 512, 288)
        x, y, w, h = region([row], 512, 288)
        self.assertTrue(x < 140 and x + w > 200 and y < 85 < y + h <= 288)
        mask = face_mask(row, (x, y, w, h), 512, 288)
        self.assertEqual(mask.max(), 1.0)
        self.assertEqual(mask[0, 0], 0.0)

    def test_mouth_keeps_less_generated_detail(self):
        row = {"eyes": [140, 85, 200, 85], "faces": 1, "mouth": [170, 140]}
        box = (0, 0, 512, 288)
        mask = protect_lips(np.ones((1080, 1920)), row, box, 512, 288)
        self.assertEqual(mask[525, 637], 0.26)
        self.assertEqual(mask[319, 525], 1)

    def test_detail_cannot_recolor_or_overwrite_base(self):
        base = np.full((50, 50, 3), [90, 120, 150], np.uint8)
        false_detail = np.zeros_like(base)
        false_detail[20:25] = 255
        mask = np.ones((50, 50))
        mask[:, 0] = 0
        out = blend(base, false_detail, mask)
        delta = out.astype(int) - base
        self.assertTrue(np.all(delta[:, 0] == 0))
        self.assertLessEqual(abs(delta).max(), 18)
        self.assertTrue((delta[:, :, 0] == delta[:, :, 2]).all())
        self.assertTrue((delta != 0).any())

    def test_reject_retimed_detail_comparison(self):
        from detail import stats

        row = {"time": 0, "faces": 1, "opening": 0.01, "width": 0.32}
        with self.assertRaises(ValueError):
            stats([row], [dict(row, time=0.0625)], [1], [2])
        result = stats([row], [dict(row, opening=0.012)], [1], [2])
        self.assertEqual(result["opening_delta_p95"], 0.002)
        self.assertEqual(result["high_frequency_ratio"], 2)

    def test_mouth_contrast_is_local_bounded_and_neutral(self):
        from restore import mouth_contrast

        base = np.full((40, 40, 3), 90, np.uint8)
        base[20:] = 160
        mask = np.zeros((40, 40))
        mask[:, 10:30] = 1
        d = mouth_contrast(base, mask)
        self.assertLessEqual(np.max(np.abs(d)), 9)
        self.assertGreater(d[20, 20], 0)
        self.assertTrue(np.all(d[:, :10] == 0))
