"""Suggest small local playback corrections. Only a reviewed sync file is used for assembly."""

import argparse
import itertools
import json
from pathlib import Path

import numpy as np


def targets(report, voice):
    output = []
    for v in voice["events"]:
        if v["shape"] is None or not v["top"] or v["posterior"] < 0.55:
            continue
        # The contact for a stop precedes the release. A coda or a nasal may sustain contact.
        t = v["ms"] - (55 if v["jamo"] in "ᄇᄈᄑ" else 0)
        if 25 <= t < voice["seconds"] * 1000 - 25:
            output.append({"ms": t, "shape": v["shape"], "jamo": v["jamo"], "weight": v["posterior"]})
    for ms in report["pause_ms"]:
        output.append({"ms": ms, "shape": "close", "jamo": "pause", "weight": 0.28})
    return sorted(output, key=lambda e: e["ms"])


def reward(frames, kind, t):
    # Integrate over half a delivery frame either side of a target to avoid boundary wins.
    half = 500 / 30
    return 0.5 * sample(frames, kind, t) + 0.25 * (
        sample(frames, kind, t - half) + sample(frames, kind, t + half)
    )


def sample(frames, kind, t):
    # Time is a source frame's presentation interval, not a rounded frame number.
    i = np.clip(np.floor(np.asarray(t) / 62.5).astype(int), 0, len(frames) - 1)
    area = np.array([f["opening"] for f in frames])[i]
    width = np.array([f["width"] for f in frames])[i]
    if kind == "close":
        return 1.5 * np.clip(1 - area / 0.022, 0, 1)
    if kind == "open":
        return np.clip(area / 0.042, 0, 1)
    if kind == "round":
        return np.clip((0.39 - width) / 0.14, 0, 1) * np.clip(area / 0.014, 0, 1)
    if kind == "spread":
        return np.clip((width - 0.24) / 0.15, 0, 1) * np.clip(area / 0.013, 0, 1)
    raise ValueError("Unsupported mouth shape")


def path(frames, events, end):
    # Evaluate every candidate segment on the same events. The identity path is always possible.
    knots = np.linspace(0, end, max(1, round(end / 170)) + 1)
    offsets = np.arange(-120, 121, 10)
    score = np.where(offsets == 0, 0.0, -np.inf)
    history = []
    for left, right in itertools.pairwise(knots):
        dt = right - left
        rate = 1 + (offsets[None, :] - offsets[:, None]) / dt
        valid = (rate >= 0.68) & (rate <= 1.48)
        values = score[:, None] - 0.45 * (rate - 1) ** 2 - 0.05 * (offsets[None, :] / 120) ** 2
        for e in events:
            if left <= e["ms"] < right:
                t = left + offsets[:, None] + (e["ms"] - left) * rate
                values += e["weight"] * reward(frames, e["shape"], t)
        values[~valid] = -np.inf
        history.append(values.argmax(axis=0))
        score = values.max(axis=0)
    pos = len(offsets) // 2
    chosen = [0]
    for h in reversed(history):
        pos = h[pos]
        chosen.append(int(offsets[pos]))
    chosen.reverse()
    return [
        [round(t / 1000, 6), round((t + chosen[i]) / 1000, 6)]
        for i, t in enumerate(knots)
        if 0 < i < len(knots) - 1 and any(chosen[i - 1 : i + 2])
    ]


def plan(report, voice, review=None):
    frames = report["frames"]
    if report["audio"] != voice["audio"] or report["missing"] or not frames:
        raise ValueError("Stale audio or missing face track")
    if any(
        f.get("width") is None or f.get("opening") is None or f["ms"] != i * 62.5
        for i, f in enumerate(frames)
    ):
        raise ValueError("Expected unbroken 16 fps measurements")
    end = voice["seconds"] * 1000
    if not 0 < end <= 5062.5 or len(frames) != max(17, 1 + 4 * int(np.ceil((end / 62.5 - 1) / 4))):
        raise ValueError("Voice duration and tracking span differ")
    events = targets(report, voice)
    if review is not None:
        contacts = review["contacts_ms"]
        if (
            review["audio"] != voice["audio"]
            or not isinstance(contacts, list)
            or any(type(t) not in (float, int) or not 0 < t < end for t in contacts)
            or contacts != sorted(set(contacts))
        ):
            raise ValueError("Expected distinct, ordered contact times for this WAV")
        events.extend({"ms": t, "shape": "close", "jamo": "review", "weight": 1.0} for t in contacts)
        events.sort(key=lambda e: e["ms"])
    points = path(frames, events, end)
    mapping = np.array([[0.0, 0.0], *points, [end / 1000, end / 1000]]) * 1000
    total = sum(e["weight"] for e in events)
    before, after = 0.0, 0.0
    for e in events:
        t = e["ms"]
        mapped = float(np.interp(t, mapping[:, 0], mapping[:, 1]))
        e["source_ms"] = round(mapped, 1)
        for field, ms in (("before", t), ("after", mapped)):
            e[field] = round(float(reward(frames, e["shape"], ms)), 4)
        before += e["weight"] * e["before"]
        after += e["weight"] * e["after"]
    sync = {"video": report["video"], "audio": report["audio"], "points": points}
    return {
        "sync": sync,
        "events": events,
        "before": round(before / total, 4) if total else None,
        "after": round(after / total, 4) if total else None,
        "uncertain": [e for e in voice["events"] if e["shape"] and (not e["top"] or e["posterior"] < 0.55)],
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("readings", type=Path)
    p.add_argument("measurements", type=Path, nargs="+")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--contacts", type=Path, help="Additional reviewed lip contacts by line and WAV hash")
    args = p.parse_args()
    reviews = json.loads(args.contacts.read_bytes()) if args.contacts else {}
    readings = json.loads(args.readings.read_bytes())
    results = {}
    for measurement in args.measurements:
        report = json.loads(measurement.read_bytes())
        line = report["line"]
        if line in results:
            raise ValueError("Choose one take per line")
        results[line] = plan(report, readings[line], reviews.pop(line, None))
    if reviews:
        raise ValueError("Contacts for unknown take")
    with args.out.open("x", encoding="utf8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
