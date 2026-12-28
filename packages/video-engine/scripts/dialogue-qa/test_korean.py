import unittest

import numpy as np

from korean import align, shape, tokens


class KoreanTest(unittest.TestCase):
    def test_pronunciation_and_spacing(self):
        phones = tokens("집에, 와!")
        self.assertEqual("".join(phones), "집에|와")
        self.assertEqual(shape("ᆸ"), "close")
        self.assertEqual(shape("ᄋ"), None)
        self.assertEqual(shape("ᅩ"), "round")
        self.assertEqual(shape("ᅡ"), "open")
        self.assertEqual(shape("ᅵ"), "spread")
        for invalid in ("", "3시", "AI", "나!🙂"):
            with self.assertRaises(ValueError):
                tokens(invalid)

    def test_separate_repeated_tokens_and_keep_timestamps(self):
        scores = np.log(np.full((6, 3), 0.01))
        scores[np.arange(6), [2, 0, 2, 0, 1, 2]] = np.log(0.98)
        path = align(scores, [0, 0, 1], 2)
        self.assertEqual(path, [[1], [3], [4]])
        with self.assertRaises(ValueError):
            align(scores[:2], [0, 0], 2)

    def test_no_skip_over_nonblank(self):
        scores = np.log(np.array([[0.9, 0.05, 0.05], [0.05, 0.9, 0.05]]))
        self.assertEqual(align(scores, [0, 1], 2), [[0], [1]])

    def test_diphthongs_target_the_vowel_after_the_glide(self):
        self.assertEqual(shape(tokens("봐")[-1]), "open")
        self.assertEqual(shape(tokens("위")[-1]), "spread")
