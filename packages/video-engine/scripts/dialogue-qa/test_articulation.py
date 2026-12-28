import unittest

import numpy as np

from articulation import masks, refine, speech_gain, validate


def track():
    return {
        "faces": 1,
        "handNearFace": False,
        "opening": 0.04,
        "eyes": [40, 24, 100, 24],
        "outer": [[37, 80], [68, 68], [103, 80], [68, 96]],
        "inner": [[50, 80], [68, 74], [90, 80], [68, 87]],
        "mouth": [68, 80],
    }


class ArticulationTests(unittest.TestCase):
    def test_incompatible_reference(self):
        plans = {
            "a": {"video": "1", "audio": "2"},
            "b": {"video": "3", "audio": "4", "reference": "a", "frame": 1, "coverage": {"1": 0.7}},
        }
        scenes = [
            {"lines": [k], "composition_sha256": str(i), "dialogue_audio_sha256": str(i + 1)}
            for k, i in [("a", 1), ("b", 3)]
        ]
        episode = {"scenes": scenes, "lines": [{"id": k, "speaker": "one"} for k in plans]}
        validate(episode, plans)
        episode["lines"][1]["speaker"] = "two"
        with self.assertRaises(ValueError):
            validate(episode, plans)
        with self.assertRaises(ValueError):
            validate(episode, {"a": plans["b"]})

    def test_rest_and_outside_region_are_unchanged(self):
        rng = np.random.default_rng(3)
        src = rng.integers(25, 220, (140, 140, 3), dtype=np.uint8)
        net = np.flip(src, axis=0)
        self.assertTrue(np.array_equal(src, refine(src, net, track(), 1, (0, 0), 0, None, 0)))
        out = refine(src, net, track(), 1, (0, 0), 1, None, 0)
        self.assertTrue(np.array_equal(out[:45], src[:45]))
        self.assertLessEqual(np.abs(out.astype(float) - src).max(), 18)

    def test_occlusion_and_closed_mouth(self):
        with self.assertRaises(ValueError):
            masks({**track(), "handNearFace": True}, 1, (0, 0), (140, 140))
        _, inside = masks({**track(), "opening": 0.002}, 1, (0, 0), (140, 140))
        self.assertEqual(inside.max(), 0)

    def test_no_signal_leak_into_pause_or_padding(self):
        signal = np.zeros(12000)
        signal[3000:6000] = 0.08
        gain = speech_gain(signal, 6, [])
        self.assertGreater(gain[1], 0)
        self.assertFalse(any(gain[2:]))
        self.assertEqual(gain[0], 0)

    def test_tooth_texture_requires_open_and_reviewed_frame(self):
        img = np.full((140, 140, 3), 100, np.uint8)
        donor = img.copy()
        donor[:, 66:69] = 60
        ref = (donor, track(), 1, np.zeros(2))

        def run(opening, amount):
            return refine(img, img, {**track(), "opening": opening}, 1, (0, 0), 1, ref, amount)

        self.assertTrue(np.array_equal(run(0.002, 0.8), img))
        self.assertTrue(np.array_equal(run(0.04, 0), img))
        changed = run(0.04, 0.8)
        self.assertTrue(np.all(changed[80, 67] < 100))
        self.assertTrue(np.array_equal(changed[:64], img[:64]))
        self.assertLess(int(changed.max()) - int(img.max()), 32)
