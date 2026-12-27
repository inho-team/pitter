# Local Windows video tools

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
