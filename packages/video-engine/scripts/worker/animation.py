"""Local animation test. Generate an original establishing shot with the installed models."""
import json
import time
import uuid
import urllib.request
import urllib.error
from pathlib import Path

api = urllib.request.build_opener(urllib.request.ProxyHandler({}))
seed = 731035
prefix = "pitter/" + uuid.uuid4().hex[:12]


def request(path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request("http://127.0.0.1:8189/" + path, body,
                                 headers={"Content-Type": "application/json"})
    try:
        with api.open(req, timeout=60) as response:
            if path in ("free", "interrupt", "queue") and body is not None and response.status == 200:
                return None
            return json.load(response)
    except urllib.error.HTTPError as error:
        print(error.read().decode()[:2400])
        raise


def node(kind, **inputs):
    return {"class_type": kind, "inputs": inputs}


def graph():
    g = {
        "1": node("CheckpointLoaderSimple", ckpt_name="animagine-xl-4.0-opt.safetensors"),
        "2": node("CLIPTextEncode", clip=["1", 1], text="no humans, scenery, anime background art, cinematic close up, (one closed red umbrella:1.45), (folded red umbrella resting horizontally on the seat of an empty wooden bench:1.4), detailed curved handle, close-up of a forgotten umbrella, rainy bus stop, soft grey overcast afternoon, water droplets on the glass, muted blue green background, hand painted, atmospheric perspective, masterpiece, best quality"),
        "3": node("CLIPTextEncode", clip=["1", 1], text="people, person, hands, silhouette, open umbrella, text, watermark, logo, blurry, low quality, duplicate"),
        "4": node("EmptyLatentImage", width=768, height=448, batch_size=1),
        "5": node("KSampler", model=["1", 0], seed=seed, steps=18, cfg=6.0, sampler_name="euler_ancestral",
                  scheduler="normal", positive=["2", 0], negative=["3", 0], latent_image=["4", 0], denoise=1.0),
        "6": node("VAEDecode", samples=["5", 0], vae=["1", 2]),
        "7": node("SaveImage", images=["6", 0], filename_prefix=prefix + "-reference"),
        "8": node("CLIPLoader", clip_name="umt5_xxl_fp8_e4m3fn_scaled.safetensors", type="wan"),
        "9": node("VAELoader", vae_name="wan_2.1_vae.safetensors"),
        "10": node("CLIPTextEncode", clip=["8", 0], text="Locked still life shot of an empty bench. Tiny water droplets slide slowly down the glass behind the bench. The red object remains motionless. Only the rain moves."),
        "11": node("CLIPTextEncode", clip=["8", 0], text="flicker, distortion, jump cut, morph, text, watermark, people, humans, walking, person, opening"),
        "12": node("WanImageToVideo", positive=["10", 0], negative=["11", 0], vae=["9", 0],
                   width=512, height=288, length=81, batch_size=1, start_image=["6", 0]),
    }
    for i, phase in enumerate(("high", "low")):
        n = 13 + i * 4
        g[str(n)] = node("UNETLoader", unet_name=f"wan2.2_i2v_{phase}_noise_14B_fp8_scaled.safetensors",
                         weight_dtype="default")
        g[str(n+1)] = node("LoraLoaderModelOnly", model=[str(n), 0], strength_model=1.0,
                           lora_name=f"wan2.2_i2v_lightx2v_4steps_lora_v1_{phase}_noise.safetensors")
        g[str(n+2)] = node("ModelSamplingSD3", model=[str(n+1), 0], shift=5.0)
        g[str(n+3)] = node("KSamplerAdvanced", model=[str(n+2), 0], add_noise="disable" if i else "enable",
                           noise_seed=seed, steps=4, cfg=1.0, sampler_name="euler", scheduler="simple",
                           positive=["12", 0], negative=["12", 1], latent_image=["16", 0] if i else ["12", 2],
                           start_at_step=i*2, end_at_step=(i+1)*2,
                           return_with_leftover_noise="disable" if i else "enable")
    g["21"] = node("VAEDecode", samples=["20", 0], vae=["9", 0])
    g["22"] = node("CreateVideo", images=["21", 0], fps=16.0)
    g["23"] = node("SaveVideo", video=["22", 0], filename_prefix=prefix, format="mp4", codec="h264")
    return g


if __name__ == "__main__":
    queue = request("queue")
    if queue["queue_running"] or queue["queue_pending"]:
        raise RuntimeError("The local queue is busy.")
    started = time.monotonic()
    workflow = graph()
    log = Path("logs") / (prefix.split("/")[1] + ".json")
    log.write_text(json.dumps(workflow, indent=2))
    job = request("prompt", {"prompt": workflow})["prompt_id"]
    print(job, log, flush=True)
    while True:
        history = request("history/" + job).get(job)
        if history:
            print(history["status"]["status_str"], round(time.monotonic()-started, 2), "seconds")
            if not history["status"]["completed"]:
                print(str(history["status"]["messages"][-1])[:1200])
                raise SystemExit(1)
            print(history["outputs"]["23"])
            break
        time.sleep(5)
