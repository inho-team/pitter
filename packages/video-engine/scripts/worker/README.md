# Local Windows video tools

[Documentation](../../../../docs/README.md) · [Video engine](../../README.md)

Use a dedicated folder, for example D:\PitterVideo. The launcher expects an existing Python 3.12 virtual environment in .venv, ComfyUI in ComfyUI, and Ollama on PATH. Place start.ps1, storyboard.py and models.yaml in that folder. Create temp, logs, hf-cache, torch-cache and ollama-models alongside them. Do not move the existing shared model weights.

The launcher uses loopback only. It leaves existing listeners alone. Verify the model list and device name before scheduling a job. Do not forward the ports to the LAN.

```powershell
Set-Location D:\PitterVideo
.\start.ps1
(Invoke-RestMethod http://127.0.0.1:11439/api/tags).models.name
(Invoke-RestMethod http://127.0.0.1:8189/system_stats).devices.name
.\.venv\Scripts\python.exe storyboard.py '비가 그친 버스 정류장에서 성인 남매가 우산을 발견한다.' story.json
```

Use a fresh output path for each shot list. The script asks the isolated Qwen3 8B instance for structured Korean shot descriptions, camera directions and dialogue. It unloads the model after generation. Review the resulting JSON as data before production. Generated text does not authorize model execution, file access or publication.

For a first install, use the [manual installation guide](https://docs.comfy.org/installation/manual_install) and select CUDA wheels for the target GPU. Use the isolated endpoint when pulling [Qwen3 8B](https://ollama.com/library/qwen3:8b). Set OLLAMA_MODELS on the serving process before launch. See the [Ollama FAQ](https://docs.ollama.com/faq). Run pip check and a CUDA allocation test before attempting a video.

Run `.\.venv\Scripts\python.exe check.py` to verify loopback API access, CUDA and the installed model filenames. For a separate GPU test, `.\.venv\Scripts\python.exe animation.py` submits one original establishing shot to the isolated ComfyUI queue. It uses Animagine XL for the reference and Wan 2.2 I2V for 81 frames at 16 fps. The workflow is recorded in logs. Check the reported job ID before retrying. The output goes to ComfyUI\output\pitter. No files are published.

Transfer the reviewed shot list to the editing machine. Run `pitter video storyboard story.json --out new-folder` to import only the camera, visual and dialogue text as editable cards. This step does not copy footage or infer usage rights.

When launched from a Pitter terminal on Windows, keep that terminal open for the duration of the work. Closing it may end both services. Run check.py after startup, including when a previous terminal disconnected. The launcher does not register a login task or change the system environment.

## Submit from the editing Mac

Copy worker.py next to animation.py and storyboard.py in D:\PitterVideo. Keep the launcher terminal open. Use a trusted Pitter device and its full Windows PowerShell worktree ID. The worker checks for an RTX 5060 Ti before starting a new job. Only the isolated worker paths are used. The request is encoded for shell transport, not encrypted in terminal history. Do not put secrets in it.

```sh
pitter host list --json
pitter worktree list --host "$DEVICE_ID" --json
pitter video remote request.json --host "$DEVICE_ID" --worktree "$TREE_ID" --out story.json --json
pitter video storyboard story.json --out edit --cast cast.json
```

Use one JSON request per file. These are separate examples.

```json
{ "kind": "story", "brief": "비가 그친 정류장에서 성인 남매가 엄마의 우산을 발견한다.", "count": 3 }
```

```json
{ "kind": "reference", "visual": "Rainy bus shelter, one red umbrella, anime background art", "seed": 424004 }
```

Save a reference to a new .png path. Inspect it for extra objects and continuity before requesting motion. In the next request, replace the two placeholders with the exact key and sha256 from that reference response. Save the animation to a new .mp4 path.

```json
{
  "kind": "animate",
  "reference": "<reference job key>",
  "sha256": "<verified reference checksum>",
  "motion": "Fixed camera. Only the rain and water reflections move.",
  "seed": 424004
}
```

For unattended rough drafts, a clip request accepts visual, motion and seed together. Each invocation opens its own short-lived terminal on the selected device, validates returned chunks and the final SHA-256, then closes that terminal. The transport is intended for short previews, capped at 32 MiB. Repeating identical inputs reuses a completed job on the same machine. After a disconnect, choose a new output path if needed. A saved ComfyUI prompt ID is polled without starting another render. Interrupting the client does not cancel an already submitted ComfyUI prompt. Inspect the queue before reclaiming disk space. Jobs and workflow records remain private to the worker folder and are not expired automatically.

An optional cast.json maps speaker names to installed voices and shot IDs to editor-approved media. Paths are relative to cast.json. Set rights to the actual basis for use and trim times in seconds. Only mapped shots replace the text cards. With a nonempty voice map, every speaker must have an entry.

```json
{
  "voices": { "누나": { "voice": "Yuna" }, "남동생": { "voice": "Eddy (한국어(한국))", "rate": 145 } },
  "footage": { "n01": { "clip": "opening.mp4", "in": 0, "out": 4.9, "rights": "<documented basis for this clip>" } }
}
```

A continuous shot can span several lines without replaying the source. For example, set the first footage entry's through field to n03 to include n01, n02 and n03. Ranges cannot overlap. The optional timing object sets lead_in and outro in seconds on the whole episode. Match the trim range to the measured narration and inspect the result for frozen frames or jumps.

## Korean single-narrator takes

Keep the [Qwen3-TTS CustomVoice model](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice/tree/0c0e3051f131929182e2c023b9537f8b1c68adfe) and its Python environment separate from ComfyUI. Copy speech.py, worker.py and animation.py into the worker folder. On the tested RTX 5060 Ti with Python 3.12 and CUDA 13 wheels, install once from PowerShell. The two model weight files total 4.52 GB. Leave room for the environment and package cache.

```powershell
Set-Location D:\PitterVideo
$env:HF_HOME = "$PWD\tts-cache"
$env:PIP_CACHE_DIR = "$PWD\pip-cache"
$env:TEMP = "$PWD\temp"
$env:TMP = $env:TEMP
.\.venv\Scripts\python.exe -m venv .tts
.\.tts\Scripts\python.exe -m pip install torch==2.9.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/cu130
.\.tts\Scripts\python.exe -m pip install qwen-tts==0.1.1
.\.tts\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -I -c "from huggingface_hub import snapshot_download; snapshot_download('Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice', revision='0c0e3051f131929182e2c023b9537f8b1c68adfe', local_dir='tts-model', allow_patterns=['*.json','*.txt','*.safetensors'])"
```

The speech process verifies both weight hashes and uses local files offline. It frees cached models only on the dedicated, idle ComfyUI instance. See jobs/<key>/speech.log for timings, peak allocation and errors. The tested SDPA path does not need FlashAttention. SoX was absent on the test machine and the package logged a warning. This preset synthesis path uses soundfile for FLAC.

Save a preset as style.json on the editing machine.

```json
{ "kind": "speech", "speaker": "Sohee", "seed": 283, "style": "친근하고 차분한 한국어 과학 해설입니다. 첫 질문을 또렷하게 읽고, 설명은 자연스러운 속도로 이어 주세요." }
```

```sh
pitter video remote style.json --episode episode.json --host "$DEVICE_ID" --worktree "$TREE_ID" --out full.wav --json
```

For a standalone test, include a text field in the request and omit --episode. Use one speaker (Sohee, Ryan or Aiden), up to 500 characters and a style of up to 200 characters. The worker accepts no reference recordings. An episode may use spoken overrides in voices.json. Per-line voice or rate changes are rejected. Change the seed to request another full take. The cache key covers the normalized request. Clear or version the cache before changing providers or model weights.

The CLI checks the returned FLAC digest, then uses local FFmpeg to write a fresh 48 kHz mono PCM16 WAV. The JSON reports both hashes. Run the existing split job in an isolated copy of the episode with its own audio directory. Splitting writes sentence files and may replace existing recordings. Inspect split.json and the speaker check, then render a review. A skipped speaker check is inconclusive. Keep the original take and avoid splicing separate syntheses.

## Two speakers and character shots

The [rain dialogue example](../../examples/rain-dialogue/README.md) uses two spoken takes and independent reaction shots. For a conversation, supply a speaker name for every storyboard line. The importer assigns sp01, sp02 and subsequent IDs in first-appearance order. Check episode.json after changing that order. The --speaker value is an episode ID. The speaker in the speech preset is a model voice. Use the same episode ID when splitting the resulting WAV. A split writes only the selected speaker's lines. Keep the other speaker's files and split.json together.

For character generation add `"character": true` to a clip request, or to both reference and animate. This removes the scenery preset's exclusions for humans. It does not add lip sync. Review eye lines, clothing, facial continuity and any background changes before accepting a shot.

## Recover or cancel a remote job

Deploy worker.py and animation.py together. Use a ComfyUI build supporting client-provided UUIDs and targeted interrupts (tested on the isolated 0.50.0 installation). The worker saves the UUID **before** submitting. Repeat the same request with a new output path after a lost response. If the first worker still holds the GPU lock, wait for it to finish. If both queue and history lost the UUID, check the job and ComfyUI output directories before choosing a new seed. A missing receipt in ComfyUI never triggers automatic resubmission.

To cancel, use the same input and device from another terminal. Retain any episode, speaker and line arguments and leave the source text unchanged.

```sh
pitter video remote request.json --host "$DEVICE_ID" --worktree "$TREE_ID" --cancel --json
```

- `cancelled` prevents publication for that exact request, including late completions. The worker targets only its own ComfyUI queue entry or running prompt. Intermediate images can remain in ComfyUI. Speech and story inference may finish in the background. Choose a different seed or brief for a new attempt.
- `completed` preserves the worker's immutable result. An ongoing transfer can finish.
- `missing` means the worker has no matching directory. Verify the request and host. This does not cancel a future submission.

The 2 GiB disk check applies to new work. Completed jobs remain readable. Run `python -B -m unittest test_worker test_recovery` in this folder for simulated failures without loading models.

## Drive an original character with a Korean voice take

Deploy dialogue.py alongside worker.py, animation.py and storyboard.py. This path uses Wan 2.2 S2V 14B, the Wan 2.1 VAE, UMT5 and wav2vec2_large_english_fp16 on the local ComfyUI instance. Verify the audio encoder is listed before rendering. The worker uses the existing speech job's lossless FLAC. Keep its JSON receipt from `video remote … --json`. The WAV returned to the editor belongs on the narration track.

For an authorized fictional character, place the same JPEG (up to 8 MiB) in the editing folder and on the PC. From D:\PitterVideo, stage the local file as follows.

```powershell
$source = 'C01.jpg'
$hash = (Get-FileHash $source -Algorithm SHA256).Hash.ToLowerInvariant()
New-Item -ItemType Directory -Force portraits | Out-Null
$target = Join-Path portraits "$hash.jpg"
if (!(Test-Path $target)) { Copy-Item $source $target }
if ((Get-FileHash $target).Hash -ne $hash) { throw 'Portrait hash mismatch' }
$hash
```

Use `kind: "dialogue"` with `portrait` set to that lowercase digest, `speech` set to the speech receipt's key, `flacSha256` copied from the same receipt, a short motion direction, a seed and a frame count of 17, 21, …, 81. The silent 512×288 output runs at 16 fps. This limits a single take to just over five seconds. The [bus stop example](../../examples/rain-dialogue/README.md#speech-driven-dialogue) derives the frame count from the WAV and checks the file bindings before editing. Review lip movement and voice identity separately. These hashes ensure the intended inputs were used. They do not measure lip sync.

For an A/B test, keep the original request and output intact. Copy the request, add `"decode": "preroll"` and choose a fresh output file. The worker prepends the first temporal latent, discards three decoded frames as in the local S2V template and limits the output to the requested number of frames. This can affect mouth timing. Compare against the original at full speed. Optionally add `"steps": 20` to the copy for a separate sampling trial. Omit these fields for the original 10-step direct decode. Both settings are included in the job key. Use the [Mac timing check](../dialogue-qa/README.md) to identify passages for inspection.

## Generate speech and clips in Videos

Use the Pitter build that includes both the GPU job API and the bundled `video remote` command. On the editing computer, create `video/worker.json` under Pitter's user data directory (normally `~/Library/Application Support/Pitter` on macOS). Replace the two IDs below with the exact values listed by the host and worktree commands above. Use a Windows PowerShell worktree on the GPU computer. Keep this file local. The app reads it on startup. Delete it and restart to hide the controls.

```json
{
  "host": "<paired GPU device UUID>",
  "name": "Editing desktop",
  "worktreeId": "<full worktree ID on that device>"
}
```

The name shows which desktop is configured. It does not guarantee that the computer is online. The screen sends the pinned host ID. The server rejects a different ID and obtains the worktree from the local file. The CLI continues to require explicit host and worktree arguments for remote generation.

1. Open Videos, choose New render, and enter an absolute episode path on the editing computer. Expand GPU generation.
2. For Qwen3-TTS, choose Sohee, Ryan or Aiden. Each sentence is a separate job on the desktop, up to 500 characters. Only spoken overrides in voices.json are supported. Check takes in the player and choose Render review with this take. A pronunciation edit in the review uses the same provider and voice.
3. For Wan 2.2, enter the scene, motion and seed. Character mode changes the negative prompts. Play the returned MP4 or download it. Its folder is next to the episode. Open **Place clip in scene** and choose the episode audio or a completed take. Select a narrated scene and set the clip start in seconds. Choose whether to crop or show the entire frame. If the clip ends more than one frame early, confirm the displayed hold time. Choose **Create edited review**. Older clips without a recorded checksum must be generated again.
4. Cancel stops local transfer and requests cancellation of the matching ComfyUI job. Speech inference on the PC may finish after cancellation. If the terminal disconnects, retry identical inputs to retrieve the cached result. A confirmed cancellation requires a new seed. Prompts and narration can appear in encoded form in terminal history.

The server uses the app's bundled CLI with its own local connection file. Generated clips and takes are separate from final render approvals. A completed clip never approves a final render.

The editor creates a sibling folder named `pitter-edit-*` next to the source episode file. It copies the selected clip and sentence audio. Keep the original asset directory available for other scenes. Each edit replaces one scene. Review the new render before approving it. If the script, clip or audio changes after scene selection, reload the timeline.

For higher source resolution, deploy the updated dialogue.py first. Add `"resolution": "768x432"` to a fresh dialogue request with 17, 21, …, 49 frames. This changes the cache key and uses 2.25 times as many pixels at the same 16 fps. Longer requests must be split or keep the default 512×288. If the terminal disconnects, retry the unchanged request after the GPU finishes to recover the saved result.
