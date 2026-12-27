import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
import wave
import drama


class DramaTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "C01.jpg").write_bytes(b"portrait")
        self.wav = self.root / "n03.wav"
        with wave.open(str(self.wav), "wb") as f:
            f.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
            f.writeframes(bytes(96000 * 3))
        self.speech = self.root / "n03-voice.json"
        drama.save(self.speech, dict(key="06ec8242968aa8560243040140863f0fdecbe6343bfc3852c6b3faa110cda3a2",
                                     sha256=drama.sha(self.wav), flacSha256="a" * 64))

    def test_frames_and_stale_voice(self):
        self.assertEqual(drama.request(self.root, "n03")["frames"], 49)
        self.wav.write_bytes(b"another take")
        with self.assertRaisesRegex(ValueError, "WAV changed"):
            drama.request(self.root, "n03")

    def test_steady_uses_same_actor_and_voice(self):
        before = drama.request(self.root, "n03")
        after = drama.request(self.root, "n03", steady=True)
        self.assertEqual(after["steps"], 20)
        self.assertEqual(after["decode"], "preroll")
        self.assertIn("hands rest below", after["motion"])
        for field in ("portrait", "speech", "seed", "frames", "flacSha256"):
            self.assertEqual(before[field], after[field])
        self.assertNotEqual(drama.key(before), drama.key(after))

    def test_sync_belongs_to_the_specific_audio_and_video(self):
        video = self.root / "n03.mp4"
        video.write_bytes(b"one")
        points = [[.4, .35], [.9, .9]]
        spec = dict(video=drama.sha(video), audio=drama.sha(self.wav), points=points)
        self.assertEqual(drama.sync_points(self.root,"n03",spec),points)
        for path in [self.wav,video]:
            data = path.read_bytes()
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "sync"):
                drama.sync_points(self.root,"n03",spec)
            path.write_bytes(data)

    def test_calm_profile_only_applies_to_sister(self):
        a = drama.request(self.root, "n03", calm=True)
        self.assertEqual(a["motion"], drama.CALM)
        self.assertEqual(a["seed"], 381276)
        with self.assertRaises(ValueError):
            drama.request(self.root, "n03", steady=True, calm=True)

    def test_unrelated_speech_job(self):
        self.speech.write_text(self.speech.read_text().replace("06ec82", "000000"))
        with self.assertRaisesRegex(ValueError, "wrong speech"):
            drama.request(self.root, "n03")

    def test_failed_shot_does_not_publish_a_partial_edit(self):
        req = drama.request(self.root, "n03")
        drama.save(self.root / "n03.json", req)
        clip = self.root / "n03.mp4"
        clip.write_bytes(b"clip")
        drama.save(self.root / "n03-result.json", dict(key=drama.key(req), sha256=drama.sha(clip)))
        output = self.root / "edit"
        with patch.object(drama.subprocess, "check_output", return_value=b'{"streams":[]}'):
            with self.assertRaisesRegex(ValueError, "silent"):
                drama.assemble(self.root, output, None)
        (self.root / "C01.jpg").write_bytes(b"new actor")
        with self.assertRaisesRegex(ValueError, "regenerate"):
            drama.assemble(self.root, output, None)
        self.assertFalse(output.exists())

    def test_high_take_rejects_wrong_decoded_dimensions(self):
        req = dict(drama.request(self.root, "n03", steady=True), resolution="768x432")
        drama.save(self.root / "n03.json", req)
        clip = self.root / "n03.mp4"
        clip.write_bytes(b"clip")
        drama.save(self.root / "n03-result.json", dict(key=drama.key(req), sha256=drama.sha(clip)))
        stream = dict(codec_type="video", nb_frames="49", avg_frame_rate="16/1", width=512, height=288)
        with patch.object(drama.subprocess, "check_output", return_value=drama.json.dumps({"streams": [stream]})):
            with self.assertRaisesRegex(ValueError, "resolution"):
                drama.assemble(self.root, self.root / "edit", None)
