import unittest
import timing


class TimingTests(unittest.TestCase):
    def test_positive_lag_when_face_follows_sound(self):
        voice = [2, 0, 0, 2, 4, 3, 1, 0, 0, 0, 1, 4, 2, 1, 2, 0, 0, 3, 1, 2, 2, 0, 0, 0, 1, 2] * 2
        for lag in (-2, 0, 3):
            mouth = voice[-lag:] + voice[:-lag]
            report = timing.compare(voice, mouth)
            self.assertEqual(report["peak_offset_ms"], 62.5 * lag)
            self.assertAlmostEqual(report["peak_r"], 1)

    def test_no_score_for_static_or_untracked_face(self):
        voice = [0, 1] * 20
        for mouth in ([0] * 40, [None] * 40, [None, 1] * 20):
            self.assertIsNone(timing.compare(voice, mouth)["peak_offset_ms"])
        self.assertIsNone(timing.compare([0] * 40, voice)["peak_offset_ms"])

    def test_wrong_clock_or_missing_tail_fails(self):
        rows = [dict(time=i/16, faces=1, opening=0.1) for i in range(25)]
        with self.assertRaises(ValueError):
            timing.audit(rows, [0] * (3000 * 26))
        rows[2]["time"] = 0.5
        with self.assertRaises(ValueError):
            timing.audit(rows, [0] * (3000 * 25))

    def test_review_windows_respect_pauses_and_tracking_loss(self):
        rows = [dict(time=i/16, faces=1, opening=.001) for i in range(20)]
        rows[6]["faces"] = 2
        rows[16]["opening"] = .04
        samples = [5000] * 60000
        samples[30000:33000] = [0] * 3000
        self.assertEqual(timing.audit(rows, samples)["review"], [
            {"start_ms": 0, "end_ms": 375}, {"start_ms": 687.5, "end_ms": 1000}])
