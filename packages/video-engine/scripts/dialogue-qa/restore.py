"""Restore a tracked dialogue shot before rendering overlays. Preserve the original geometry."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

import articulation
from performance import sha
from rests import check_reference, close_lips, pcm
from rests import weights as rest_weights

MODEL = Path.home() / ".cache/video-engine/restore/realesr-general-x4v3.pth"
DIGEST = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
SIZE = (1920, 1080)


def network(file):
    import torch
    from torch import nn

    if sha(file) != DIGEST:
        raise ValueError("Unexpected Real-ESRGAN general x4v3 weights")
    state = torch.load(file, map_location="cpu", weights_only=True)["params"]
    layers = []
    for i in range(67):
        weight = state[f"body.{i}.weight"]
        if weight.ndim == 1:
            layers.append(nn.PReLU(weight.shape[0]))
        else:
            layers.append(nn.Conv2d(weight.shape[1], weight.shape[0], 3, padding=1))
    body = nn.Sequential(*layers)
    body.load_state_dict({k.removeprefix("body."): v for k, v in state.items()})
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    return body.eval().to(device)


def upscale(model, image):
    import torch
    import torch.nn.functional as F

    x = (
        torch.from_numpy(np.array(image)).permute(2, 0, 1)[None].float().to(next(model.parameters()).device)
        / 255
    )
    with torch.inference_mode():
        residual = F.pixel_shuffle(model(x), 4)
        result = (F.interpolate(x, scale_factor=4, mode="nearest") + residual).clamp(0, 1)
        return Image.fromarray((result[0].permute(1, 2, 0) * 255).round().byte().cpu().numpy())


def center(row):
    if row["faces"] != 1 or not row.get("eyes"):
        raise ValueError("Missing or ambiguous face; review the shot before restoration")
    x1, y1, x2, y2 = row["eyes"]
    d = np.hypot(x2 - x1, y2 - y1)
    if d < 16:
        raise ValueError("Face too small for selective detail")
    return (x1 + x2) / 2, (y1 + y2) / 2 + 0.33 * d, d


def region(rows, width, height):
    # Keep the inference crop stationary. Border padding lies outside the blended oval.
    positions = np.array([center(r) for r in rows])
    x, y, d = positions.T
    left = max(0, int(min(x - 1.6 * d)))
    top = max(0, int(min(y - 1.9 * d)))
    right = min(width, int(max(x + 1.6 * d)) + 1)
    bottom = min(height, int(max(y + 1.9 * d)) + 1)
    return left, top, right - left, bottom - top


def target_box(box, width, height):
    x, y, w, h = box
    sx, sy = SIZE[0] / width, SIZE[1] / height
    return round(x * sx), round(y * sy), round((x + w) * sx), round((y + h) * sy)


def face_mask(row, box, width, height):
    left, top, right, bottom = target_box(box, width, height)
    x, y, d = center(row)
    yy, xx = np.ogrid[top:bottom, left:right]
    r = np.hypot((xx * width / SIZE[0] - x) / (1.3 * d), (yy * height / SIZE[1] - y) / (1.55 * d))
    f = np.clip((1 - r) / 0.38, 0, 1)
    return f * f * (3 - 2 * f)


def protect_lips(mask, row, box, width, height):
    if not row.get("mouth"):
        raise ValueError("Rebuild landmarks.swift to measure mouth position")
    _, _, d = center(row)
    mx, my = row["mouth"]
    left, top, right, bottom = target_box(box, width, height)
    yy, xx = np.ogrid[top:bottom, left:right]
    distance = np.hypot((xx * width / SIZE[0] - mx) / (0.53 * d), (yy * height / SIZE[1] - my) / (0.32 * d))
    f = np.clip((distance - 0.55) / 0.55, 0, 1)
    return mask * (0.26 + 0.74 * f * f * (3 - 2 * f))


def luminance(rgb):
    return 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]


def blend(base, enhanced, mask):
    # Transfer only bounded changes in local contrast, never the network's low frequencies or color.
    difference = (luminance(enhanced) - luminance(base)).astype(np.float32)
    detail = difference - gaussian_filter(difference, 3.0)
    amount = np.rint(np.clip(detail * 0.72, -18, 18) * mask)
    return np.clip(base.astype(np.float32) + amount[:, :, None], 0, 255).astype(np.uint8)


def mouth_contrast(original, mask):
    y = luminance(original).astype(np.float32)
    return np.clip(1.15 * (y - gaussian_filter(y, 2.25)), -9, 9) * mask


def reference_crop(root, spec, plans, tool, model):
    key = spec["reference"]
    if not key.isalnum():
        raise ValueError("Invalid reference line")
    source = root / (key + ".mp4")
    if sha(source) != plans[key]["video"]:
        raise ValueError("Reference changed")
    rows = json.loads(subprocess.check_output([tool.resolve(), source, "--detail"]))
    index = spec["frame"]
    if index >= len(rows) or rows[index]["opening"] < 0.018:
        raise ValueError("Choose a visible dental reference")
    row = rows[index]
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            source,
            "-vf",
            f"select=eq(n\\,{index})",
            "-frames:v",
            "1",
            "-c:v",
            "png",
            "-f",
            "image2pipe",
            "-",
        ]
    )
    from io import BytesIO

    image = Image.open(BytesIO(raw)).convert("RGB")
    scale = SIZE[0] / image.width
    x, y = map(round, row["mouth"])
    crop = image.crop((x - 80, y - 48, x + 80, y + 48))
    size = tuple(round(v * scale) for v in crop.size)
    result = Image.blend(
        crop.resize(size, Image.Resampling.LANCZOS),
        upscale(model, crop).resize(size, Image.Resampling.LANCZOS),
        0.58,
    )
    return np.array(result), row, scale, np.array([x - 80, y - 48]) * scale


def restore_frame(model, frame, box, row, natural=False, gain=0, reference=None, coverage=0):
    x, y, w, h = box
    source = Image.fromarray(frame)
    base = source.resize(SIZE, Image.Resampling.LANCZOS)
    dest = target_box(box, *source.size)
    size = (dest[2] - dest[0], dest[3] - dest[1])
    original = np.asarray(base.crop(dest))
    learned = upscale(model, source.crop((x, y, x + w, y + h))).resize(size, Image.Resampling.LANCZOS)
    mask = face_mask(row, box, *source.size)
    protected = protect_lips(mask, row, box, *source.size)
    edited = blend(original, np.asarray(learned), protected * 0.73 if natural else protected)
    if natural:
        # Local contrast from the source instead of stronger learned mouth texture.
        amount = mouth_contrast(original, (mask - protected) / 0.74)
        edited = np.clip(edited.astype(np.float32) + np.rint(amount[:, :, None]), 0, 255).astype(np.uint8)
    if gain:
        scale = SIZE[0] / source.width
        mx, my = np.rint(np.array(row["mouth"]) * scale - dest[:2]).astype(int)
        radius = round(center(row)[2] * scale * 0.79)
        x0, y0 = max(mx - radius, 0), max(my - radius, 0)
        roi = np.s_[y0 : my + radius, x0 : mx + radius]
        edited[roi] = articulation.refine(
            edited[roi],
            np.asarray(learned)[roi],
            row,
            scale,
            np.array(dest[:2]) + [x0, y0],
            gain,
            reference,
            coverage,
        )
    base.paste(Image.fromarray(edited), dest)
    return base


def convert(
    source, dest, model, tool, *, rest=None, wav=None, points=(), natural=False, speech=None, reference=None
):
    rows = json.loads(subprocess.check_output([tool.resolve(), source, "--detail"]))
    info = json.loads(
        subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", source])
    )["streams"]
    if len(info) != 1 or info[0]["avg_frame_rate"] != "16/1" or not 17 <= len(rows) <= 81:
        raise ValueError("Expected a single silent S2V shot")
    width, height = info[0]["width"], info[0]["height"]
    if (width, height) not in ((768, 432), (512, 288)) or any(
        abs(r["time"] - i / 16) > 0.002 for i, r in enumerate(rows)
    ):
        raise ValueError("Incompatible shot size or clock")
    box = region(rows, width, height)
    raw = subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", source, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    )
    frames = np.frombuffer(raw, np.uint8).reshape(len(rows), height, width, 3)
    record = {"original": sha(source), "frames": len(rows), "box": box, "weights": DIGEST}
    if natural:
        record["natural"] = True
    if rest is not None:
        k = check_reference(rows, rest, record["original"], sha(wav))
        amounts = rest_weights(pcm(wav), len(rows), points)
        if not any(amounts):
            raise ValueError("No sufficiently long quiet intervals")
        record["rest"] = {"reference": rest, "amounts": amounts.tolist(), "sync_points": points}
    gains = np.zeros(len(rows))
    coverage = {}
    if speech:
        coverage = speech.get("coverage", {})
        if any(int(k) >= len(rows) for k in coverage):
            raise ValueError("Missing target frame")
        gains = articulation.speech_gain(pcm(wav), len(rows), points)
        if rest is not None:
            gains[amounts > 0] = 0
        record["speech"] = {"plan": speech, "gain": gains.tolist(), "sync_points": points}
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
        "16",
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "13",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        dest,
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i, (img, row) in enumerate(zip(frames, rows, strict=True)):
            if rest is not None:
                img = close_lips(img, row, frames[k], rows[k], amounts[i])
            encoder.stdin.write(
                restore_frame(
                    model, img, box, row, natural, gains[i], reference, coverage.get(str(i), 0)
                ).tobytes()
            )
        encoder.stdin.close()
        if encoder.wait():
            raise ValueError("Failed to encode restored clip")
    record["video"] = sha(dest)
    return record


def run(root, output, tool, weights, rests=None, natural=(), plans=None):
    if output.exists():
        raise FileExistsError(output)
    episode = json.loads((root / "episode.json").read_bytes())
    if episode.get("audio_dir", "audio") != "audio" or episode.get("base_dir") or not episode["scenes"]:
        raise ValueError("Expected a standalone rain dialogue edit")
    references = {} if rests is None else dict(rests)
    plans = {} if plans is None else plans
    articulation.validate(episode, plans)
    natural = set(natural)
    model = network(weights)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "edit"
        (stage / "audio").mkdir(parents=True)
        report = {}
        for scene in episode["scenes"]:
            (uid,) = scene["lines"]
            if not uid.isalnum() or scene["clip"] != uid + ".mp4" or uid in report:
                raise ValueError("Expected distinct, single-line dialogue clips")
            source = root / scene["clip"]
            wav = root / "audio" / (uid + ".wav")
            if sha(source) != scene["composition_sha256"] or sha(wav) != scene["dialogue_audio_sha256"]:
                raise ValueError("Assemble the original verified takes first")
            spec = plans.get(uid, {})
            reference = reference_crop(root, spec, plans, tool, model) if "reference" in spec else None
            report[uid] = convert(
                source,
                stage / source.name,
                model,
                tool,
                rest=references.pop(uid, None),
                natural=uid in natural,
                speech=spec,
                reference=reference,
                wav=wav,
                points=scene.get("sync_points", []),
            )
            if (
                report[uid]["original"] != scene["composition_sha256"]
                or sha(source) != report[uid]["original"]
            ):
                raise ValueError("Input changed")
            scene["composition_sha256"] = report[uid]["video"]
            (stage / "audio" / wav.name).write_bytes(wav.read_bytes())
        if natural - set(report):
            raise ValueError("Unknown natural detail line")
        if references:
            raise ValueError("Unmatched rest reference")
        for name, data in [("episode", episode), ("restoration", report)]:
            (stage / (name + ".json")).write_text(json.dumps(data, ensure_ascii=False, indent=2))
        stage.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tool", type=Path)
    parser.add_argument("root", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--model", type=Path, default=MODEL)
    parser.add_argument("--rests", type=Path, help="Reviewed same-take closed lip frames keyed by line")
    parser.add_argument(
        "--natural",
        action="append",
        default=[],
        help="Line to use softer learned detail and native lip contrast",
    )
    parser.add_argument("--articulation", type=Path, help="Reviewed speech detail plan")
    args = parser.parse_args()
    run(
        args.root,
        args.out,
        args.tool,
        args.model,
        json.loads(args.rests.read_bytes()) if args.rests else None,
        args.natural,
        json.loads(args.articulation.read_bytes()) if args.articulation else None,
    )
