import unittest

import numpy as np

from definition import recover, strength, validate_clock


class DefinitionTests(unittest.TestCase):
    def test_preserve_anchors_and_quiet_frames(self):
        self.assertEqual(strength(3.0, 1.0), 0.0)
        self.assertEqual(strength(3.5, 0.0), 0.0)
        self.assertGreater(strength(3.5, 1.0), strength(3.05, 1.0))
        self.assertAlmostEqual(strength(3.2, 1.0), strength(3.8, 1.0))

    def test_invalid_timing_is_not_repaired(self):
        for clock in [[0, 1.5, 1.2], [1, 2], [0, 2.5], [0, float("nan")], []]:
            with self.assertRaises(ValueError):
                validate_clock(clock, 3, len(clock))

    def test_no_new_texture_on_flat_or_unsupported_regions(self):
        base = np.full((60, 80), 110, np.float32)
        mask = np.ones_like(base)
        candidate = np.where(np.indices(base.shape)[1] % 2, 100, -100)
        self.assertTrue(np.array_equal(base, recover(base, mask, mask, candidate, 1)))

    def test_bounded_and_local_correction(self):
        from scipy.ndimage import gaussian_filter

        base = np.zeros((60, 80), np.float32) + 55
        base[:, 40:] = 180
        base = gaussian_filter(base, 1.8)
        mask = np.zeros_like(base)
        mask[10:50, 20:60] = 1
        out = recover(base, mask, mask, base - 115, 1.0)
        self.assertLessEqual(abs(out - base).max(), 10.01)
        self.assertTrue(np.array_equal(out[:10], base[:10]))
        self.assertGreater(out[29, 42] - out[29, 37], base[29, 42] - base[29, 37])

    def test_temporal_guard_favors_the_soft_frame_and_never_exceeds_request(self):
        from definition import guard

        low = guard([0.2, 0.2, 0.13, 0.2, 0.2])
        high = guard([0.2, 0.2, 0.26, 0.2, 0.2])
        self.assertGreater(low[2], high[2])
        self.assertTrue(np.all((low > 0) & (low <= 1)))
        self.assertTrue(np.allclose(guard([0.2] * 10), guard([0.2] * 10)[0]))

    def test_disagreement_suppresses_reference_texture(self):
        from importlib.util import find_spec

        if not find_spec("cv2"):
            self.skipTest("OpenCV is optional for the other dialogue checks")
        import cv2

        from definition import aligned_band

        frame = np.full((96, 128), 60, np.uint8)
        frame[:, 64:] = 105
        grid = np.indices(frame.shape, np.float32)[::-1].transpose(1, 2, 0).copy()
        flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        same = aligned_band(frame, frame, flow, grid)
        changed = aligned_band(frame, frame + 100, flow, grid)
        self.assertGreater(abs(same).max(), 5)
        self.assertLess(abs(changed).max(), 0.01)
