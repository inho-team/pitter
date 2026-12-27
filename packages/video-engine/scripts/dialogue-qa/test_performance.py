import unittest
import numpy as np
from performance import patch, similarity, pauses, measure


class PerformanceTest(unittest.TestCase):
    def test_align_eyes_across_same_lighting_change_and_translation(self):
        img = np.random.default_rng(7).normal(size=(288, 512))
        eyes = [94, 100, 146, 102]
        ref = patch(img, eyes)
        shifted = patch(20 + np.roll(img, 11, axis=1)*2, [105, 100, 157, 102])
        self.assertAlmostEqual(similarity(ref, shifted), 1)
        self.assertLess(similarity(ref, patch(img[::-1], eyes)), .2)
        self.assertIsNone(patch(img, [0, 0, 10, 1]))
        self.assertIsNone(patch(img, None))

    def test_ignore_short_gaps_and_edges(self):
        levels = [-60]*6 + [-20]*4 + [-60]*3 + [-20]*4 + [-60]*8 + [-20]*4 + [-60]*6
        self.assertEqual(pauses(levels), list(range(18,24)))

    def test_missing_frames_do_not_pass(self):
        rows = [dict(faces=0, time=i/16) for i in range(30)]
        report = measure(rows, [None]*30, np.ones(20), [1]*90000)
        self.assertEqual(report["missing"], 30)
        self.assertIsNone(report["reference_p10"])
        self.assertIsNone(report["pause_opening"])
        self.assertIsNone(report["worst_ms"])


class CutTest(unittest.TestCase):
    def test_pause_measurement_and_shot_return(self):
        from cut import analyze
        rows = [dict(time=i/30, opening=.02, faces=1) for i in range(90)]
        signal = np.full(90*1600, .1)
        signal[40*1600:51*1600] = 0
        for row in rows[40:51]:
            row["opening"] = .001
        spans = [("n03",0,1),("n04",1,2),("n05",2,3)]
        crops = [np.array([1.,0.])]*30 + [np.array([0.,1.])]*30 + [np.array([1.,0.])]*30
        report = analyze(rows,crops,signal,spans)
        self.assertEqual(report["shots"]["n04"]["quiet_median"], .001)
        self.assertEqual(report["shots"]["n04"]["voiced_median"], .02)
        self.assertEqual(report["return_p10"], 1)
        crops[60:] = [None]*30
        self.assertIsNone(analyze(rows,crops,signal,spans)["return_p10"])
        rows[60]["time"] = 3
        with self.assertRaises(ValueError):
            analyze(rows,crops,signal,spans)
