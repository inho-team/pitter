import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import worker


class VideoWorkerTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.job = self.root / "jobs" / ("a" * 64)
        self.job.mkdir(parents=True)
        self.source = self.job.parent / ("b" * 64)
        self.source.mkdir()
        self.data = b"\x89PNG\r\n\x1a\nimage"
        (self.source / "result").write_bytes(self.data)
        (self.root / "ComfyUI" / "input").mkdir(parents=True)
        self.animate = dict(kind="animate", reference=self.source.name, sha256=worker.sha(self.data),
                            motion="Rain.", seed=42)
        root = patch.object(worker, "ROOT", self.root)
        root.start()
        self.addCleanup(root.stop)

    def test_character_presets_allow_people_without_changing_scenery(self):
        spec = dict(kind="clip", visual="Adult", motion="Blink", seed=8)
        self.assertIn("people", worker.build_graph(self.job, spec)["3"]["inputs"]["text"])
        nodes = worker.build_graph(self.job, dict(spec, character=True))
        for node in ("3", "11"):
            self.assertNotIn("people", nodes[node]["inputs"]["text"])
        with self.assertRaises(ValueError):
            worker.produce(self.job, dict(spec, character="false"))

    def test_reference_never_loads_video_models(self):
        nodes = worker.build_graph(self.job, dict(kind="reference", visual="Bench", seed=42))
        self.assertEqual(nodes["7"]["class_type"], "SaveImage")
        self.assertEqual(nodes["2"]["inputs"]["text"], "Bench")
        self.assertNotIn("8", nodes)

    def test_animation_only_uses_the_selected_image(self):
        nodes = worker.build_graph(self.job, self.animate)
        self.assertNotIn("1", nodes)
        self.assertEqual(nodes["6"]["class_type"], "LoadImage")
        target = self.root / "ComfyUI" / "input" / nodes["6"]["inputs"]["image"]
        self.assertEqual(target.read_bytes(), self.data)
        self.assertEqual(nodes["12"]["inputs"]["start_image"], ["6", 0])
        (self.source / "result").write_bytes(self.data + b"changed")
        with self.assertRaisesRegex(ValueError, "Reference mismatch"):
            worker.build_graph(self.job, self.animate)

    def test_reconnect_uses_saved_prompt(self):
        (self.job / "prompt.txt").write_text("original")
        with patch.object(worker, "request", return_value={"original": {"status": {"completed": False}}}) as req:
            with self.assertRaisesRegex(RuntimeError, "render failed"):
                worker.run_video(self.job, self.animate)
            req.assert_called_once_with("history/original")

    def test_disallows_arbitrary_inputs(self):
        for request in (dict(self.animate, reference="../folder"), dict(self.animate, command="shell"),
                        dict(self.animate, seed=-1), dict(kind="read", file="other")):
            with self.assertRaises(ValueError):
                worker.produce(self.job, request)

    def test_speech_is_a_single_take_with_no_file_or_voice_clone_input(self):
        spec = dict(kind="speech", speaker="Sohee", text="첫째. 둘째.", style="차분하게.", seed=2)
        with patch.object(worker, "run_speech", return_value=b"fLaC") as generate:
            self.assertEqual(worker.produce(self.job, spec), b"fLaC")
            for invalid in (dict(spec, text=" "), dict(spec, speaker="other"), dict(spec, seed=True),
                            dict(spec, style="a"*201), dict(spec, text="a"*501), dict(spec, ref_audio="some.wav")):
                with self.assertRaises(ValueError):
                    worker.produce(self.job, invalid)
            generate.assert_called_once_with(self.job, spec)

    def test_no_resubmission_of_a_cached_job(self):
        payload = json.dumps(self.animate).encode()
        path = self.job.parent / worker.sha(payload)
        path.mkdir()
        (path / "result").write_bytes(b"cached")
        with patch.object(worker, "produce") as produce:
            self.assertEqual(worker.materialize(self.job.parent, payload), (path, True))
            produce.assert_not_called()


if __name__ == "__main__":
    unittest.main()
