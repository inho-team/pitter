"""Short speech-driven shots from a pre-staged portrait and a completed local voice job."""
import hashlib
import re
from animation import graph, node


def validate(spec):
    if set(spec) - {"decode", "steps", "resolution"} != {"kind", "portrait", "speech", "flacSha256", "frames", "motion", "seed"}:
        raise ValueError("Invalid dialogue fields")
    if "decode" in spec and spec["decode"] != "preroll":
        raise ValueError("Invalid dialogue decoder")
    if "steps" in spec and (type(spec["steps"]) is not int or spec["steps"] != 20):
        raise ValueError("Invalid dialogue sampling steps")
    for field in ("portrait", "speech", "flacSha256"):
        if not isinstance(spec[field], str) or not re.fullmatch("[0-9a-f]{64}", spec[field]):
            raise ValueError("Invalid asset key")
    if type(spec["frames"]) is not int or spec["frames"] not in range(17, 82, 4):
        raise ValueError("Invalid dialogue length")
    if "resolution" in spec and (spec["resolution"] != "768x432" or spec["frames"] > 49):
        raise ValueError("Invalid dialogue resolution or length")
    if type(spec["seed"]) is not int or not 0 <= spec["seed"] < 2**32:
        raise ValueError("Invalid seed")
    if not isinstance(spec["motion"], str) or not 0 < len(spec["motion"].strip()) <= 1200:
        raise ValueError("Invalid direction")


def stage(root, source, digest, suffix, signature):
    if source.is_symlink() or not 0 < source.stat().st_size <= 8 * 1024**2:
        raise ValueError("Invalid dialogue input")
    data = source.read_bytes()
    if not data.startswith(signature) or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Dialogue asset mismatch")
    name = "pitter-" + digest + suffix
    target = root / "ComfyUI" / "input" / name
    if not target.exists():
        with target.open("xb") as f:
            f.write(data)
    if target.is_symlink() or target.stat().st_size != len(data) or target.read_bytes() != data:
        raise ValueError("Changed dialogue input")
    return name


def dialogue_graph(root, job, spec):
    validate(spec)
    image = stage(root, root / "portraits" / (spec["portrait"] + ".jpg"), spec["portrait"], ".jpg", b"\xff\xd8\xff")
    audio = stage(root, job.parent / spec["speech"] / "result", spec["flacSha256"], ".flac", b"fLaC")
    flow = {k: v for k, v in graph().items() if k in ("8", "9", "21", "22", "23")}
    flow["23"]["inputs"]["filename_prefix"] = "pitter/" + job.name
    width, height = (768, 432) if "resolution" in spec else (512, 288)
    flow.update({
        "4": node("LoadAudio", audio=audio),
        "5": node("AudioEncoderLoader", audio_encoder_name="wav2vec2_large_english_fp16.safetensors"),
        "6": node("LoadImage", image=image),
        "7": node("AudioEncoderEncode", audio_encoder=["5", 0], audio=["4", 0]),
        "10": node("CLIPTextEncode", clip=["8", 0], text=spec["motion"]),
        "11": node("CLIPTextEncode", clip=["8", 0], text="still photograph, subtitles, watermark, blurry, animation, distorted lips, bad teeth, face morphing, extra people, camera shake, cuts"),
        "12": node("WanSoundImageToVideo", positive=["10", 0], negative=["11", 0], vae=["9", 0],
                   width=width, height=height, length=spec["frames"], batch_size=1,
                   ref_image=["6", 0], audio_encoder_output=["7", 0]),
        "13": node("UNETLoader", unet_name="wan2.2_s2v_14B_fp8_scaled.safetensors", weight_dtype="default"),
        "14": node("ModelSamplingSD3", model=["13", 0], shift=8.0),
        "20": node("KSampler", model=["14", 0], seed=spec["seed"], steps=spec.get("steps", 10), cfg=6.0,
                   sampler_name="uni_pc", scheduler="simple", positive=["12", 0], negative=["12", 1],
                   latent_image=["12", 2], denoise=1.0),
    })
    if spec.get("decode") == "preroll":
        # Follow the installed S2V template's temporal VAE warm-up, then cap the output to the shot.
        flow["15"] = node("LatentCut", samples=["20", 0], dim="t", index=0, amount=1)
        flow["16"] = node("LatentConcat", samples1=["15", 0], samples2=["20", 0], dim="t")
        flow["21"]["inputs"]["samples"] = ["16", 0]
        flow["17"] = node("ImageFromBatch", image=["21", 0], batch_index=3, length=spec["frames"])
        flow["22"]["inputs"]["images"] = ["17", 0]
    return flow
