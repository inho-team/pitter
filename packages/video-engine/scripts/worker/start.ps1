# Run from D:\PitterVideo. Keep the user's default Ollama instance and models untouched.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$root = $PSScriptRoot
$env:TEMP = "$root\temp"
$env:TMP = $env:TEMP
$env:HF_HOME = "$root\hf-cache"
$env:TORCH_HOME = "$root\torch-cache"
$env:OLLAMA_HOST = '127.0.0.1:11439'
$env:OLLAMA_MODELS = "$root\ollama-models"
$env:OLLAMA_NO_CLOUD = '1'
$env:OLLAMA_KEEP_ALIVE = '0'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
function Start-VideoService([int]$Port, [string]$App, [string[]]$Arguments, [string]$Name) {
    if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $Port) {
        Write-Output "$Name port $Port is already in use. Skipping launch."
        return
    }
    $process = Start-Process -FilePath $App -ArgumentList $Arguments -WorkingDirectory $root -PassThru -WindowStyle Hidden -RedirectStandardOutput "$root\logs\$Name-$stamp.log" -RedirectStandardError "$root\logs\$Name-$stamp.err"
    Write-Output "$Name PID $($process.Id) on loopback port $Port"
}
Start-VideoService 11439 'ollama.exe' @('serve') 'ollama'
Start-VideoService 8189 "$root\.venv\Scripts\python.exe" @('ComfyUI\main.py','--listen','127.0.0.1','--port','8189','--extra-model-paths-config','models.yaml','--disable-auto-launch','--disable-all-custom-nodes','--disable-api-nodes','--lowvram','--reserve-vram','1.5') 'comfy'
