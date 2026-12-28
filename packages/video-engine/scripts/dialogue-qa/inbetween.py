"""Bake reviewed dialogue timing into 30 fps shots before rendering captions."""

import argparse
import json
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

from performance import sha

MODEL = Path.home() / ".cache/video-engine/rife/rife_v425lite.onnx"
DIGEST = "702802d0862ab78f2d72133c6bc3768e7e89b81756f7cd51d1055a2fe3d06577"


def timeline(start, samples, count, points, events):
    # One delivery frame = 1600 samples. One source frame = 3000 samples.
    end = samples / 48000
    mapping = np.array([[0.0, 0.0], *points, [end, end]])
    steps = np.diff(mapping, axis=0)
    if (
        samples <= 0
        or count * 3000 < samples
        or not np.isfinite(mapping).all()
        or (steps <= 0).any()
        or (abs(mapping[:, 1] - mapping[:, 0]) > 0.125001).any()
        or (steps[:, 1] < steps[:, 0] * 0.66666666).any()
        or (steps[:, 1] > steps[:, 0] * 1.50000001).any()
    ):
        raise ValueError("Invalid timing or insufficient footage")
    ticks = np.arange((-start) % 1600, samples, 1600)
    if len(ticks) < 2:
        raise ValueError("Shot too short")
    source = np.interp(ticks / 48000, *mapping.T) * 16
    # The approved frame is the one on screen at the speech contact, not the closest PTS.
    pins = {0: 0}
    targets = []
    for event in events:
        if event["jamo"] == "pause":
            continue
        at = round(event["ms"] * 48)
        if not 0 <= at < samples:
            raise ValueError("Target outside speech")
        i = int(np.searchsorted(ticks, at, side="right")) - 1
        if i >= 0:
            targets.append((i, event["shape"]))
    contacts = {i for i, shape in targets if shape == "close"}
    for i, _ in targets:
        if any(abs(i - j) <= 1 for j in contacts):
            pins[i] = int(source[i] + 1e-7)
    # Smoothly absorb the phase change near each pinned frame. Never sample a padded tail.
    baseline = np.maximum(0, source - 0.35)
    baseline[-1] = min(baseline[-1], np.ceil(samples / 3000) - 1)
    controls = {i: 0.0 for i in range(len(ticks)) if all(abs(i - j) >= 4 for j in pins)}
    controls.update({i: x - baseline[i] for i, x in pins.items()})
    keys = sorted(controls)
    clock = baseline + np.interp(np.arange(len(ticks)), keys, [controls[k] for k in keys])
    # Preserve ordering even if two targets require the same source frame.
    last = min(count - 1, int((samples - 1) // 3000))
    for i in range(len(clock)):
        if i in pins:
            clock[i] = pins[i]
        else:
            right = next((pins[j] for j in sorted(pins) if j > i), last)
            clock[i] = np.clip(clock[i], clock[i - 1], right)
    return [float(round(x)) if abs(round(x) - x) < 0.035 else round(float(x), 6) for x in clock]


def sample_frame(frames, t, predict):
    i = int(t)
    return frames[i] if t == i else predict(frames[i], frames[i + 1], t - i)


def load_model(path):
    import onnxruntime as ort

    if sha(path) != DIGEST:
        raise ValueError("Unexpected RIFE 4.25 lite checkpoint")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 6
    net = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])

    def tensor(img):
        h, w = img.shape[:2]
        a = np.pad(img, ((0, -h % 64), (0, -w % 64), (0, 0)), mode="edge")
        return np.ascontiguousarray(a.transpose(2, 0, 1)[None], dtype=np.float32) / 255

    def predict(left, right, t):
        inputs = {
            "img0": tensor(left),
            "img1": tensor(right),
            "timestep": np.full((1, 1, 1, 1), t, np.float32),
        }
        output = net.run(["frame"], inputs)[0][0, :, : left.shape[0], : left.shape[1]]
        if not np.isfinite(output).all():
            raise ValueError("Invalid generated frame")
        return np.rint(output.clip(0, 1) * 255).astype(np.uint8).transpose(1, 2, 0)

    return predict


def convert(src, dest, count, clock, length, predict):
    streams = json.loads(
        subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", src])
    )["streams"]
    if len(streams) != 1 or (streams[0]["width"], streams[0]["height"], streams[0]["avg_frame_rate"]) != (
        1920,
        1080,
        "16/1",
    ):
        raise ValueError("Expected one silent restored 1080p 16 fps clip")
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            src,
            "-pix_fmt",
            "rgb24",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    frames = np.frombuffer(raw, np.uint8).reshape(count, 1080, 1920, 3)
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        "1920x1080",
        "-r",
        "30",
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-crf",
        "11",
        "-preset",
        "fast",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        dest,
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i, t in enumerate(clock):
            frame = sample_frame(frames, t, predict).tobytes()
            encoder.stdin.write(frame)
            if i % 20 == 0:
                print(src.name, i, len(clock), flush=True)
        # The last partial local interval may need one extra frame for the duration check.
        for _ in range(length - len(clock)):
            encoder.stdin.write(frame)
        encoder.stdin.close()
        if encoder.wait():
            raise ValueError("Encoding failed")


def check_clock(record, points):
    for key in ("speech", "rest"):
        if key in record and record[key]["sync_points"] != points:
            raise ValueError("Restore the shot again with the current sync points")


def run(root, output, plan, model):
    if output.exists():
        raise FileExistsError(output)
    episode = json.loads((root / "episode.json").read_bytes())
    records = json.loads((root / "restoration.json").read_bytes())
    ids = [l["id"] for l in episode["lines"]]
    if (
        not ids
        or len(set(ids)) != len(ids)
        or set(ids) != set(plan)
        or episode["format"]["fps"] != 30
        or episode["timing"].get("lead_in", 0)
        or episode.get("audio_dir", "audio") != "audio"
        or episode.get("base_dir")
        or [s["lines"] for s in episode["scenes"]] != [[k] for k in ids]
    ):
        raise ValueError("Expected continuous single-line dialogue")
    start = 0
    reports = {}
    predict = load_model(model)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "edit"
        (stage / "audio").mkdir(parents=True)
        for scene in episode["scenes"]:
            (uid,) = scene["lines"]
            if (
                not uid.isalnum()
                or scene["kind"] != "footage"
                or scene["clip"] != uid + ".mp4"
                or scene["in"] != 0
            ):
                raise ValueError("Expected untrimmed dialogue clip")
            src = root / scene["clip"]
            wav = root / "audio" / (uid + ".wav")
            rec = records[uid]
            sync = plan[uid]["sync"]
            if (
                sha(wav) != scene["dialogue_audio_sha256"]
                or sync["audio"] != scene["dialogue_audio_sha256"]
                or sync["video"] != rec["original"]
                or sha(src) != rec["video"]
                or rec["video"] != scene["composition_sha256"]
            ):
                raise ValueError("Stale speech, footage or alignment")
            with wave.open(str(wav)) as f:
                if f.getparams()[:3] != (1, 2, 48000):
                    raise ValueError("Expected mono PCM16 at 48 kHz")
                samples = f.getnframes()
            if abs(samples / 48000 - scene["out"]) > 1e-7:
                raise ValueError("Shot duration differs from speech")
            points = scene.pop("sync_points", [])
            check_clock(rec, points)
            clock = timeline(start, samples, rec["frames"], points, plan[uid]["events"])
            dest = stage / src.name
            convert(src, dest, rec["frames"], clock, (samples + 1599) // 1600, predict)
            scene["composition_sha256"] = sha(dest)
            (stage / "audio" / wav.name).write_bytes(wav.read_bytes())
            if sha(src) != rec["video"] or sha(stage / "audio" / wav.name) != sync["audio"]:
                raise ValueError("Source changed during interpolation")
            reports[uid] = {
                "input": rec["video"],
                "video": scene["composition_sha256"],
                "audio": sync["audio"],
                "start_samples": start,
                "sync_points": points,
                "source_frames": clock,
                "generated": sum(t != int(t) for t in clock),
                "weights": DIGEST,
            }
            start += samples
        for name, data in [("episode", episode), ("interpolation", reports)]:
            (stage / (name + ".json")).write_text(json.dumps(data, ensure_ascii=False, indent=2))
        stage.rename(output)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("root", type=Path)
    p.add_argument("--targets", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--model", type=Path, default=MODEL)
    a = p.parse_args()
    run(a.root, a.out, json.loads(a.targets.read_bytes()), a.model)
