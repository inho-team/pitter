"""Optional same-shot lip cleanup for long, quiet intervals of a single synthetic performance."""

import itertools
import wave

import numpy as np
from scipy.ndimage import map_coordinates


def pcm(wav):
    with wave.open(str(wav)) as f:
        if f.getparams()[:3] != (1, 2, 48000):
            raise ValueError("Expected mono 48 kHz PCM16")
        return np.frombuffer(f.readframes(f.getnframes()), "<i2") / 32768.0


def weights(signal, count, points):
    # Invert the actual picture clock before checking the corresponding audio.
    end = len(signal) / 48000
    mapping = np.array([[0.0, 0.0], *points, [end, end]])
    if (
        not np.isfinite(mapping).all()
        or (np.diff(mapping, axis=0) <= 0).any()
        or end > count / 16
        or end <= 0
    ):
        raise ValueError("Invalid timing for pause cleanup")
    times = np.arange(count + 1) / 16
    samples = np.rint(np.interp(times, mapping[:, 1], mapping[:, 0]) * 48000).astype(int)
    quiet = []
    for i, (a, b) in enumerate(itertools.pairwise(samples)):
        quiet.append(times[i + 1] <= end and b > a and np.mean(signal[a:b] ** 2) < 10 ** (-42 / 10))
    result = np.zeros(count)
    transitions = np.diff(np.r_[0, quiet, 0])
    for start, stop in zip(np.flatnonzero(transitions == 1), np.flatnonzero(transitions == -1), strict=True):
        if stop - start < 4 or samples[stop] - samples[start] < 12000:
            continue
        for i in range(start, stop):
            result[i] = min(1.0, (i - start + 1) / 2, (stop - i) / 2)
    return result


def geometry(row):
    if (
        row["faces"] != 1
        or row.get("handNearFace") is not False
        or not row.get("mouth")
        or not row.get("eyes")
    ):
        raise ValueError("Occluded or ambiguous lip track")
    a, b, c, d = row["eyes"]
    scale = np.hypot(c - a, d - b)
    if scale < 20:
        raise ValueError("Face too small")
    return scale, np.arctan2(d - b, c - a)


def check_reference(rows, spec, video, audio):
    k = spec["frame"]
    if (
        spec["video"] != video
        or spec["audio"] != audio
        or type(k) is not int
        or not 0 <= k < len(rows)
        or not 0 <= rows[k].get("opening", 1) < 0.008
    ):
        raise ValueError("Choose a reviewed closed frame from this exact take")
    geometry(rows[k])
    return k


def close_lips(img, row, donor, ref, amount):
    if not amount:
        return img
    scale, theta = geometry(row)
    other, angle = geometry(ref)
    if abs(theta - angle) > 0.21 or not 0.86 < scale / other < 1.16:
        raise ValueError("Choose a closer pose for the rest")
    x, y = row["mouth"]
    mx, my = ref["mouth"]
    radius = int(np.ceil(0.65 * scale))
    left, top = round(x) - radius, round(y) - radius
    if min(left, top) < 0 or left + 2 * radius > img.shape[1] or top + 2 * radius > img.shape[0]:
        raise ValueError("Mouth outside frame")
    yy, xx = np.mgrid[top : top + 2 * radius, left : left + 2 * radius]
    dx, dy = (xx - x) / scale, (yy - y) / scale
    u = np.cos(theta) * dx + np.sin(theta) * dy
    v = np.cos(theta) * dy - np.sin(theta) * dx
    distance = np.hypot(u / 0.61, v / 0.285)
    sx = mx + other * (np.cos(angle) * u - np.sin(angle) * v)
    sy = my + other * (np.sin(angle) * u + np.cos(angle) * v)
    zone = distance < 1
    if (
        sx[zone].min() < 0
        or sx[zone].max() > img.shape[1] - 1
        or sy[zone].min() < 0
        or sy[zone].max() > img.shape[0] - 1
    ):
        raise ValueError("Incomplete lip reference")
    patch = np.stack(
        [map_coordinates(c, [sy, sx], order=1, output=np.float32) for c in donor.transpose(2, 0, 1)], axis=-1
    )
    result = img.copy()
    dest = result[top : top + 2 * radius, left : left + 2 * radius]
    rim = (distance > 0.86) & zone
    correction = np.clip(np.median(dest[rim] - patch[rim], axis=0), -12, 12)
    f = np.clip((1 - distance) / 0.33, 0, 1)
    mask = (amount * f * f * (3 - 2 * f))[:, :, None]
    dest[:] = np.clip(np.rint(dest + (patch + correction - dest) * mask), 0, 255)
    return result
