<#
.SYNOPSIS
  Launch FORGE in no-key browser demo mode (100% local, zero backend, $0 spend).
#>
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "Starting FORGE Browser Demo at http://127.0.0.1:5173/factory ..." -ForegroundColor Cyan
pnpm dev
