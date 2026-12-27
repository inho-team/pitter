import unittest

import numpy as np

from identity import adjustments, coverage, validate


class IdentityTests(unittest.TestCase):
    def test_no_cross_actor_or_stale_reference(self):
        actors = {"a": "one", "b": "two"}
        plan = {"one": {"reference": ["a", 2], "shots": {"b": [[0, 3]]}}}
        with self.assertRaises(ValueError):
            validate(plan, actors, {"a": 4, "b": 4})
        actors["b"] = "one"
        validate(plan, actors, {"a": 4, "b": 4})
        with self.assertRaises(ValueError):
            validate(plan, actors, {"a": 2, "b": 4})

    def test_no_teeth_at_contact_and_ramp_at_boundaries(self):
        weights = coverage([[1, 6]], [0.04, 0.04, 0.04, 0.04, 0.001, 0.04, 0.04, 0.04])
        self.assertEqual(weights[0], 0)
        self.assertEqual(weights[4], 0)
        self.assertLess(weights[1], weights[3])
        self.assertGreater(weights[3], 0)

    def test_smooth_transitions_preserve_closures_and_silence(self):
        delta = adjustments([0, 4, 20, 8, 0, 7, 0], [1, 1, 1, 1, 1, 0, 1])
        self.assertGreater(delta[1], 0)
        self.assertLess(delta[2], 0)
        np.testing.assert_array_equal(delta[[0, 4, 5, 6]], 0)
        self.assertLessEqual(abs(delta).max(), 1.6)
