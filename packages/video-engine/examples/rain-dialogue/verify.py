"""Verify the rain dialogue review against the actual audio and selected footage."""
import hashlib
import json
import math
from pathlib import Path
import subprocess
import argparse
import wave


def require(ok, message):
    if not ok:
        raise ValueError(message)


def timecode(value):
    h, m, s = value.replace(",", ".").split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def verify(movie, dialogue=False, audio=None):
    root = movie.parent
    episode = json.loads((root / "episode.json").read_bytes())
    audio = audio or root / "audio"
    cues = movie.with_suffix(".srt").read_text(encoding="utf-8").strip().split("\n\n")
    lines = episode["lines"]
    require(len(cues) == len(lines) == (3 if dialogue else 6), "Unexpected number of captions")
    if dialogue:
        require([l["id"] for l in lines] == ["n03", "n04", "n05"], "Wrong dialogue lines")
        require([s["lines"] for s in episode["scenes"]] == [["n03"], ["n04"], ["n05"]], "Wrong shots")
    else:
        split = json.loads((audio / "split.json").read_bytes())
        require([e["id"] for e in split] == [l["id"] for l in lines], "Speaker splits are out of order")
    durations = {}
    timing = episode["timing"]
    t = timing["lead_in"]
    for line, cue in zip(lines, cues):
        key = line["id"]
        with wave.open(str(audio / (key + ".wav"))) as wav:
            require((wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (48000, 1, 2), key)
            durations[key] = wav.getnframes() / 48000
        start, end = map(timecode, cue.splitlines()[1].split(" --> "))
        speaker = episode["speakers"][line["speaker"]]["name"]
        expected = f'[{speaker}] {line["narration"]}'
        require(cue.splitlines()[2:] == [expected], f"{key} caption or speaker mismatch")
        require(abs(start - t) < .001, f"{key} start drift")
        t += durations[key]
        require(abs(end - t) < .001, f"{key} end drift")
    fps = episode["format"]["fps"]
    for i, scene in enumerate(episode["scenes"]):
        span = sum(durations[key] for key in scene["lines"])
        if i == 0:
            span += timing["lead_in"]
        if i == len(episode["scenes"]) - 1:
            span += timing["outro"]
        require(span <= scene["out"] - scene["in"] + 1 / fps, f"Scene {i+1} holds its last frame")
    info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", movie]))
    streams = {s["codec_type"]: s for s in info["streams"]}
    video = streams["video"]
    require((video["width"], video["height"]) == (1920, 1080), "Unexpected frame size")
    total = t + timing["outro"]
    require(int(video["nb_frames"]) == math.ceil(total * fps - .001), "Unexpected frame count")
    for track in ("video", "audio"):
        require(abs(float(streams[track]["duration"]) - total) <= 1 / fps, track + " length drift")
    proof = json.loads(movie.with_suffix(".render-log.json").read_bytes())["proof"]
    with movie.open("rb") as f:
        require(proof["mp4_sha256"] == hashlib.file_digest(f, "sha256").hexdigest(), "Changed movie")
    print(f'{len(cues)} cues, {total:.3f}s, {video["nb_frames"]} frames, {len(episode["scenes"])} scenes')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie", type=Path)
    parser.add_argument("--dialogue", action="store_true")
    parser.add_argument("--audio", type=Path)
    args = parser.parse_args()
    verify(args.movie, args.dialogue, args.audio)
