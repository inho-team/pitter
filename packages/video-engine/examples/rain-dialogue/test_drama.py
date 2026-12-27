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
