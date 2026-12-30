# Installs the pitter command (Windows). The Pitter app fills in the address and serves this. pitter install does the registration and writes the files.
# Runs directly in the user's window, so it does not use exit and restores the settings it changes.
param([string]$Code)
& {
  param([string]$Code)
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $url = '__PITTER_URL__'
  if (-not $Code) { Write-Error 'A code from the Pitter settings is required.' }
  $runtime = Join-Path $env:LOCALAPPDATA 'Programs\Pitter\resources\node\node.exe'
  if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) {
    $app = (Get-Process Pitter -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path
    if ($app) { $runtime = Join-Path (Split-Path -Parent $app) 'resources\node\node.exe' }
  }
  if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) {
    Write-Error 'Install and open the Pitter desktop app, then run this command again.'
  }
  # The policy does not stop this install, but it does stop the installed pitter.ps1. A policy relaxed only for this window (Process) does not count.
  $policies = @(Get-ExecutionPolicy -List)
  $set = $policies | Where-Object { "$($_.Scope)" -ne 'Process' -and "$($_.ExecutionPolicy)" -ne 'Undefined' } | Select-Object -First 1
  $policy = if ($set) { "$($set.ExecutionPolicy)" } elseif ($policies | Where-Object { "$($_.ExecutionPolicy)" -ne 'Undefined' }) { 'Restricted' } else { "$(Get-ExecutionPolicy)" }
  if ($policy -eq 'Restricted' -or $policy -eq 'AllSigned') {
    Write-Error "PowerShell blocks scripts ($policy), so the pitter command would not run. The user has to allow them with Set-ExecutionPolicy -Scope CurrentUser RemoteSigned and install again. Nothing was changed."
  }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('pitter-' + [guid]::NewGuid())
  $encoding = [Console]::OutputEncoding
  $names = 'NODE_OPTIONS', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_USE_ENV_PROXY'
  $saved = @{}
  foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri "$url/pitter.mjs" -OutFile (Join-Path $tmp 'pitter.mjs')
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $null) }
    $ErrorActionPreference = 'Continue'
    & $runtime (Join-Path $tmp 'pitter.mjs') install --url $url --code $Code 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) { [Console]::Error.WriteLine($_.Exception.Message) } else { $_ }
    }
  } finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
    [Console]::OutputEncoding = $encoding
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
} $Code
