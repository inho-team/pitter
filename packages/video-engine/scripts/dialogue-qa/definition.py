"""Recover mouth detail on an existing RIFE edit without changing its clock."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from articulation import masks
from performance import sha
from rests import pcm
from stability import local

WIDTH, HEIGHT = 1920, 1080


def validate_clock(clock, count, visible):
    if (
        not clock
        or len(clock) != visible
        or not np.isfinite(clock).all()
        or clock[0] != 0
        or clock[-1] > count - 1
        or (np.diff(clock) < 0).any()
    ):
        raise ValueError("Invalid interpolation clock")


def strength(t, voice):
    # Interpolation tends to lose most detail halfway between source exposures.
    f = t - int(t)
    return float(np.sqrt(4 * f * (1 - f)) * voice)


def guard(levels):
    # Compare only scalar edge statistics across time, never pixels from a different viseme.
    from scipy.ndimage import median_filter

    x = np.asarray(levels, dtype=float)
    target = median_filter(x, size=7, mode="nearest")
    return np.clip(0.79 + 4.5 * (target - x) / np.maximum(target, 0.01), 0.22, 1.0)


def edge_levels(frames, rows):
    import cv2

    levels = []
    for frame, row in zip(frames, rows, strict=True):
        x, y, u, v = row["eyes"]
        reduced = cv2.resize(frame[:HEIGHT], (768, 432), interpolation=cv2.INTER_AREA)
        levels.append(
            local(
                reduced,
                np.hypot(u - x, v - y) * 0.4,
                *(np.array(row["mouth"]) * 0.4),
                0.49,
                0.26,
            )
        )
    return levels


def aligned_band(current, src, flow, grid):
    import cv2

    forward = flow.calc(current, src, None)
    backward = flow.calc(src, current, None)
    coords = grid + forward

    def sample(a):
        return cv2.remap(
            a, coords, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
        )

    error = np.linalg.norm(forward + sample(backward), axis=-1)
    reference = sample(src.astype(np.float32))
    diff = gaussian_filter(abs(reference - current), 1.4)
    # Reject disocclusions, moving teeth and disagreements instead of blending ghost edges.
    confidence = np.exp(-((error / 1.6) ** 2 + (diff / 12) ** 2))
    band = reference - gaussian_filter(reference, 2.25)
    return confidence * band


def recover(base, outer, inner, band, gain):
    y = base.astype(np.float32)
    local = y - gaussian_filter(y, 2.35)
    support = np.clip(gaussian_filter(abs(local), 1.6) / 2.0, 0, 1)
    # A feature must already be visible and have the same polarity in the generated frame.
    consistent = np.where(band * local > 0, band, 0)
    consistent = np.sign(local) * np.minimum(abs(consistent), 1.8 * abs(local))
    # Discard isolated texture and avoid boosting already crisp boundaries.
    activity = gaussian_filter(abs(local), 3.0)
    headroom = np.clip((10 - activity) / 7, 0.24, 1)
    correction = (
        gaussian_filter((local * 0.56 + consistent * 0.94) * support, 0.82) * headroom
    )
    # Limit dark outlines in the mouth. Keep the existing chroma and the lip geometry.
    limit = 10 - 4 * inner
    delta = np.clip(correction, -limit * (1 - 0.38 * inner), limit) * outer * gain
    return y + np.clip(delta, np.minimum(16 - y, 0), np.maximum(235 - y, 0))


def decode(path, fps):
    streams = json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", path]
        )
    )["streams"]
    if len(streams) != 1 or (
        streams[0]["width"],
        streams[0]["height"],
        streams[0]["avg_frame_rate"],
        streams[0]["pix_fmt"],
    ) != (WIDTH, HEIGHT, f"{fps}/1", "yuv420p"):
        raise ValueError("Expected a single silent 1080p yuv420p clip")
    buf = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            path,
            "-fps_mode",
            "passthrough",
            "-pix_fmt",
            "yuv420p",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    return np.frombuffer(buf, np.uint8).reshape(-1, HEIGHT * 3 // 2, WIDTH)


def encoder(dest):
    return [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p",
        "-s",
        "1920x1080",
        "-r",
        "30",
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "9",
        "-movflags",
        "+faststart",
        dest,
    ]


def convert(original, src, dest, tool, record, signal, amount):
    import cv2

    cv2.setNumThreads(3)
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    rows = json.loads(subprocess.check_output([tool.resolve(), src, "--detail"]))
    native = decode(original, 16)
    motion = decode(src, 30)
    clock = record["source_frames"]
    offset = (-record["start_samples"]) % 1600
    validate_clock(clock, len(native), len(range(offset, len(signal), 1600)))
    if (
        len(rows) != len(motion)
        or len(rows) != (len(signal) + 1599) // 1600
        or any(abs(r["time"] - i / 30) > 0.001 for i, r in enumerate(rows))
    ):
        raise ValueError("Mismatched clip or landmark times")
    half_w, half_h = 192, 144
    grid = (
        np.indices((2 * half_h, 2 * half_w), np.float32)[::-1].transpose(1, 2, 0).copy()
    )
    caps = guard(edge_levels(motion, rows))
    gains = []
    previous = b""
    with subprocess.Popen(encoder(dest), stdin=subprocess.PIPE) as pipe:
        for i, (frame, row) in enumerate(zip(motion, rows, strict=True)):
            if i >= len(clock):
                pipe.stdin.write(previous)
                continue
            t = clock[i]
            start = offset + i * 1600
            level = 20 * np.log10(
                max(1e-6, np.sqrt(np.mean(signal[start : start + 1600] ** 2)))
            )
            gain = strength(t, np.clip((level + 42) / 10, 0, 1)) * amount * caps[i]
            gains.append(round(gain, 5))
            if gain > 0:
                x, y = np.rint(row["mouth"]).astype(int)
                left, top = x - half_w, y - half_h
                if left < 0 or top < 0 or x + half_w > WIDTH or y + half_h > HEIGHT:
                    raise ValueError("Incomplete mouth crop")
                roi = np.s_[top : y + half_h, left : x + half_w]
                current = frame[roi].copy()
                outer, inner = masks(row, 1.0, (left, top), current.shape)
                n = int(t)
                f = t - n
                band = (1 - f) * aligned_band(
                    current, native[n][roi].copy(), flow, grid
                ) + f * aligned_band(current, native[n + 1][roi].copy(), flow, grid)
                frame = frame.copy()
                frame[roi] = np.rint(recover(current, outer, inner, band, gain)).astype(
                    np.uint8
                )
            previous = frame.tobytes()
            pipe.stdin.write(previous)
        pipe.stdin.close()
        if pipe.wait():
            raise ValueError("Encoding failed")
    return gains


def run(root, source, output, tool, amount):
    if output.exists():
        raise FileExistsError(output)
    if not 0 < amount <= 1:
        raise ValueError("Strength must be in (0, 1]")
    episode = json.loads((root / "episode.json").read_bytes())
    records = json.loads((root / "interpolation.json").read_bytes())
    if (
        episode["format"]["fps"] != 30
        or episode.get("base_dir")
        or episode.get("audio_dir", "audio") != "audio"
        or episode["timing"].get("lead_in", 0)
        or not records
    ):
        raise ValueError("Expected a standalone interpolation edit")
    start = 0
    results = {}
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "edit"
        (stage / "audio").mkdir(parents=True)
        for scene in episode["scenes"]:
            (uid,) = scene["lines"]
            if (
                not uid.isalnum()
                or uid in results
                or scene["clip"] != uid + ".mp4"
                or scene["in"] != 0
                or scene.get("sync_points")
            ):
                raise ValueError("Expected a baked, single-line shot")
            rec = records[uid]
            src = root / scene["clip"]
            original = source / src.name
            wav = root / "audio" / (uid + ".wav")
            if (
                rec["video"] != sha(src)
                or rec["input"] != sha(original)
                or rec["audio"] != sha(wav)
                or scene["composition_sha256"] != rec["video"]
                or scene["dialogue_audio_sha256"] != rec["audio"]
                or start != rec["start_samples"]
            ):
                raise ValueError("Changed media or speech timing")
            signal = pcm(wav)
            if abs(scene["out"] * 48000 - len(signal)) > 0.01:
                raise ValueError("Changed duration")
            dest = stage / src.name
            gains = convert(original, src, dest, tool, rec, signal, amount)
            (stage / "audio" / wav.name).write_bytes(wav.read_bytes())
            scene["composition_sha256"] = sha(dest)
            results[uid] = {
                "motion": rec["video"],
                "native": rec["input"],
                "video": scene["composition_sha256"],
                "audio": rec["audio"],
                "gains": gains,
                "source_frames": rec["source_frames"],
            }
            start += len(signal)
        if set(results) != set(records):
            raise ValueError("Unmatched shot")
        for stem, data in [("episode", episode), ("definition", results)]:
            (stage / (stem + ".json")).write_text(
                json.dumps(data, ensure_ascii=False, indent=2)
            )
        stage.rename(output)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("tool", type=Path)
    p.add_argument("root", type=Path)
    p.add_argument("--source", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--strength", type=float, default=0.68)
    args = p.parse_args()
    run(args.root, args.source, args.out, args.tool, args.strength)
