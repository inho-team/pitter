import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from audit import matched, normalize, read, write
from blind import candidate, render
from compare import boundary
from prepare import prepare


class AuditTest(unittest.TestCase):
    def test_numeric_meaning(self):
        self.assertEqual(normalize("연7.2%"), normalize("연 7 . 2 %"))
        self.assertEqual(normalize("−3.5"), normalize("- 3.5"))
        for text in ("연72%", "연7.2", "연-7.2%"):
            self.assertNotEqual(normalize("연7.2%"), normalize(text))
        line = dict(narration="12,900원", spoken="만 이천구백 원")
        self.assertTrue(matched(line, "12900원"))
        self.assertTrue(matched(line, "만이천구백 원."))
        self.assertFalse(matched(line, "2900원"))

    def test_boundary(self):
        left = dict(id="emotion-4", expected="다행이다. 이제 좀 마음이 놓이네.", heard="네, 다행이다.")
        right = dict(id="emotion-5", expected="그렇게 오래 기다렸는데", heard="이제 좀 마음이 놓이네, 그렇게 오래 기다렸는데")
        self.assertTrue(boundary(left, right))
        self.assertFalse(boundary(left, dict(right, id="dialogue-1")))
        self.assertFalse(boundary(left, dict(right, heard=right["expected"])))

    def test_stale_inputs(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            prepare(root)
            request = root / "numbers/request.json"
            self.assertIn("만 이천구백", read(request)["text"])
            report = root / "report.json"
            write(report, dict(checks=[]))
            with self.assertRaises(ValueError):
                candidate(root, report)
            with self.assertRaises(ValueError):
                render(request, root / "output.wav", "old")


if __name__ == "__main__":
    unittest.main()
