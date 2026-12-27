import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
import worker


class DialogueTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.job = root / "jobs" / ("a" * 64)
        self.job.mkdir(parents=True)
        (root / "ComfyUI/input").mkdir(parents=True)
        (root / "portraits").mkdir()
        image = b"\xff\xd8\xffjpeg"
        audio = b"fLaCvoice"
        self.spec = dict(kind="dialogue", portrait=worker.sha(image), speech="b" * 64,
                         flacSha256=worker.sha(audio), motion="Speaks quietly.", seed=7, frames=49)
        self.img = root / "portraits" / (self.spec["portrait"] + ".jpg")
        self.img.write_bytes(image)
        self.voice = self.job.parent / self.spec["speech"] / "result"
        self.voice.parent.mkdir()
        self.voice.write_bytes(audio)
        m = patch.object(worker, "ROOT", root)
        m.start()
        self.addCleanup(m.stop)

    def test_voice_drives_face_without_muxing_a_second_audio_track(self):
        flow = worker.build_graph(self.job, self.spec)
        self.assertEqual(flow["12"]["class_type"], "WanSoundImageToVideo")
        self.assertEqual(flow["12"]["inputs"]["length"], 49)
        for field, kind in (("ref_image", "LoadImage"), ("audio_encoder_output", "AudioEncoderEncode")):
            key = flow["12"]["inputs"][field][0]
            self.assertEqual(flow[key]["class_type"], kind)
        self.assertNotIn("audio", flow["22"]["inputs"])
        self.assertEqual(flow["20"]["inputs"]["seed"], 7)
        self.assertEqual(flow["22"]["inputs"]["fps"], 16)
        self.assertNotIn("1", flow)

    def test_wrong_source_or_tampered_staged_file_is_rejected(self):
        for field in ("flacSha256", "portrait"):
            with self.assertRaises((ValueError, FileNotFoundError)):
                worker.build_graph(self.job, dict(self.spec, **{field: "0" * 64}))
        worker.build_graph(self.job, self.spec)
        next((worker.ROOT / "ComfyUI/input").glob("*.flac")).write_bytes(b"fLaCaltered")
        with self.assertRaises(ValueError):
            worker.build_graph(self.job, self.spec)

    def test_no_paths_arbitrary_frame_counts_or_user_graphs(self):
        with patch.object(worker, "run_video") as run:
            for bad in [dict(portrait="../image"), dict(speech="x"), dict(frames=50), dict(frames=85),
                        dict(motion=""), dict(graph={}), dict(frames=True), dict(seed=-1)]:
                with self.assertRaises(ValueError):
                    worker.produce(self.job, {**self.spec, **bad})
            run.assert_not_called()
            worker.produce(self.job, self.spec)
            run.assert_called_once()

    def test_preroll_reuses_sampler_and_preserves_length(self):
        base = worker.build_graph(self.job, self.spec)
        padded = worker.build_graph(self.job, dict(self.spec, decode="preroll"))
        self.assertEqual(base["20"], padded["20"])
        self.assertEqual(base["21"]["inputs"]["samples"], ["20", 0])
        self.assertEqual(padded["21"]["inputs"]["samples"], ["16", 0])
        self.assertEqual(padded["15"]["inputs"], dict(samples=["20", 0], dim="t", index=0, amount=1))
        self.assertEqual(padded["16"]["inputs"], dict(samples1=["15", 0], samples2=["20", 0], dim="t"))
        self.assertEqual(padded["22"]["inputs"]["images"], ["17", 0])
        self.assertEqual(padded["17"]["inputs"], dict(image=["21", 0], batch_index=3, length=49))
        quality = worker.build_graph(self.job, dict(self.spec, decode="preroll", steps=20))
        padded["20"]["inputs"]["steps"] = 20
        self.assertEqual(quality, padded)
        for bad in [dict(steps=999), dict(steps=True), dict(steps=20.0), dict(decode=None), dict(decode="graph")]:
            with self.assertRaises(ValueError):
                worker.build_graph(self.job, {**self.spec, **bad})

    def test_high_resolution_has_a_fixed_memory_budget(self):
        size = dict(resolution="768x432")
        graph = worker.build_graph(self.job, dict(self.spec, **size))
        self.assertEqual([graph["12"]["inputs"][k] for k in ("width", "height")], [768, 432])
        for change in [dict(resolution="1920x1080"), dict(resolution=None), dict(size, frames=53)]:
            with self.assertRaises(ValueError):
                worker.build_graph(self.job, dict(self.spec, **change))
