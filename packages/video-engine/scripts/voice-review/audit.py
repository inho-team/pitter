"""Offline Korean voice screening. Keep raw recordings and ASR results separate."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unicodedata
import wave

HERE = Path(__file__).resolve().parent
CORPUS = HERE.parents[2] / "server/scripts/voice-corpus.json"
MODEL = Path.home() / ".cache/video-engine/whisper/ggml-large-v3-turbo-q5_0.bin"


def read(path):
    return json.loads(path.read_bytes())


def write(path, value):
    with path.open("x", encoding="utf8") as output:
        json.dump(value, output, indent=2, ensure_ascii=False)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def spoken(line):
    return line.get("spoken", line["narration"])


def normalize(text):
    # Keep decimal points and percent signs. Never reduce 7.2% to 72.
    text = unicodedata.normalize("NFC", text).casefold()
    text = re.sub(r"(?<=\d)\s*\.\s*(?=\d)", ".", text.replace("−", "-"))
    return "".join(re.findall(r"[+-](?=\s*\d)|\d+(?:\.\d+)?|%|[^\W_]+?", text))


def matched(line, heard):
    return bool(heard.strip()) and normalize(heard) in {normalize(spoken(line)), normalize(line["narration"])}


def transcribe(paths, tmp, model):
    names = []
    for key, path in paths.items():
        target = tmp / (key + ".wav")
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ar", "16000", target], check=True)
        names.append(target)
    subprocess.run(["whisper-cli", "-l", "ko", "-m", model, "-f", *names, "-otxt"],
                   check=True, stdout=subprocess.DEVNULL)
    return {key: (tmp / (key + ".wav.txt")).read_text(encoding="utf8").strip() for key in paths}


def profile(tmp, lines, paths):
    write(tmp / "episode.json", {"lines": lines})
    write(tmp / "split.json", [{"id": line["id"]} for line in lines])
    for key, path in paths.items():
        shutil.copyfile(path, tmp / (key + ".wav"))
    command = ["uv", "run", "--no-project", "--offline", "--python", "3.12", "--with", "sherpa-onnx==2.0.4",
               "--with", "praat-parselmouth==0.4.7", "--with", "numpy==2.5.5", "python",
               HERE.parents[1] / "crates/vengine-narration/src/voice_check.py", "--lines", tmp, tmp / "episode.json"]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode not in (0, 1) or not result.stdout:
        raise RuntimeError(result.stderr)
    report = json.loads(result.stdout)
    if "lines" not in report or (result.returncode and report["verdict"] != "FAIL"):
        raise RuntimeError(report)
    return report


def audit(paths, output, model=MODEL):
    lines = read(CORPUS)
    hashes = {key: digest(path.read_bytes()) for key, path in paths.items()}
    with TemporaryDirectory() as folder:
        tmp = Path(folder)
        asr = tmp / "asr"
        asr.mkdir()
        transcript = transcribe(paths, asr, model)
        report = profile(tmp, lines, paths)
    results = []
    for line in lines:
        key = line["id"]
        with wave.open(str(paths[key])) as wav:
            if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (48000, 1, 2) or not wav.getnframes():
                raise ValueError(key)
            duration = wav.getnframes() / 48000
        if hashes[key] != digest(paths[key].read_bytes()):
            raise ValueError(f"{key} changed during analysis")
        results.append(dict(id=key, sha256=hashes[key], seconds=duration, expected=spoken(line),
                            heard=transcript[key], match=matched(line, transcript[key])))
    write(output, {"model": model.name, "voice": report, "checks": results})


def sources(folder, remote=False):
    return {line["id"]: (folder / line["id"].split("-")[0] / "audio" if remote else folder) / (line["id"] + ".wav")
            for line in read(CORPUS)}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("report", type=Path)
    p.add_argument("--remote", action="store_true")
    args = p.parse_args()
    audit(sources(args.source, args.remote), args.report)
