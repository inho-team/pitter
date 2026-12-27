import unittest

from listening import summarize, priority


class ListeningTest(unittest.TestCase):
    def setUp(self):
        self.key = dict(session="one", clips={
            f"{uid}-{label}": dict(voice=voice)
            for uid, order in [("numbers-1", "XYZ"), ("long-1", "ZXY")]
            for label, voice in zip("ABC", order)
        })
        self.ratings = {f"{clip}-{field}": value for clip in self.key["clips"]
                        for field, value in dict(natural="5", consistent="3", error="없음", note="").items()}

    def score(self):
        return summarize(self.key, dict(session="one", ratings=self.ratings))

    def test_only_complete_triples_count(self):
        self.ratings["numbers-1-A-error"] = "있음"
        self.ratings["long-1-A-error"] = "판단 보류"
        self.ratings["long-1-C-natural"] = ""
        result = self.score()
        self.assertEqual(result["paired"], ["numbers-1"])
        self.assertEqual(result["voices"]["X"]["misread"], 1)
        self.assertEqual(result["voices"]["Z"]["deferred"], 0)
        self.ratings["long-1-C-natural"] = "4"
        result = self.score()
        self.assertEqual(result["voices"]["Z"]["deferred"], 1)
        self.assertEqual(result["voices"]["Y"]["natural"], 4.5)
        self.assertEqual(result["groups"]["long"]["Y"]["natural"], 4)

    def test_no_invented_scores(self):
        self.ratings = {}
        self.assertIsNone(self.score()["voices"]["X"]["natural"])
        self.assertEqual(self.score()["paired"], [])

    def test_reject_invalid_imports(self):
        for values in [{"alien": "3"}, {"long-1-B-natural": "6"}, {"long-1-B-error": "PASS"}]:
            self.ratings = values
            with self.assertRaises(ValueError):
                self.score()
        with self.assertRaises(ValueError):
            summarize(self.key, dict(session="two", ratings={}))

    def test_priorities(self):
        self.assertTrue(priority("numbers-2", 1, False))
        self.assertTrue(priority("names-1", 2, False))
        self.assertTrue(priority("emotion-1", 0, True))
        self.assertFalse(priority("numbers-1", 0, False))
        self.assertFalse(priority("long-1", 1, False))


class RetakeTest(unittest.TestCase):
    def test_missing_line_never_inherits_overall_pass(self):
        from retakes import check_line
        report = dict(lines=[], verdict="PASS")
        self.assertEqual(check_line(report, "short")["verdict"], "UNMEASURED")
        report["lines"].append(dict(id="short", verdict="WARN"))
        self.assertEqual(check_line(report, "short")["verdict"], "WARN")
