"""Flag sections for human lip-sync review. No automatic approval or time shift."""
from array import array
import argparse
import json
import math
from pathlib import Path
from statistics import correlation, StatisticsError
import subprocess
import sys
import wave

SAMPLES = 3000  # 48 kHz at 16 fps
FRAME_MS = 62.5


def compare(voice, mouth):
    # Compare the same audio windows at every offset, without interpolating lost tracks.
    indices = [i for i in range(4, len(voice)-4)
               if all(v is not None for v in mouth[i-4:i+5])]
    report = dict(paired_windows=len(indices), peak_offset_ms=None, peak_r=None, zero_r=None)
    if len(indices) < 12:
        return report
    try:
        scores = {lag: correlation([voice[i] for i in indices], [mouth[i+lag] for i in indices])
                  for lag in range(-4, 5)}
    except StatisticsError:
        return report
    best = max(scores, key=scores.get)
    return dict(report, peak_offset_ms=best*FRAME_MS, peak_r=round(scores[best], 3),
                zero_r=round(scores[0], 3), curve=[round(v, 3) for v in scores.values()])


def review_ranges(frames, sample_count):
    # Heuristic only: four full frames of audible speech with very little visible aperture.
    ranges = []
    start = None
    for i in range(len(frames) + 1):
        if i < len(frames):
            f = frames[i]
            if f["opening"] is not None and f["opening"] < .005 and f["rms_dbfs"] >= -32:
                if start is None:
                    start = i
                continue
        if start is not None:
            end = min(i * SAMPLES, sample_count)
            if end - start * SAMPLES >= 4 * SAMPLES:
                ranges.append(dict(start_ms=start * FRAME_MS, end_ms=end / 48))
            start = None
    return ranges


def audit(rows, samples):
    if not samples or len(samples) > len(rows)*SAMPLES:
        raise ValueError("Video must cover the whole take")
    if any(abs(row["time"] - i/16) > .002 for i, row in enumerate(rows)):
        raise ValueError("Expected an uninterrupted 16 fps shot starting at zero")
    voice, mouth, frames = [], [], []
    for i, row in enumerate(rows):
        pcm = samples[i*SAMPLES:(i+1)*SAMPLES]
        if not pcm:
            break
        rms = math.sqrt(sum(x*x for x in pcm) / len(pcm))
        level = 20 * math.log10(max(1, rms) / 32768)
        opening = row.get("opening") if row["faces"] == 1 else None
        frames.append(dict(ms=i*FRAME_MS, rms_dbfs=round(level, 1), opening=opening))
        voice.append(rms)
        mouth.append(opening)
    return dict(compare(voice, mouth), frames=frames, missing=mouth.count(None),
                review=review_ranges(frames, len(samples)))


def inspect(tool, movie, take):
    with wave.open(str(take)) as src:
        if (src.getframerate(), src.getnchannels(), src.getsampwidth()) != (48000, 1, 2):
            raise ValueError("Expected a mono 48 kHz PCM16 take")
        samples = array("h", src.readframes(src.getnframes()))
    if sys.byteorder != "little":
        samples.byteswap()
    rows = json.loads(subprocess.check_output([tool.resolve(), movie]))
    return audit(rows, samples)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("landmarks", type=Path)
    p.add_argument("movie", type=Path)
    p.add_argument("take", type=Path)
    args = p.parse_args()
    print(json.dumps(inspect(args.landmarks, args.movie, args.take), indent=2))
