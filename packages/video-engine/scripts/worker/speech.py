"""One Korean narration take. Use only fixed, locally installed Qwen speakers."""
import hashlib
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "tts-model"
REVISION = "0c0e3051f131929182e2c023b9537f8b1c68adfe"
WEIGHTS = {"model.safetensors": "38b1d5971bdbd982b561cccec982669a53b0537c3cf5e9bd4778ed07bb2f5137",
           "speech_tokenizer/model.safetensors": "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258"}


def verify_weights():
    for file, expected in WEIGHTS.items():
        with (MODEL / file).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("Unexpected model weights: " + file)


def generate(spec):
    os.environ.update(HF_HUB_OFFLINE="1", HF_HOME=str(ROOT / "tts-cache"), HF_HUB_DISABLE_TELEMETRY="1",
                      TORCH_HOME=str(ROOT / "torch-cache"), TEMP=str(ROOT / "temp"), TMP=str(ROOT / "temp"))
    import numpy as np
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    if not torch.cuda.is_available() or "RTX 5060 Ti" not in torch.cuda.get_device_name(0):
        raise RuntimeError("Unexpected GPU")
    verify_weights()
    torch.manual_seed(spec["seed"])
    started = time.monotonic()
    model = Qwen3TTSModel.from_pretrained(str(MODEL), device_map="cuda:0", dtype=torch.bfloat16,
                                         attn_implementation="sdpa")
    loaded = time.monotonic()
    with torch.inference_mode():
        audio, rate = model.generate_custom_voice(text=spec["text"], language="Korean", speaker=spec["speaker"],
                                                  instruct=spec["style"], max_new_tokens=1500)
    wave = np.asarray(audio[0]).reshape(-1)
    duration = len(wave) / rate
    peak = float(np.abs(wave).max())
    if not np.isfinite(wave).all() or not .2 < duration < 118 or peak < .001 or rate != 24000:
        raise ValueError("Invalid or incomplete speech")
    sf.write("voice.flac", wave / max(1., peak / .98), rate, subtype="PCM_16")
    print(json.dumps(dict(revision=REVISION, seconds=duration, peak=peak, load=loaded-started,
                          generation=time.monotonic()-loaded, gpu_mib=torch.cuda.max_memory_allocated()/2**20)))


if __name__ == "__main__":
    generate(json.load(sys.stdin.buffer))
