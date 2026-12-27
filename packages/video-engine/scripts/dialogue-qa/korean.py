"""Align a Korean reading to a 48 kHz dialogue WAV, with local CTC inference."""

import argparse
import hashlib
import itertools
import json
import re
import unicodedata
import wave
from pathlib import Path

import numpy as np

REVISION = "3bb93c058fd07c71c53636aa178c8e581b45593c"
DEFAULT = Path.home() / ".cache/video-engine/korean-ctc" / REVISION
WEIGHTS = "95372f058bbd7e685f38f03f8d17f2ad5a5cda3cd0a945f218f73b63a4e28ae3"


def tokens(text):
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"[.,?!…·‘’“”~]+", " ", text)
    text = "|".join(text.split())
    if not re.fullmatch("[가-힣]+(?:[|][가-힣]+)*", text):
        raise ValueError("Supply the actual spoken Korean reading, spelling out numbers and abbreviations")
    return list(unicodedata.normalize("NFD", text))


def shape(jamo):
    # A glide is not a sustained rounded vowel. Avoid forcing a second target on a short glide.
    if jamo in "ᄆᄇᄈᄑᆷᆸᇁ":
        return "close"
    if jamo in "ᅩᅭᅮᅲ":
        return "round"
    if jamo in "ᅡᅣᅥᅧᅪᅯ":
        return "open"
    if jamo in "ᅵᅦᅢᅨᅤᅫᅬᅰᅱᅴ":
        return "spread"
    return None


def align(scores, labels, blank):
    """Viterbi path through alternating blank and label states, including repeated jamo."""
    if not labels or blank in labels or not np.isfinite(scores).all():
        raise ValueError("Invalid target or emissions")
    states = np.full(2 * len(labels) + 1, blank, dtype=int)
    states[1::2] = labels
    skip = np.zeros(len(states), dtype=bool)
    skip[2:] = (states[2:] != blank) & (states[:-2] != states[2:])
    value = np.full(len(states), -np.inf)
    value[0] = 0
    back = np.empty((len(scores), len(states)), dtype=np.uint8)
    for i, row in enumerate(scores):
        jump = np.where(skip, np.roll(value, 2), -np.inf)
        choices = np.stack((value, np.r_[-np.inf, value[:-1]], jump))
        back[i] = choices.argmax(axis=0)
        value = choices.max(axis=0) + row[states]
    pos = len(states) - 2 + int(value[-1] > value[-2])
    if not np.isfinite(value[pos]):
        raise ValueError("Speech too short for the supplied transcript")
    path = [[] for _ in labels]
    for i in reversed(range(len(scores))):
        if pos % 2:
            path[pos // 2].append(i)
        pos -= int(back[i, pos])
    return [list(reversed(p)) for p in path]


def recording(path):
    from scipy.signal import resample_poly

    with wave.open(str(path)) as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (48000, 1, 2):
            raise ValueError("Use the original 48 kHz PCM16 mono take")
        data = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32) / 32768
    if not 4800 <= len(data) <= 243000 or data.std() < 1e-4:
        raise ValueError("Missing speech or unsupported duration")
    x = resample_poly(data, 1, 3)
    return (x - x.mean()) / np.sqrt(x.var() + 1e-7)


def model_files(folder):
    from transformers import Wav2Vec2ForCTC

    for name, digest in {
        "config.json": "99316f9d65f02933a59cbc672e545c21b3f099440f638d8fef20661f0bef3a30",
        "vocab.json": "50c7d11c49e6d8d4ea0fab3e921a317c3785d9ef328070bc800fb83cd7e6b6e5",
    }.items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digest:
            raise ValueError("Unexpected model metadata: " + name)
    with (folder / "model.safetensors").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != WEIGHTS:
            raise ValueError("Unexpected CTC checkpoint")
    model = Wav2Vec2ForCTC.from_pretrained(folder, local_files_only=True, use_safetensors=True).eval()
    vocab = json.loads((folder / "vocab.json").read_bytes())
    if model.config.pad_token_id != vocab["[PAD]"] or np.prod(model.config.conv_stride) != 320:
        raise ValueError("Unexpected CTC configuration")
    return model, vocab


def analyze(model, vocab, path, text):
    import torch

    target = tokens(text)
    labels = [vocab[c] for c in target]
    blank = vocab["[PAD]"]
    audio = recording(path)
    with torch.inference_mode():
        scores = model(torch.from_numpy(audio)[None]).logits[0].log_softmax(-1).numpy()
    reverse = {v: k for k, v in vocab.items()}
    greedy = [reverse.get(k, "?") for k, _ in itertools.groupby(scores.argmax(1)) if k != blank]
    events = []
    for token, label, frames in zip(target, labels, align(scores, labels, blank)):
        i = max(frames, key=lambda f: scores[f, label])
        prob = float(np.exp(scores[i, label]))
        events.append(
            {
                "jamo": token,
                "shape": shape(token),
                "ms": i * 20 + 12.5,
                "posterior": round(prob, 5),
                "top": bool(scores[i].argmax() == label),
            }
        )
    return {
        "text": text,
        "greedy": unicodedata.normalize("NFC", "".join(greedy).replace("|", " ")),
        "audio": hashlib.sha256(path.read_bytes()).hexdigest(),
        "events": events,
        "revision": REVISION,
        "seconds": len(audio) / 16000,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("episode", type=Path)
    parser.add_argument("--readings", type=Path, help="Optional line IDs mapped to Hangul pronunciations")
    parser.add_argument("--model", type=Path, default=DEFAULT)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = json.loads(args.episode.read_bytes())
    folder = args.episode.parent
    settings = folder / "voices.json"
    overrides = json.loads(settings.read_bytes()) if settings.exists() else {}
    phonetic = json.loads(args.readings.read_bytes()) if args.readings else {}
    if not isinstance(phonetic, dict) or set(phonetic) - {line["id"] for line in data["lines"]}:
        raise ValueError("Unexpected pronunciation override")
    net, vocabulary = model_files(args.model)
    report = {}
    for line in data["lines"]:
        uid = line["id"]
        if not re.fullmatch("[A-Za-z0-9_-]+", uid) or uid in report:
            raise ValueError("Invalid line ID")
        reading = overrides.get(uid, {}).get("spoken", line["narration"])
        report[uid] = analyze(
            net,
            vocabulary,
            folder / data.get("audio_dir", "audio") / (uid + ".wav"),
            phonetic.get(uid, reading),
        )
        report[uid]["script"] = line["narration"]
    with args.out.open("x", encoding="utf8") as out:
        json.dump(report, out, ensure_ascii=False, indent=2)
