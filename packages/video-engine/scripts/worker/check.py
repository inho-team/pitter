"""Validate the local video worker without loading diffusion models."""
import json
import urllib.request

client = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def read(port, path):
    with client.open(f"http://127.0.0.1:{port}/{path}", timeout=20) as response:
        return json.load(response)


def main():
    models = [item["name"] for item in read(11439, "api/tags")["models"]]
    if "qwen3:8b" not in models:
        raise RuntimeError("Missing local Qwen3 8B model")
    stats = read(8189, "system_stats")
    devices = [d for d in stats["devices"] if d["type"] == "cuda"]
    if not devices:
        raise RuntimeError("ComfyUI did not detect CUDA")
    print(devices[0]["name"], devices[0]["vram_total"] // (1024 ** 2), "MiB")
    print("ComfyUI", stats["system"]["comfyui_version"], stats["system"]["pytorch_version"])
    expected = {
        ("UNETLoader", "unet_name"): ["wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors",
                                      "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors",
                                      "wan2.2_s2v_14B_fp8_scaled.safetensors"],
        ("VAELoader", "vae_name"): ["wan_2.1_vae.safetensors"],
        ("CLIPLoader", "clip_name"): ["umt5_xxl_fp8_e4m3fn_scaled.safetensors"],
        ("CheckpointLoaderSimple", "ckpt_name"): ["animagine-xl-4.0-opt.safetensors"],
    }
    for (node, key), names in expected.items():
        values = read(8189, "object_info/" + node)[node]["input"]["required"][key][0]
        for name in names:
            if name not in values:
                raise RuntimeError("Missing " + name)
            print(node, name)
    print("Queue:", len(read(8189, "queue")["queue_running"]), "running")


if __name__ == "__main__":
    main()
