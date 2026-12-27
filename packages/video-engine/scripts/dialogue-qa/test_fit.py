import unittest

from fit import plan, targets


def fixture():
    frames = [{"ms": i * 62.5, "opening": 0.003 if i == 9 else 0.05, "width": 0.33} for i in range(25)]
    report = {
        "line": "n03",
        "frames": frames,
        "pause_ms": [],
        "missing": 0,
        "video": "clip",
        "audio": "voice",
    }
    event = {"ms": 500, "jamo": "ᆷ", "shape": "close", "posterior": 0.96, "top": True}
    return report, {"seconds": 1.52, "audio": "voice", "events": [event]}


class FitTest(unittest.TestCase):
    def test_closure_is_bounded_and_reversible(self):
        report, voice = fixture()
        result = plan(report, voice)
        self.assertGreater(result["after"], result["before"])
        self.assertEqual(result["sync"]["video"], "clip")
        prev = (0, 0)
        for t, s in result["sync"]["points"] + [[1.52, 1.52]]:
            self.assertLessEqual(abs(t - s), 0.125001)
            self.assertTrue(2 / 3 <= (s - prev[1]) / (t - prev[0]) <= 1.5)
            prev = t, s

    def test_low_confidence_and_untracked_face(self):
        report, voice = fixture()
        voice["events"][0]["posterior"] = 0.2
        self.assertFalse(plan(report, voice)["sync"]["points"])
        report["missing"] = 1
        with self.assertRaises(ValueError):
            plan(report, voice)
        report["missing"] = 0
        voice["audio"] = "different"
        with self.assertRaises(ValueError):
            plan(report, voice)

    def test_stop_before_release(self):
        report, voice = fixture()
        voice["events"][0]["jamo"] = "ᄇ"
        self.assertLess(targets(report, voice)[0]["ms"], 500)

    def test_manual_estimates_require_matching_audio_and_bounds(self):
        report, voice = fixture()
        voice["events"][0]["top"] = False
        review = {"audio": "voice", "contacts_ms": [500]}
        result = plan(report, voice, review)
        self.assertEqual(result["events"][0]["jamo"], "review")
        self.assertEqual(len(result["uncertain"]), 1)
        for bad in [{"audio": "other", "contacts_ms": [500]}, {"audio": "voice", "contacts_ms": [2000]}]:
            with self.assertRaises(ValueError):
                plan(report, voice, bad)

    def test_single_boundary_reward_is_attenuated(self):
        from fit import reward

        frames = fixture()[0]["frames"]
        self.assertLess(reward(frames, "close", 562.5), reward(frames, "close", 590))

    def test_measurements_stop_at_the_wav_even_when_the_worker_pads_the_clip(self):
        report, voice = fixture()
        voice["seconds"] = 2.88
        report["frames"] = [{"ms": i * 62.5, "opening": 0.01, "width": 0.3} for i in range(47)]
        plan(report, voice)
        report["frames"].pop()
        with self.assertRaises(ValueError):
            plan(report, voice)

    def test_delivery_uses_visible_frame_with_fractional_scene_start(self):
        report, voice = fixture()
        voice["events"][0]["ms"] = 532.5
        result = plan(report, voice, start_samples=72960)
        event = result["events"][0]
        self.assertAlmostEqual(event["display_ms"], 513.333, places=3)
        self.assertGreater(event["after"], event["before"])
        self.assertEqual(event["ms"], 532.5)

    def test_pause_targets_cover_delivery_frames_without_filling_speech(self):
        report, voice = fixture()
        report["pause_ms"] = [125.0, 187.5, 312.5]
        events = plan(report, voice, start_samples=0)["events"]
        quiet = [round(e["display_ms"]) for e in events if e["jamo"] == "pause"]
        self.assertEqual(quiet, [133, 167, 200, 233, 333, 367])

    def test_delivery_requires_exact_line_order_duration_and_audio(self):
        from fit import delivery_starts

        episode = {
            "format": {"fps": 30},
            "timing": {},
            "lines": [{"id": "a"}, {"id": "b"}],
            "scenes": [{"lines": [k], "in": 0, "out": 1.52, "dialogue_audio_sha256": k} for k in ("a", "b")],
        }
        readings = {k: {"audio": k, "seconds": 1.52} for k in ("a", "b")}
        self.assertEqual(delivery_starts(episode, readings), {"a": 0, "b": 72960})
        for change in ({"out": 1.51}, {"dialogue_audio_sha256": "another"}, {"lines": ["b"]}):
            modified = dict(episode, scenes=[{**episode["scenes"][0], **change}, episode["scenes"][1]])
            with self.assertRaises(ValueError):
                delivery_starts(modified, readings)
