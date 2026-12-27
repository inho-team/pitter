import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import worker


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.payload = b'{"kind":"reference","visual":"Bus","seed":77}'
        self.job = self.root / worker.sha(self.payload)
        self.job.mkdir()
        api = patch.object(worker, 'request', return_value={
            "devices": [{"type": "cuda", "name": "RTX 5060 Ti"}],
            "queue_running": [], "queue_pending": []})
        self.api = api.start()
        self.addCleanup(api.stop)

    def test_low_disk_blocks_new_work_but_preserves_completed_job(self):
        with patch.object(worker.shutil, 'disk_usage', return_value=SimpleNamespace(free=1000)):
            with self.assertRaisesRegex(OSError, "Low disk"):
                worker.materialize(self.root, self.payload)
            self.api.assert_not_called()
            result = self.job / "result"
            result.write_bytes(b"approved")
            self.assertEqual(worker.cancel(self.job), "completed")
            self.assertEqual(worker.materialize(self.root, self.payload), (self.job, True))
            self.assertEqual(result.read_bytes(), b"approved")

    def test_cancel_wins_before_late_result(self):
        def late(*args):
            self.assertEqual(worker.cancel(self.job), "cancelled")
            return b"late"
        with patch.object(worker, "produce", side_effect=late) as generate:
            for _ in range(2):
                with self.assertRaises(worker.Cancelled):
                    worker.materialize(self.root, self.payload)
            generate.assert_called_once()
        self.assertFalse((self.job / "result").exists())

    def test_missing_job_does_not_create_a_tombstone(self):
        self.assertEqual(worker.cancel(self.root / "unknown"), "missing")
        self.assertFalse((self.root / "unknown").exists())

    def test_lost_post_response_never_resubmits(self):
        def submit(path, data=None):
            if path == "queue":
                return {"queue_running": [], "queue_pending": []}
            if path == "prompt":
                self.assertEqual(data["prompt_id"], (self.job / "prompt.txt").read_text())
                raise ConnectionError()
            return {path.split("/")[-1]: {"status": {"completed": False}}}
        self.api.side_effect = submit
        spec = json.loads(self.payload)
        with self.assertRaises(ConnectionError):
            worker.run_video(self.job, spec)
        with self.assertRaisesRegex(RuntimeError, "render failed"):
            worker.run_video(self.job, spec)
        self.assertEqual([c.args[0] for c in self.api.call_args_list].count("prompt"), 1)

    def test_cancel_only_targets_owned_prompt(self):
        (self.job / "prompt.txt").write_text("own")
        self.api.return_value = {"queue_running": [[0, "other"]], "queue_pending": [[1, "own"]]}
        self.assertEqual(worker.cancel(self.job), "cancelled")
        self.api.assert_any_call("queue", {"delete": ["own"]})
        self.assertNotIn("interrupt", [c.args[0] for c in self.api.call_args_list])
        self.api.return_value = {"queue_running": [[0, "own"]], "queue_pending": []}
        self.assertEqual(worker.cancel(self.job), "cancelled")
        self.api.assert_called_with("interrupt", {"prompt_id": "own"})

    def test_duplicate_while_generating_cannot_take_gpu(self):
        def finish(*args):
            with self.assertRaises(worker.GpuBusy):
                worker.materialize(self.root, self.payload)
            return b"one copy"
        with patch.object(worker, "produce", side_effect=finish) as generate:
            self.assertEqual(worker.materialize(self.root, self.payload), (self.job, False))
            self.assertEqual(worker.materialize(self.root, self.payload), (self.job, True))
            generate.assert_called_once()

    def test_missing_prompt_after_restart_does_not_start_a_new_render(self):
        (self.job / "prompt.txt").write_text("orphan")
        with patch.object(worker.time, "sleep"), self.assertRaises(worker.PromptMissing):
            worker.run_video(self.job, json.loads(self.payload))
        self.assertNotIn("prompt", [c.args[0] for c in self.api.call_args_list])
