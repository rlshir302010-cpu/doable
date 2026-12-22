# Installs (or updates) the packaged app for the current user and creates Start menu + desktop shortcuts.
# Your tasks are stored separately (in %APPDATA%\Doable), so reinstalling never touches them.
$ErrorActionPreference = 'Stop'

$source = Join-Path $PSScriptRoot '..\out\Doable-win32-x64'
$target = Join-Path $env:LOCALAPPDATA 'Programs\Doable'

if (-not (Test-Path (Join-Path $source 'Doable.exe'))) {
  throw "Packaged app not found in $source. Run 'npm run package' first."
}

# A running copy keeps its files locked, so close it before replacing them.
Get-Process -Name 'Doable' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800

if (Test-Path $target) { Remove-Item $target -Recurse -Force }
New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
Copy-Item $source $target -Recurse

# The app creates its own shortcuts (so Windows notifications show the right name and icon).
# ELECTRON_RUN_AS_NODE (set inside editors like VS Code) would stop the app from opening a window.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process (Join-Path $target 'Doable.exe') -ArgumentList '--create-shortcuts'
Write-Host "Doable installed to $target"
