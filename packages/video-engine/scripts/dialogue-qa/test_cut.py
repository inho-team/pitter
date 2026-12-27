import unittest

from cut import presented


class PresentationTest(unittest.TestCase):
    def test_measure_frame_on_screen_instead_of_closest_timestamp(self):
        frames = [{"ms": 13.3, "opening": 0.004, "width": 0.3}, {"ms": 46.7, "opening": 0.04, "width": 0.4}]
        plan = {"sync": {"audio": "abc"}, "events": [{"jamo": "ᆷ", "ms": 45, "shape": "close"}]}
        self.assertEqual(presented(frames, plan, "abc")[0]["frame"], frames[0])
        with self.assertRaises(ValueError):
            presented(frames, plan, "other")
        plan["events"][0]["ms"] = 5
        self.assertIsNone(presented(frames, plan, "abc")[0]["frame"])

    def test_cadence_separates_holds_from_motion_and_tracking_loss(self):
        from cut import cadence

        def row(x):
            return {"opening": x, "dbfs": -22}

        smooth = cadence([row(t / 1000) for t in range(8)])
        held = cadence([row(t / 1000) for t in [0, 0, 2, 2, 4, 4, 6, 6]])
        self.assertLess(smooth["acceleration_p95"], held["acceleration_p95"])
        self.assertEqual(held["near_holds"], 4)
        self.assertEqual(cadence([row(0.01), row(None), row(0.01)])["voiced_pairs"], 0)
