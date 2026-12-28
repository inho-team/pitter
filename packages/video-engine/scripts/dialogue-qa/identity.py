"""Actor-specific dental references and bounded lip easing on a defined edit."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from articulation import axes, masks
from definition import decode, encoder
from performance import sha
from rests import geometry, pcm


def validate(plan, actors, counts):
    for actor, spec in plan.items():
        uid, i = spec["reference"]
        if (
            not actor
            or actors.get(uid) != actor
            or type(i) != int
            or not 0 <= i < counts[uid]
        ):
            raise ValueError("Invalid character reference")
        for key, ranges in spec["shots"].items():
            if actors.get(key) != actor:
                raise ValueError("Cross-character reference")
            last = -1
            for a, b in ranges:
                if type(a) != int or type(b) != int or not last < a <= b < counts[key]:
                    raise ValueError("Invalid visible tooth span")
                last = b


def coverage(ranges, openings):
    w = np.zeros(len(openings))
    for a, b in ranges:
        idx = np.arange(a, b + 1)
        left = (idx - a + 1) / 3 if a else 1
        right = (b - idx + 1) / 3 if b < len(w) - 1 else 1
        w[idx] = np.minimum(1, np.minimum(left, right))
    return w * np.clip((np.asarray(openings) - 0.012) / 0.012, 0, 1)


def adjustments(height, voice):
    # Move each lip at most 1.6 px toward the local trajectory. Never open a closure.
    h = np.asarray(height)
    move = np.zeros(len(h))
    move[1:-1] = np.diff(h, 2) * 0.105
    return np.clip(move, -1.6, 1.6) * np.clip((h - 3) / 6, 0, 1) * voice


def crop(row):
    x, y = np.rint(row["mouth"]).astype(int)
    if not 160 <= x <= 1760 or not 112 <= y <= 968:
        raise ValueError("Incomplete mouth crop")
    return np.s_[y - 112 : y + 112, x - 160 : x + 160], (x - 160, y - 112)


def process(frame, row, donor, weight, move):
    import cv2

    roi, origin = crop(row)
    src = frame[roi].astype(np.float32)
    outer, inside = masks(row, 1, origin, src.shape)
    scale, _ = geometry(row)
    angle = axes(row)
    y, x = np.indices(src.shape, np.float32)
    cx, cy = np.array(row["mouth"]) - origin
    along = (x - cx) * np.cos(angle) + (y - cy) * np.sin(angle)
    normal = (y - cy) * np.cos(angle) - (x - cx) * np.sin(angle)

    def sample(img, u, v):
        return cv2.remap(
            img,
            u.astype(np.float32),
            v.astype(np.float32),
            cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_REPLICATE,
        )

    if weight:
        ref, patch, mask, center = donor
        ratio = geometry(ref)[0] / scale
        theta = axes(ref)
        if not 0.75 < ratio < 1.33 or abs(theta - angle) > 0.45:
            raise ValueError("Incompatible dental pose")
        u = center[0] + ratio * (along * np.cos(theta) - normal * np.sin(theta))
        v = center[1] + ratio * (along * np.sin(theta) + normal * np.cos(theta))
        aligned = sample(patch, u, v)
        # Hide the reference behind both lip contours, including during fast closures.
        alpha = inside * np.clip(sample(mask, u, v), 0, 1)
        if alpha.sum() > 1:
            shift = np.sum((src - aligned) * alpha) / alpha.sum()
            target = gaussian_filter(aligned, 0.65) + np.clip(shift, -26, 26)
            src += weight * alpha * np.clip(target - src, -30, 36)
    if move:
        offset = (
            outer
            * move
            * np.tanh(normal / 6)
            * np.exp(-((along / (0.37 * scale)) ** 4))
        )
        src = sample(src, x + offset * np.sin(angle), y - offset * np.cos(angle))
    out = frame.copy()
    out[roi] = np.clip(np.rint(src), 0, 255).astype(np.uint8)
    return out


def run(root, tool, review, out):
    if out.exists():
        raise FileExistsError(out)
    episode = json.loads((root / "episode.json").read_text())
    records = json.loads((root / "definition.json").read_text())
    actors = {line["id"]: line["speaker"] for line in episode["lines"]}
    plan = review["actors"]
    counts = {k: len(r["gains"]) for k, r in records.items()}
    if (
        review["episode"] != sha(root / "episode.json")
        or set(actors) != set(records)
        or set(actors.values()) != set(plan)
    ):
        raise ValueError("Review belongs to another edit")
    validate(plan, actors, counts)
    rows = {}
    donors = {}
    for scene in episode["scenes"]:
        (uid,) = scene["lines"]
        clip = root / scene["clip"]
        rec = records[uid]
        if (
            not uid.isalnum()
            or uid in rows
            or scene["clip"] != uid + ".mp4"
            or sha(clip) != rec["video"]
            or rec["video"] != scene["composition_sha256"]
            or sha(root / "audio" / (uid + ".wav")) != rec["audio"]
            or rec["audio"] != scene["dialogue_audio_sha256"]
        ):
            raise ValueError("Changed take")
        track = json.loads(subprocess.check_output([tool.resolve(), clip, "--detail"]))
        rows[uid] = track
        for i, r in enumerate(track):
            geometry(r)
            if abs(r["time"] - i / 30) > 0.001:
                raise ValueError("Unexpected landmark clock")
        actor = actors[uid]
        key, index = plan[actor]["reference"]
        if key == uid:
            ref = track[index]
            if ref["opening"] < 0.024:
                raise ValueError("Covered reference teeth")
            roi, origin = crop(ref)
            patch = decode(clip, 30)[index][roi].astype(np.float32)
            mask = masks(ref, 1, origin, patch.shape)[1]
            donors[actor] = ref, patch, mask, np.array(ref["mouth"]) - origin
    if set(rows) != set(records):
        raise ValueError("Missing shot")
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "edit"
        (stage / "audio").mkdir(parents=True)
        report = {}
        start = 0
        for scene in episode["scenes"]:
            (uid,) = scene["lines"]
            actor = actors[uid]
            spec = plan[actor]
            dest = stage / scene["clip"]
            frames = decode(root / dest.name, 30)
            wav = root / "audio" / (uid + ".wav")
            signal = pcm(wav)
            offset = (-start) % 1600
            ticks = range(offset, len(signal), 1600)
            n = len(ticks)
            if (
                n != counts[uid]
                or len(rows[uid]) != len(frames)
                or len(frames) not in (n, n + 1)
                or not n
            ):
                raise ValueError("Shot length mismatch")
            start += len(signal)
            track = rows[uid][:n]
            openings = [r["opening"] for r in track]
            weights = coverage(spec["shots"].get(uid, []), openings) * 0.83
            if spec["reference"][0] == uid:
                weights[spec["reference"][1]] = 0
            rms = np.array([np.sqrt(np.mean(signal[i : i + 1600] ** 2)) for i in ticks])
            voice = np.clip((20 * np.log10(np.maximum(1e-6, rms)) + 42) / 10, 0, 1)
            moves = adjustments(np.array(openings) * 400, voice)
            moves[np.array(openings) <= 0.008] = 0
            with subprocess.Popen(encoder(dest), stdin=subprocess.PIPE) as pipe:
                for i, frame in enumerate(frames):
                    if i < n:
                        if weights[i] or moves[i]:
                            frame = process(
                                frame, track[i], donors[actor], weights[i], moves[i]
                            )
                        data = frame.tobytes()
                    pipe.stdin.write(data)
                pipe.stdin.close()
                if pipe.wait():
                    raise ValueError("Encoding failed")
            (stage / "audio" / wav.name).write_bytes(wav.read_bytes())
            scene["composition_sha256"] = sha(dest)
            report[uid] = {
                "video": scene["composition_sha256"],
                "weights": weights.tolist(),
                "motion": moves.tolist(),
            }
        (stage / "identity.json").write_text(
            json.dumps({"review": review, "shots": report}, indent=2)
        )
        (stage / "episode.json").write_text(
            json.dumps(episode, ensure_ascii=False, indent=2)
        )
        stage.rename(out)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for key in ["root", "tool", "review", "out"]:
        p.add_argument(key, type=Path)
    args = p.parse_args()
    run(args.root, args.tool, json.loads(args.review.read_text()), args.out)
