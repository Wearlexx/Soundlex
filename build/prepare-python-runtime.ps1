# Builds a fully autonomous, offline-ready portable Python runtime under backend/runtime/
# using the local base Python referenced by backend/.venv/pyvenv.cfg and packages from backend/.venv/Lib/site-packages.
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root 'backend'
$VenvDir = Join-Path $BackendDir '.venv'
$PyVenvCfg = Join-Path $VenvDir 'pyvenv.cfg'
$RuntimeDir = Join-Path $BackendDir 'runtime'

if (-not (Test-Path $PyVenvCfg)) {
  throw "Missing $PyVenvCfg. Create backend/.venv first."
}

$HomeLine = Get-Content $PyVenvCfg | Where-Object { $_ -match '^\s*home\s*=' } | Select-Object -First 1
if (-not $HomeLine) {
  throw "Could not find 'home =' in $PyVenvCfg"
}
$BasePython = ($HomeLine -replace '^\s*home\s*=\s*', '').Trim()
if (-not (Test-Path (Join-Path $BasePython 'python.exe'))) {
  throw "Base Python not found at $BasePython"
}

Write-Host "Building portable Python runtime..."
Write-Host "  Base Python : $BasePython"
Write-Host "  Site-pkgs   : $(Join-Path $VenvDir 'Lib\site-packages')"
Write-Host "  Target      : $RuntimeDir"

if (Test-Path $RuntimeDir) {
  Remove-Item -Path $RuntimeDir -Recurse -Force
}
New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null

# 1. Copy root executables and DLLs from base Python
$RootFiles = Get-ChildItem -Path $BasePython -File | Where-Object {
  $_.Extension -in @('.exe', '.dll', '.pyd', '.zip') -and $_.Name -notlike '*test*'
}
foreach ($f in $RootFiles) {
  Copy-Item -Path $f.FullName -Destination (Join-Path $RuntimeDir $f.Name) -Force
}

function Invoke-Robocopy {
  param(
    [string]$Source,
    [string]$Destination,
    [string[]]$ExtraArgs = @()
  )
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  $argsList = @($Source, $Destination, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:1') + $ExtraArgs
  & robocopy @argsList | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "robocopy failed ($LASTEXITCODE) copying $Source -> $Destination"
  }
}

# 2. Copy DLLs/
Invoke-Robocopy -Source (Join-Path $BasePython 'DLLs') -Destination (Join-Path $RuntimeDir 'DLLs') `
  -ExtraArgs @('/XD', '__pycache__')

# 3. Copy standard Lib/ (excluding site-packages, test suites, idlelib, tkinter, ensurepip, __pycache__)
Invoke-Robocopy -Source (Join-Path $BasePython 'Lib') -Destination (Join-Path $RuntimeDir 'Lib') `
  -ExtraArgs @('/XD', 'site-packages', 'test', 'tests', 'idlelib', 'turtledemo', 'ensurepip', '__pycache__', '/XF', '*.pyc', '*.pyo')

# 4. Copy backend/.venv/Lib/site-packages/
Invoke-Robocopy -Source (Join-Path $VenvDir 'Lib\site-packages') -Destination (Join-Path $RuntimeDir 'Lib\site-packages') `
  -ExtraArgs @('/XD', '__pycache__', '/XF', '*.pyc', '*.pyo')

# 5. Copy Scripts/ if present (optional helper CLIs like yt-dlp/spotdl)
$VenvScripts = Join-Path $VenvDir 'Scripts'
if (Test-Path $VenvScripts) {
  Invoke-Robocopy -Source $VenvScripts -Destination (Join-Path $RuntimeDir 'Scripts') `
    -ExtraArgs @('/XF', 'python*.exe', 'activate*', 'Activate.ps1', 'deactivate.bat')
}

# 6. Write BOM-free python310._pth (or matching pythonXY._pth) so runtime is isolated & sees backend/
$PyDll = Get-ChildItem -Path $RuntimeDir -Filter 'python3*.dll' | Where-Object { $_.Name -match '^python3\d+\.dll$' } | Select-Object -First 1
$PthName = if ($PyDll) { "$($PyDll.BaseName)._pth" } else { 'python310._pth' }
$PthPath = Join-Path $RuntimeDir $PthName
$PthContent = "DLLs`r`nLib`r`nLib/site-packages`r`n..`r`nimport site`r`n"
[System.IO.File]::WriteAllText($PthPath, $PthContent, [System.Text.UTF8Encoding]::new($false))

# 7. Verify isolated execution (clean PATH, no user site-packages)
$PortableExe = Join-Path $RuntimeDir 'python.exe'
$OrigPath = $env:PATH
$OrigNoUser = $env:PYTHONNOUSERSITE
try {
  $env:PATH = 'C:\Windows\System32;C:\Windows'
  $env:PYTHONNOUSERSITE = '1'
  $TestScript = @"
import sys, os
import fastapi, uvicorn, httpx, bs4, PIL, mutagen, yt_dlp, spotdl, imageio_ffmpeg
from services import tags_service, yandex_music_service
import main
assert main.app.version == "0.3.0", f"Unexpected version: {main.app.version}"
print("EXE:", sys.executable)
print("PREFIX:", sys.prefix)
print("FFMPEG:", imageio_ffmpeg.get_ffmpeg_exe())
print("APP_VERSION:", main.app.version)
print("PORTABLE_PYTHON_OK")
"@
  $Output = $TestScript | & $PortableExe -
  if ($LASTEXITCODE -ne 0) {
    throw "Isolated portable Python verification failed with exit code $LASTEXITCODE"
  }
  Write-Host ($Output -join "`n")
  if (-not ($Output -match 'PORTABLE_PYTHON_OK')) {
    throw "Verification marker missing"
  }
} finally {
  $env:PATH = $OrigPath
  $env:PYTHONNOUSERSITE = $OrigNoUser
}

$SizeMB = [Math]::Round(((Get-ChildItem -Path $RuntimeDir -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB), 1)
Write-Host "Done! Portable runtime size: $SizeMB MB"
