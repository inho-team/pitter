"""Compare contrast and mouth tracking for a matched pair of source and restored shots."""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy.ndimage import gaussian_filter

from performance import decode, sha
from restore import face_mask, region, target_box


def stats(plain, after, edge, enhanced):
    if len(plain) != len(after) or not len(plain) or len(plain) != len(edge) or len(edge) != len(enhanced):
        raise ValueError("Different frame count")
    change, width = [], []
    for row, other in zip(plain, after):
        if abs(row["time"] - other["time"]) > 0.001 or row["faces"] != 1 or other["faces"] != 1:
            raise ValueError("Unpaired face measurements")
        change.append(abs(row["opening"] - other["opening"]))
        width.append(abs(row["width"] - other["width"]))
    return {
        "frames": len(plain),
        "opening_delta_p95": round(float(np.percentile(change, 95)), 5),
        "width_delta_p95": round(float(np.percentile(width, 95)), 5),
        "detail_before": round(float(np.median(edge)), 3),
        "detail_after": round(float(np.median(enhanced)), 3),
        "high_frequency_ratio": round(float(np.median(enhanced) / max(0.001, np.median(edge))), 3),
        "worst_frame": int(np.argmax(change)),
        "max_opening_delta": round(max(change), 5),
    }


def energy(path, rows):
    box = region(rows, 512, 288)
    x, y, r, b = target_box(box, 512, 288)
    w, h = r - x, b - y
    filters = f"scale=1920:1080:flags=lanczos,format=gray,crop={w}:{h}:{x}:{y}"
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            path,
            "-vf",
            filters,
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(len(rows), h, w)
    levels = []
    for img, row in zip(frames, rows):
        mask = face_mask(row, box, 512, 288) > 0.95
        img = img.astype(np.float32)
        detail = img - gaussian_filter(img, 1.2)
        levels.append(np.sqrt(np.mean(detail[mask] ** 2)))
    return levels


def check(tool, source, restored, record):
    if record["original"] != sha(source) or record["video"] != sha(restored):
        raise ValueError("Changed source or restoration")
    traces = []
    with TemporaryDirectory() as folder:
        for i, path in enumerate((source, restored)):
            reduced = Path(folder) / f"{i}.mp4"
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-i",
                    path,
                    "-vf",
                    "scale=512:288",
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
            traces.append(decode(tool, reduced)[0])
    return stats(*traces, energy(source, traces[0]), energy(restored, traces[0]))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("tool", type=Path)
    p.add_argument("source", type=Path)
    p.add_argument("restored", type=Path)
    args = p.parse_args()
    records = json.loads((args.restored / "restoration.json").read_bytes())
    result = {}
    for uid, record in records.items():
        if not uid.isalnum():
            raise ValueError("Invalid line ID")
        name = uid + ".mp4"
        result[uid] = check(args.tool, args.source / name, args.restored / name, record)
    print(json.dumps(result, indent=2))
