"""Fixed, local jobs for the Windows video machine. No network listener or caller-supplied paths."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from storyboard import storyboard
from animation import graph, request

CHUNK = 12288
LIMIT = 32 * 1024 * 1024


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build_graph(job, spec):
    flow = graph()
    if spec.get("character"):
        flow["3"]["inputs"]["text"] = "duplicate, extra limbs, cropped eyes, bad anatomy, text, watermark, logo, blurry, low quality"
        flow["11"]["inputs"]["text"] = "flicker, distortion, jump cut, face morphing, text, watermark, duplicate, camera shake"
    for key, field in (("5", "seed"), ("16", "noise_seed"), ("20", "noise_seed")):
        flow[key]["inputs"][field] = spec["seed"]
    flow["23"]["inputs"]["filename_prefix"] = "pitter/" + job.name
    flow["7"]["inputs"]["filename_prefix"] = "pitter/" + job.name + "-reference"
    if spec["kind"] == "animate":
        source = job.parent / spec["reference"] / "result"
        data = source.read_bytes()
        if not data.startswith(b"\x89PNG\r\n\x1a\n") or sha(data) != spec["sha256"]:
            raise ValueError("Reference mismatch")
        name = "pitter-" + spec["sha256"] + ".png"
        target = ROOT / "ComfyUI" / "input" / name
        if not target.exists():
            with target.open("xb") as stream:
                stream.write(data)
        if target.is_symlink() or sha(target.read_bytes()) != spec["sha256"]:
            raise ValueError("Invalid reference")
        flow = {k: v for k, v in flow.items() if int(k) >= 8}
        flow["6"] = {"class_type": "LoadImage", "inputs": {"image": name}}
    else:
        flow["2"]["inputs"]["text"] = spec["visual"]
        if spec["kind"] == "reference":
            return {k: v for k, v in flow.items() if int(k) <= 7}
    flow["10"]["inputs"]["text"] = spec["motion"]
    return flow


def run_video(job, spec):
    # A saved prompt ID lets a reconnect follow the same render without submitting it twice.
    receipt = job / "prompt.txt"
    if receipt.exists():
        prompt = receipt.read_text()
    else:
        queue = request("queue")
        if queue["queue_running"] or queue["queue_pending"]:
            raise RuntimeError("GPU queue is busy")
        flow = build_graph(job, spec)
        (job / "workflow.json").write_text(json.dumps(flow))
        prompt = request("prompt", {"prompt": flow})["prompt_id"]
        receipt.write_text(prompt)
    for _ in range(360):
        history = request("history/" + prompt).get(prompt)
        if history:
            if not history["status"]["completed"] or history["status"]["status_str"] != "success":
                raise RuntimeError("ComfyUI render failed")
            still = spec["kind"] == "reference"
            record = history["outputs"]["7" if still else "23"]["images"][0]
            name = record["filename"]
            suffix = r"-reference_\d+_\.png" if still else r"_\d+_\.mp4"
            if record["subfolder"] != "pitter" or not re.fullmatch(job.name + suffix, name):
                raise ValueError("Unexpected output")
            path = ROOT / "ComfyUI" / "output" / "pitter" / name
            if path.is_symlink() or not 0 < path.stat().st_size <= LIMIT:
                raise ValueError("Invalid clip")
            return path.read_bytes()
        time.sleep(2)
    raise TimeoutError("Check the saved ComfyUI prompt before retrying")


def run_speech(job, spec):
    queue = request("queue")
    if queue["queue_running"] or queue["queue_pending"]:
        raise RuntimeError("GPU queue is busy")
    request("free", {"unload_models": True, "free_memory": True})
    python = ROOT / ".tts" / "Scripts" / "python.exe"
    with (job / "speech.log").open("wb") as log:
        subprocess.run([python, "-I", ROOT / "speech.py"], input=json.dumps(spec).encode(), cwd=job,
                       stdout=log, stderr=log, check=True, timeout=720)
    path = job / "voice.flac"
    if path.is_symlink() or not 0 < path.stat().st_size <= LIMIT:
        raise ValueError("Invalid speech output")
    return path.read_bytes()


def produce(job, spec):
    if spec.get("kind") == "speech":
        if set(spec) != {"kind", "text", "speaker", "style", "seed"} or spec["speaker"] not in ("Sohee", "Ryan", "Aiden"):
            raise ValueError("Unknown voice")
        if type(spec["seed"]) is not int or not 0 <= spec["seed"] < 2**32:
            raise ValueError("Invalid seed")
        for key, limit in (("text", 500), ("style", 200)):
            if not isinstance(spec[key], str) or not spec[key].strip() or len(spec[key]) > limit:
                raise ValueError("Invalid narration")
        return run_speech(job, spec)
    if spec.get("kind") == "story" and set(spec) == {"kind", "brief", "count"}:
        if not isinstance(spec["brief"], str) or not 0 < len(spec["brief"]) <= 1200 or type(spec["count"]) is not int or not 1 <= spec["count"] <= 8:
            raise ValueError("Invalid shot list")
        return json.dumps(storyboard(spec["brief"], spec["count"]), ensure_ascii=False).encode()
    fields = {"reference": {"visual"}, "clip": {"visual", "motion"}, "animate": {"reference", "sha256", "motion"}}
    keys = fields.get(spec.get("kind"))
    if "character" in spec and type(spec["character"]) is not bool:
        raise ValueError("Invalid character setting")
    if keys and set(spec) - {"character"} == keys | {"kind", "seed"}:
        if spec["kind"] == "animate" and not all(re.fullmatch("[a-f0-9]{64}", spec[k]) for k in ("reference", "sha256")):
            raise ValueError("Invalid reference ID")
        if type(spec["seed"]) is not int or not 0 <= spec["seed"] < 2**32:
            raise ValueError("Invalid seed")
        if any(not isinstance(spec[k], str) or not 0 < len(spec[k]) <= 1200 for k in keys):
            raise ValueError("Invalid shot")
        return run_video(job, spec)
    raise ValueError("Unsupported job")


def materialize(root, payload):
    if len(payload) > 5000:
        raise ValueError("Request too long")
    job = root / sha(payload)
    job.mkdir(parents=True, exist_ok=True)
    result = job / "result"
    if result.exists():
        return job, True
    if shutil.disk_usage(root).free < 2 * 1024**3:
        raise OSError("Low disk space")
    # On Windows an exclusive byte-range lock is released by the OS even if the client disconnects.
    import msvcrt
    with (root / "gpu.lock").open("a+b") as lock:
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        if result.exists():
            return job, True
        devices = request("system_stats")["devices"]
        if not any(d["type"] == "cuda" and "RTX 5060 Ti" in d["name"] for d in devices):
            raise RuntimeError("Unexpected GPU")
        data = produce(job, json.loads(payload))
        if not 0 < len(data) <= LIMIT:
            raise ValueError("Invalid output size")
        tmp = job / "result.tmp"
        tmp.write_bytes(data)
        (job / "digest").write_text(sha(data))
        tmp.replace(result)
    return job, False


def emit(job, index, cached):
    path = job / "result"
    size = path.stat().st_size
    if not 0 <= index * CHUNK < size <= LIMIT:
        raise ValueError("Invalid chunk")
    with path.open("rb") as f:
        f.seek(index * CHUNK)
        data = base64.b64encode(f.read(CHUNK)).decode()
    print("PV1", job.name, index)
    print("META", size, (job / "digest").read_text(), int(cached))
    for offset in range(0, len(data), 72):
        print(data[offset:offset+72])
    print("END", job.name, index, flush=True)


def main(args):
    root = ROOT / "jobs"
    if len(args) == 1:
        payload = base64.b64decode(args[0], altchars=b"-_", validate=True)
        job, cached = materialize(root, payload)
        emit(job, 0, cached)
    elif len(args) == 2 and re.fullmatch("[a-f0-9]{64}", args[0]):
        emit(root / args[0], int(args[1]), True)
    else:
        raise ValueError("Invalid arguments")


if __name__ == "__main__":
    os.chdir(ROOT)
    try:
        main(sys.argv[1:])
    except Exception as error:
        print("PV1-ERROR", type(error).__name__, flush=True)
        raise
