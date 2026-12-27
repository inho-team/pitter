"""Compare focus during a selected interval and lip opening in each pause on matched edits."""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy.ndimage import gaussian_filter

from performance import sha


def acuity(crop):
    """Fine edge energy relative to broader edges, invariant to uniform contrast changes."""
    x = crop.astype(np.float32)
    fine = gaussian_filter(x, 0.6)
    broad = gaussian_filter(x, 2.5)
    energy = np.mean((fine - broad) ** 2)
    if energy < 1e-4:
        raise ValueError("Insufficient contrast to check focus")
    return round(float(np.sqrt(np.mean((x - fine) ** 2) / energy)), 5)


def local(img, d, cx, cy, w, h):
    left, top, right, bottom = np.rint([cx - w * d, cy - h * d, cx + w * d, cy + h * d]).astype(int)
    if left < 0 or top < 0 or right > img.shape[1] or bottom > img.shape[0]:
        raise ValueError("Incomplete face region")
    return acuity(img[top:bottom, left:right])


def focus_trace(rows, images, fps):
    if not rows or len(rows) != len(images):
        raise ValueError("Incomplete track")
    trace = []
    prev = None
    for i, (row, img) in enumerate(zip(rows, images, strict=True)):
        if (
            row["faces"] != 1
            or not row.get("mouth")
            or not row.get("eyes")
            or abs(row["time"] - i / fps) > 0.002
        ):
            raise ValueError(f"Check face and frame clock at frame {i}")
        x, y, r, b = row["eyes"]
        d = np.hypot(r - x, b - y)
        if d < 16:
            raise ValueError("Face too small")

        center = np.array([(x + r) / 2, (y + b) / 2])
        shift = None if prev is None else round(float(np.linalg.norm(center - prev) / d), 5)
        prev = center
        trace.append(
            {
                "frame": i,
                "eye_shift": shift,
                "eyes": (local(img, d, x, y, 0.32, 0.2) + local(img, d, r, b, 0.32, 0.2)) / 2,
                "mouth": local(img, d, *row["mouth"], 0.49, 0.26),
            }
        )
    return trace


def pause_runs(shot):
    by_time = {round(f["ms"]): f["opening"] for f in shot["trace"]}
    runs = []
    for t in shot["quiet_ms"]:
        if by_time.get(t) is None:
            raise ValueError("Untracked quiet frame")
        if not runs or t - runs[-1][-1] > 34:
            runs.append([])
        runs[-1].append(t)
    return [
        {
            "start_ms": run[0],
            "end_ms": run[-1],
            "frames": len(run),
            "median": round(float(np.median([by_time[t] for t in run])), 5),
            "peak": max(by_time[t] for t in run),
        }
        for run in runs
    ]


def measure(folder, tool, start, end):
    movie = folder / "out.mp4"
    cut = json.loads((folder / "qa.json").read_bytes())
    if (
        sha(movie) != cut["movie"]
        or sha(folder / "out.mix.wav") != cut["mix"]
        or sha(folder / "out.srt") != cut["captions"]
    ):
        raise ValueError("Rerun cut.py for the current movie")
    with TemporaryDirectory() as tmp:
        reduced = Path(tmp) / "analysis.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                movie,
                "-an",
                "-vf",
                "scale=768:432",
                "-c:v",
                "libx264",
                "-crf",
                "1",
                "-fps_mode",
                "passthrough",
                reduced,
            ],
            check=True,
        )
        rows = json.loads(subprocess.check_output([tool.resolve(), reduced, "--detail"]))
        raw = subprocess.check_output(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                reduced,
                "-pix_fmt",
                "gray",
                "-fps_mode",
                "passthrough",
                "-f",
                "rawvideo",
                "-",
            ]
        )
    images = np.frombuffer(raw, np.uint8).reshape(-1, 432, 768)
    if not 0 <= start < end <= len(rows) / 30 or len(rows) != sum(s["frames"] for s in cut["shots"].values()):
        raise ValueError("Invalid interval or frame count")
    trace = focus_trace(rows, images, 30)
    window = [f for f in trace if start <= f["frame"] / 30 < end]
    if not window:
        raise ValueError("No frames in selected interval")
    summary = {}
    for key in ("eyes", "mouth", "eye_shift"):
        values = [f[key] for f in window if f[key] is not None]
        if values:
            summary[key] = {
                "median": round(float(np.median(values)), 5),
                "min": min(values),
                "max": max(values),
            }
    return {
        "movie": cut["movie"],
        "mix": cut["mix"],
        "captions": cut["captions"],
        "window": window,
        "summary": summary,
        "pauses": {k: pause_runs(s) for k, s in cut["shots"].items()},
    }


def compare(before, after):
    if before["mix"] != after["mix"] or before["captions"] != after["captions"]:
        raise ValueError("Different audio or captions")
    if [f["frame"] for f in before["window"]] != [f["frame"] for f in after["window"]]:
        raise ValueError("Unmatched window")

    def spans(result):
        return {
            k: [(p["start_ms"], p["end_ms"], p["frames"]) for p in runs]
            for k, runs in result["pauses"].items()
        }

    if spans(before) != spans(after):
        raise ValueError("Unmatched pauses")
    return {"before": before, "after": after}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tool", type=Path)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--window", type=float, nargs=2, required=True)
    args = parser.parse_args()
    print(
        json.dumps(
            compare(*(measure(folder, args.tool, *args.window) for folder in (args.before, args.after))),
            indent=2,
        )
    )
