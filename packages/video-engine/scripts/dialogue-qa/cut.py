"""Score pause timing and shot continuity on the rendered 30 fps rain dialogue cut."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import subprocess
import wave
import numpy as np
from performance import decode, percentile, similarity, sha


def cadence(trace):
    """Adjacent changes within a shot. Never bridge a missing or quiet frame."""
    steps, acceleration = [], []
    prev = delta = None
    for frame in trace:
        value = frame["opening"]
        if value is None or frame["dbfs"] < -32:
            prev = delta = None
            continue
        if prev is not None:
            step = value - prev
            steps.append(abs(step))
            if delta is not None:
                acceleration.append(abs(step - delta))
            delta = step
        prev = value
    return {
        "voiced_pairs": len(steps),
        "near_holds": sum(v <= 0.0005 for v in steps),
        "step_p95": percentile(steps, 95),
        "acceleration_p95": percentile(acceleration, 95),
    }


def analyze(rows, crops, signal, spans):
    if len(rows) != len(crops) or len(rows) != (len(signal)+1599)//1600:
        raise ValueError("Expected a complete 30 fps render")
    if any(abs(row["time"] - i/30) > .002 for i, row in enumerate(rows)):
        raise ValueError("Unexpected frame clock")
    results = {}
    shots = {}
    for uid, start, end in spans:
        indices = [i for i in range(len(rows)) if start <= i/30 < end]
        if not indices:
            raise ValueError("Empty shot")
        shots[uid] = [crops[i] for i in indices if crops[i] is not None]
        openings = [rows[i].get("opening") for i in indices]
        changes = [similarity(crops[i-1], crops[i]) for i in indices[1:]]
        silent, active = [], []
        quiet_ms = []
        levels = []
        for i in indices:
            data = signal[i*1600:(i+1)*1600]
            levels.append(float(np.sqrt(np.mean(data**2))))
        for j, opening in enumerate(openings):
            if opening is None:
                continue
            # Only sustained quiet, away from the first/last three frames.
            if 3 <= j < len(indices)-3 and max(levels[j-3:j+4]) < 10**(-42/20):
                silent.append(opening)
                quiet_ms.append(round(1000*(indices[j]/30-start)))
            if levels[j] >= 10**(-32/20):
                active.append(opening)
        # Preserve exact presentation times for reviewing consonant closures in the finished cut.
        trace = [dict(ms=round(1000*(i/30-start), 1),
                      width=rows[i].get("width"),
                      opening=round(value, 5) if value is not None else None,
                      dbfs=round(20*np.log10(max(levels[j], 1e-5)), 1))
                 for j, (i, value) in enumerate(zip(indices, openings))]
        results[uid] = dict(frames=len(indices), trace=trace, cadence=cadence(trace), missing=openings.count(None),
                            unaligned=len(indices)-len(shots[uid]), quiet_ms=quiet_ms,
                            quiet_median=percentile(silent, 50), voiced_median=percentile(active, 50),
                            change_p95=percentile([1-v for v in changes if v is not None], 95))
    # Compare the same fictional character on either side of the reverse shot.
    pairs = [similarity(a,b) for a in shots["n03"] for b in shots["n05"]]
    return dict(shots=results, return_median=percentile(pairs, 50), return_p10=percentile(pairs, 10))


def presented(trace, plan, audio):
    """Read the frame displayed at each speech target, without searching for a better match."""
    if plan["sync"]["audio"] != audio:
        raise ValueError("Speech targets belong to a different recording")
    result = []
    for event in plan["events"]:
        t = event["ms"]
        frame = next((row for row in reversed(trace) if row["ms"] <= t), None)
        if frame and t-frame["ms"] >= 1000/30:
            frame = None
        result.append(dict(ms=t, jamo=event["jamo"], shape=event["shape"], frame=frame))
    return result


def inspect(tool, movie, targets=None):
    episode = json.loads((movie.parent/"episode.json").read_bytes())
    if [l["id"] for l in episode["lines"]] != ["n03","n04","n05"] or episode["format"]["fps"] != 30:
        raise ValueError("Expected the three-shot rain dialogue")
    if ([s["lines"] for s in episode["scenes"]] != [["n03"], ["n04"], ["n05"]]
            or any(episode["timing"].get(k, 0) for k in ("lead_in", "outro"))):
        raise ValueError("Expected one line per shot without padding")
    spans = []
    pos = 0
    for line in episode["lines"]:
        uid = line["id"]
        path = movie.parent / "audio" / (uid + ".wav")
        expected = episode["scenes"][len(spans)].get("dialogue_audio_sha256")
        if expected and sha(path) != expected:
            raise ValueError("Dialogue take changed: " + uid)
        with wave.open(str(path)) as src:
            end = pos + src.getnframes()/src.getframerate()
        spans.append((uid, pos, end))
        pos = end
    audio = movie.with_suffix(".mix.wav")
    with wave.open(str(audio)) as wav:
        if (wav.getframerate(),wav.getnchannels(),wav.getsampwidth()) != (48000,1,2):
            raise ValueError("Expected the mono review mix")
        signal = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")/32768
    if abs(len(signal)/48000-pos) > 1/30:
        raise ValueError("Unexpected lead or tail")
    proof = json.loads(movie.with_suffix(".render-log.json").read_bytes())["proof"]
    if sha(audio) != proof["mix_sha256"] or sha(movie.parent / "episode.json") != proof["episode_sha256"]:
        raise ValueError("Mix or episode changed since render")
    if sha(movie) != proof["mp4_sha256"]:
        raise ValueError("Movie changed since render")
    with TemporaryDirectory() as directory:
        reduced = Path(directory)/"analysis.mp4"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-i",movie,"-an","-vf","scale=512:288",
                        "-c:v","libx264","-crf","1","-fps_mode","passthrough",reduced],check=True)
        rows, crops = decode(tool,reduced)
    report = analyze(rows,crops,signal,spans)
    if targets is not None:
        for uid, plan in targets.items():
            shot = report["shots"][uid]
            shot["targets"] = presented(shot["trace"], plan, sha(movie.parent/"audio"/(uid+".wav")))
    return dict(report, movie=sha(movie), mix=sha(audio), captions=sha(movie.with_suffix(".srt")))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("tool", type=Path)
    p.add_argument("movie", type=Path)
    p.add_argument("--targets", type=Path, help="Measure the displayed frames at fit.py speech targets")
    args = p.parse_args()
    targets = json.loads(args.targets.read_bytes()) if args.targets else None
    print(json.dumps(inspect(args.tool,args.movie,targets), indent=2))
