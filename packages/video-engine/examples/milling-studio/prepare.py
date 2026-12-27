"""Prepare Pitter Studio's local 60-second milling example."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import wave

ROOT = Path(__file__).resolve().parent
RATE = 48000
SECONDS = 5


def prepare(silent):
    lines = json.loads((ROOT / "episode.json").read_text(encoding="utf-8"))["lines"]
    if len(lines) * SECONDS != 60:
        raise ValueError("Expected twelve five-second cues")
    if [line["id"] for line in lines] != [f"n{i:02d}" for i in range(1, 13)]:
        raise ValueError("Expected cue IDs n01 through n12 in order")
    shutil.copyfile(ROOT.parent / "milling/milling.glb", ROOT / "milling.glb")
    audio = ROOT / "audio"
    audio.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=audio) as temp:
        work = Path(temp)
        for line in lines:
            pcm = b""
            if not silent:
                speech = work / "speech.aiff"
                subprocess.run(["say", "-v", "Yuna", "-r", "170", "-o", speech,
                                line["narration"]], check=True)
                pcm = subprocess.check_output([
                    "ffmpeg", "-v", "error", "-i", speech, "-ar", str(RATE),
                    "-ac", "1", "-f", "s16le", "-",
                ])
                if not any(pcm) or len(pcm) > RATE * SECONDS * 2:
                    raise ValueError(f"Check the duration of {line['id']} before rendering")
            print(f"{line['id']}  {len(pcm) / RATE / 2:.2f}s")
            with wave.open(str(work / f"{line['id']}.wav"), "wb") as wav:
                wav.setparams((1, 2, RATE, 0, "NONE", ""))
                wav.writeframes(pcm.ljust(RATE * SECONDS * 2, b"\0"))
        for cue in work.glob("*.wav"):
            cue.replace(audio / cue.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--silent", action="store_true", help="Use silent cues without macOS Yuna")
    prepare(parser.parse_args().silent)
