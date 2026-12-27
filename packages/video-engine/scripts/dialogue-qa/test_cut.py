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
