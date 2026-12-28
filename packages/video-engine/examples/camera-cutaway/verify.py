"""Verify the camera cutaway and exercise narration-relative 3D keyframes."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import wave


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def read(path):
    return json.loads(path.read_bytes())


def seconds(timestamp):
    h, m, s = timestamp.replace(",", ".").split(":")
    return int(h)*3600 + int(m)*60 + float(s)


def check_movie(folder, audio, name, expected):
    movie = folder / (name + ".mp4")
    episode = read(folder / "episode.json")
    info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", movie]))
    streams = {s["codec_type"]: s for s in info["streams"]}
    video = streams["video"]
    require((video["width"], video["height"], video["avg_frame_rate"]) == (1920, 1080, "30/1"), "Wrong format")
    require(int(video["nb_frames"]) == expected*30, "Frame count")
    require(abs(float(streams["audio"]["duration"]) - expected) < 1/30, "Audio duration")
    log = read(movie.with_suffix(".render-log.json"))
    require(log["proof"]["mp4_sha256"] == hashlib.sha256(movie.read_bytes()).hexdigest(), "Movie changed")
    for box in log["text_boxes"]:
        require(0 <= box["x"] <= 1920-box["w"] and 0 <= box["y"] <= 1080-box["h"], box)
    cues = movie.with_suffix(".srt").read_text(encoding="utf8").strip().split("\n\n")
    require(len(cues) == len(episode["lines"]) == 5, "Expected five lines")
    now = episode["timing"]["lead_in"]
    for cue, line in zip(cues, episode["lines"]):
        number, span, text = cue.splitlines()
        start, end = map(seconds, span.split(" --> "))
        require(abs(now-start) < .001 and text == line["narration"], f"Caption {number}")
        with wave.open(str(audio / (line["id"] + ".wav"))) as src:
            require((src.getframerate(), src.getnchannels(), src.getsampwidth()) == (48000, 1, 2), "PCM format")
            now += src.getnframes() / 48000
        require(abs(now-end) < .001, f"End of caption {number}")
    require(abs(now + episode["timing"]["outro"] - expected) < .001, "Timeline duration")


def frame(engine, folder, audio, target, out):
    result = subprocess.run([engine, "frame", folder / "episode.json", "--audio", audio, "--at", target,
                             "--out", out, "--themes", folder], capture_output=True, text=True, check=True)
    index = int(re.search(r"frame (\d+)", result.stdout + result.stderr)[1])
    pixels = subprocess.check_output(["ffmpeg", "-v", "error", "-i", out, "-vf", "scale=480:270",
                                      "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    require(len(pixels) == 480*270*3, "Missing frame")
    return index, pixels


def distance(a, b):
    return sum(abs(x-y) for x, y in zip(a, b)) / len(a)


def retime(engine, folder, tmp):
    source = folder / "audio"
    alternate = tmp / "audio"
    alternate.mkdir()
    for i in range(2, 6):
        shutil.copyfile(source / f"n0{i}.wav", alternate / f"n0{i}.wav")
    subprocess.run(["ffmpeg", "-v", "error", "-i", source / "n01.wav", "-af", "apad=pad_dur=0.5",
                    "-bitexact", alternate / "n01.wav"], check=True)
    shutil.copyfile(folder / "episode.json", tmp / "episode.json")
    shutil.copyfile(folder / "camera.glb", tmp / "camera.glb")
    subprocess.run([engine, "render", tmp / "episode.json", "--themes", tmp], check=True)
    check_movie(tmp, alternate, "out", 15.5)
    for cue in ("n02.start+1", "n03.start+1.3", "n05.start+1"):
        start, original = frame(engine, folder, source, cue, tmp / f"{cue}-original.png")
        after, moved = frame(engine, folder, alternate, cue, tmp / f"{cue}-moved.png")
        _, earlier = frame(engine, folder, alternate, str((start+.1)/30), tmp / f"{cue}-same-clock.png")
        error = distance(original, moved)
        require(after-start == 15 and error < .3 and distance(original, earlier) > 1, cue)
        print(f"{cue}: {start} -> {after}, mean channel error {error:.4f}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--retime", type=Path, metavar="VENGINE")
    args = parser.parse_args()
    check_movie(args.folder, args.folder / "audio", "out", 15)
    print("Verified 5 captions, 450 frames and audio")
    if args.retime:
        with TemporaryDirectory() as stage:
            retime(args.retime.resolve(), args.folder.resolve(), Path(stage))
