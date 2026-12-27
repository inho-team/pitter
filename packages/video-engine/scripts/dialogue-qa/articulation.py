"""Bounded speech detail for reviewed shots of one synthetic actor per line."""

import itertools

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, map_coordinates

from rests import geometry


def validate(episode, plans):
    speakers = {l["id"]: l["speaker"] for l in episode["lines"]}
    scenes = {s["lines"][0]: s for s in episode["scenes"]}
    for line, spec in plans.items():
        if (
            line not in scenes
            or spec["video"] != scenes[line]["composition_sha256"]
            or spec["audio"] != scenes[line]["dialogue_audio_sha256"]
        ):
            raise ValueError("Speech plan belongs to a different take")
        if set(spec) == {"video", "audio"}:
            continue
        if set(spec) != {"video", "audio", "reference", "frame", "coverage"}:
            raise ValueError("Incomplete tooth reference")
        ref = spec["reference"]
        if (
            ref not in plans
            or not speakers[line]
            or speakers[ref] != speakers[line]
            or type(spec["frame"]) is not int
            or spec["frame"] < 0
        ):
            raise ValueError("Choose a frame of the same character")
        for key, weight in spec["coverage"].items():
            if (
                not key.isdecimal()
                or str(int(key)) != key
                or type(weight) not in (int, float)
                or not 0 < weight <= 0.9
            ):
                raise ValueError("Invalid frame or tooth coverage")


def speech_gain(signal, count, points):
    end = len(signal) / 48000
    clock = np.array([[0.0, 0.0], *points, [end, end]])
    if not np.isfinite(clock).all() or (np.diff(clock, axis=0) <= 0).any() or end > count / 16:
        raise ValueError("Invalid audio clock")
    ticks = np.rint(np.interp(np.arange(count + 1) / 16, clock[:, 1], clock[:, 0]) * 48000).astype(int)
    rms = np.array([np.sqrt(np.mean(signal[a:b] ** 2)) if b > a else 0 for a, b in itertools.pairwise(ticks)])
    return np.clip((20 * np.log10(np.maximum(rms, 1e-6)) + 42) / 10, 0, 1)


def masks(row, scale, offset, shape):
    distance, _ = geometry(row)

    def matte(key, sigma):
        vertices = np.asarray(row.get(key, []), dtype=float) * scale
        if vertices.ndim != 2 or vertices.shape[1] != 2 or len(vertices) < 4:
            raise ValueError("Recompile landmarks.swift for lip contours")
        vertices -= offset
        if not np.isfinite(vertices).all() or (vertices < 0).any() or (vertices >= shape[::-1]).any():
            raise ValueError("Clipped lip contour")
        canvas = Image.new("L", shape[::-1])
        ImageDraw.Draw(canvas).polygon([tuple(p) for p in vertices], fill=1)
        return gaussian_filter(np.asarray(canvas, dtype=np.float32), max(1, sigma * distance * scale))

    aperture = np.clip((row["opening"] - 0.006) / 0.012, 0, 1)
    return matte("outer", 0.043), matte("inner", 0.017) * aperture


def luma(rgb):
    return rgb @ np.array([0.299, 0.587, 0.114], np.float32)


def axes(row):
    points = np.asarray(row["inner"])
    x, y = (points - points.mean(axis=0)).T
    return np.arctan2(x @ y, x @ x)


def tooth_detail(original, reference, row, scale, offset, inside):
    # Keep tooth spacing at a fixed scale relative to the eyes. Lip opening controls visibility.
    donor, ref, refscale, origin = reference
    d, _ = geometry(row)
    rd, _ = geometry(ref)
    ratio = refscale * rd / (scale * d)
    angle = axes(ref) - axes(row)
    if abs(angle) > 0.42 or not 0.75 < rd / d < 1.33:
        raise ValueError("Incompatible pose for dental detail")
    x, y = np.asarray(row["mouth"]) * scale - offset
    rx, ry = np.asarray(ref["mouth"]) * refscale - origin
    yy, xx = np.indices(inside.shape)
    sx = rx + ratio * ((xx - x) * np.cos(angle) - (yy - y) * np.sin(angle))
    sy = ry + ratio * ((xx - x) * np.sin(angle) + (yy - y) * np.cos(angle))
    refmask = masks(ref, refscale, origin, donor.shape[:2])[1]
    coords = [sy, sx]
    alpha = map_coordinates(refmask, coords, order=1) * inside
    if alpha.sum() < 1:
        return np.zeros_like(original)
    patch = np.stack(
        [map_coordinates(c, coords, order=1) for c in donor.astype(np.float32).transpose(2, 0, 1)], axis=2
    )
    # Match the local illumination, preserving the reference's interdental contrast.
    shift = np.sum((original - patch) * alpha[:, :, None], axis=(0, 1)) / alpha.sum()
    # Narrow dark seams become conspicuous at 1080p. Reduce their contrast
    # within this frame without mixing in adjacent phonemes.
    soft = gaussian_filter(patch, (1.0, 1.35, 0))
    corrected = 0.28 * patch + 0.72 * soft + np.clip(shift, -38, 38)
    return np.clip(corrected - original, -38, 38) * alpha[:, :, None]


def refine(base, learned, row, scale, offset, gain, reference, coverage):
    if gain <= 0:
        return base
    outer, inside = masks(row, scale, offset, base.shape[:2])
    original = base.astype(np.float32)
    y = luma(original)
    enhanced = luma(learned.astype(np.float32))
    # Suppress isolated generated edges on flat source pixels.
    band = y - gaussian_filter(y, 2.4)
    support = np.clip(gaussian_filter(abs(band), 2) / 2.8, 0, 1)
    residual = enhanced - y
    fine = residual - gaussian_filter(residual, 3.8)
    change = np.clip(fine * 1.04 + band * 0.52, -18, 18) * support * outer * (1 - 0.68 * inside)
    delta = change[:, :, None]
    if coverage and reference is not None and inside.max() > 0.1:
        delta = delta * (1 - coverage * inside[:, :, None]) + coverage * tooth_detail(
            original, reference, row, scale, offset, inside
        )
    return np.clip(np.rint(original + gain * delta), 0, 255).astype(np.uint8)
