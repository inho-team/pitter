"""Compare each silent S2V shot to its reference image and synchronized voice."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import wave
import numpy as np
from timing import audit, FRAME_MS


def patch(img, eyes):
    if not eyes:
        return None
    x, y, right, down = eyes
    dx, dy = right-x, down-y
    if dx < 10:
        return None
    # Eye-line coordinates. Exclude the moving lower face.
    v, u = np.mgrid[-0.43:0.49:36j, -0.36:1.36:64j]
    xx, yy = x + u*dx - v*dy, y + u*dy + v*dx
    i, j = np.floor(xx).astype(int), np.floor(yy).astype(int)
    if i.min() < 0 or i.max()+1 >= img.shape[1] or j.min() < 0 or j.max()+1 >= img.shape[0]:
        return None
    a, b = xx-i, yy-j
    values = ((1-b)*((1-a)*img[j,i]+a*img[j,i+1]) + b*((1-a)*img[j+1,i]+a*img[j+1,i+1]))
    values -= values.mean()
    norm = np.linalg.norm(values)
    return values.ravel()/norm if norm > 1e-6 else None


def similarity(a, b):
    return float(np.dot(a, b)) if a is not None and b is not None else None


def pauses(levels):
    result = []
    start = None
    for i, level in enumerate(levels):
        if level < -42:
            if start is None:
                start = i
        else:
            if start and i-start >= 4:
                result.extend(range(start+1, i-1))
            start = None
    return result


def percentile(values, q):
    values = [v for v in values if v is not None]
    return round(float(np.percentile(values, q)), 5) if values else None


def measure(rows, crops, ref, audio):
    timing = audit(rows, audio)
    frames = timing.pop("frames")
    if len(rows) != len(crops):
        raise ValueError("Inconsistent decode")
    silence = pauses([f["rms_dbfs"] for f in frames])
    matches, motion = [], []
    for i, f in enumerate(frames):
        score = similarity(crops[i], ref)
        matches.append(score)
        if i:
            previous = similarity(crops[i-1], crops[i])
            if previous is not None:
                motion.append(1-previous)
        f.update(reference=round(score, 4) if score is not None else None,
                 width=rows[i].get("width"), hand=rows[i].get("handNearFace"))
    tracked = [i for i, value in enumerate(matches) if value is not None]
    worst = min(tracked, key=matches.__getitem__) if tracked else None
    return dict(timing, reference_p10=percentile(matches, 10), unaligned=matches.count(None),
                reference_median=percentile(matches, 50), change_p95=percentile(motion, 95),
                worst_ms=worst*FRAME_MS if worst is not None else None,
                hand_ms=[f["ms"] for f in frames if f["hand"]],
                pause_opening=percentile([frames[i]["opening"] for i in silence], 50),
                pause_ms=[i*FRAME_MS for i in silence], frames=frames)


def decode(tool, movie):
    size = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
                                    "-show_entries", "stream=width,height", "-of", "csv=p=0", movie])
    if size.strip() not in (b"512,288", b"768,432", b"1920,1080"):
        raise ValueError("Unsupported dialogue dimensions")
    width = int(size.split(b",")[0])
    rows = json.loads(subprocess.check_output([tool.resolve(), movie, "--detail"]))
    raw = subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-i", movie,
                                   "-vf", "scale=512:288", "-pix_fmt", "gray", "-f", "rawvideo", "-"])
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 288, 512)
    if len(frames) != len(rows):
        raise ValueError("Frame count mismatch")
    return rows, [patch(img, [v*512/width for v in row.get("eyes", [])]) for img, row in zip(frames, rows)]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inspect(tool, root, line):
    photo = root / ("C02.jpg" if line == "n04" else "C01.jpg")
    movie, voice = root / (line+".mp4"), root / (line+".wav")
    spec = json.loads((root / (line+".json")).read_bytes())
    receipt = json.loads((root / (line+"-result.json")).read_bytes())
    speech = json.loads((root / (line+"-voice.json")).read_bytes())
    fields = ["kind", "portrait", "speech", "flacSha256", "frames", "motion", "seed", "decode", "steps", "resolution"]
    ordered = {k:spec[k] for k in fields if k in spec}
    request = hashlib.sha256(json.dumps(ordered, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    if (request != receipt["key"] or spec != ordered or sha(photo) != spec["portrait"]
            or sha(movie) != receipt["sha256"] or sha(voice) != speech["sha256"]
            or spec["speech"] != speech["key"] or spec["flacSha256"] != speech["flacSha256"]):
        raise ValueError("Mismatched media or request")
    with wave.open(str(voice)) as f:
        if (f.getnchannels(), f.getframerate(), f.getsampwidth()) != (1, 48000, 2):
            raise ValueError("Expected 48 kHz PCM16 mono")
        audio = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").tolist()
    with TemporaryDirectory() as folder:
        reference = Path(folder) / "ref.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", photo, "-vf", "scale=512:288",
                        "-frames:v", "1", "-c:v", "libx264", "-crf", "1", "-pix_fmt", "yuv420p", reference], check=True)
        _, refs = decode(tool, reference)
    if len(refs) != 1 or refs[0] is None:
        raise ValueError("No clear reference face")
    rows, crops = decode(tool, movie)
    if len(rows) != spec["frames"]:
        raise ValueError("Unexpected shot length")
    result = measure(rows, crops, refs[0], audio)
    return dict(result, line=line, portrait=spec["portrait"], audio=speech["sha256"], video=receipt["sha256"])


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("tool", type=Path)
    p.add_argument("root", type=Path)
    p.add_argument("line", choices=["n03", "n04", "n05"])
    args = p.parse_args()
    print(json.dumps(inspect(args.tool, args.root, args.line), indent=2))
