<#
.SYNOPSIS
  Launch FORGE in integrated local stack mode (FastAPI authoritative backend + Vite same-origin proxy).
  Loads server/.env.local automatically if present; defaults to $0 scripted mode.
#>
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$serverPort = if ($env:FORGE_PORT) { $env:FORGE_PORT } else { "8000" }
Write-Host "Starting FORGE FastAPI server on http://127.0.0.1:$serverPort ..." -ForegroundColor Cyan

$apiProc = Start-Process -FilePath "uv" `
  -ArgumentList "run", "--project", "server", "--locked", "uvicorn", "forge_server.api.app:app", "--host", "127.0.0.1", "--port", $serverPort `
  -PassThru -NoNewWindow

try {
  Write-Host "Starting FORGE Vite frontend (connected mode) at http://127.0.0.1:5173/factory?mode=connected ..." -ForegroundColor Green
  pnpm dev
} finally {
  if ($apiProc -and -not $apiProc.HasExited) {
    Write-Host "Stopping FORGE FastAPI server (PID $($apiProc.Id))..." -ForegroundColor Yellow
    Stop-Process -Id $apiProc.Id -Force -ErrorAction SilentlyContinue
  }
}
