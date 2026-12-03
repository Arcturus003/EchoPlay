# Registers the YouTube helper with Chrome for the current user (no admin needed).
# Usage: powershell -ExecutionPolicy Bypass -File install.ps1 -ExtensionId <id from chrome://extensions>
# Needs node and yt-dlp on PATH. Remove with: install.ps1 -Uninstall
param([string]$ExtensionId, [switch]$Uninstall)
$name = 'com.echoplay.youtube'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
$manifest = Join-Path $PSScriptRoot "$name.json"

if ($Uninstall) {
    Remove-Item $key -ErrorAction SilentlyContinue
    Remove-Item $manifest -ErrorAction SilentlyContinue
    Write-Output 'Kaldirildi.'
    exit 0
}
if ($ExtensionId -notmatch '^[a-p]{32}$') { Write-Error 'ExtensionId gerekli (chrome://extensions sayfasindaki 32 harfli kimlik).'; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Warning 'node PATH uzerinde yok.' }
if (-not (Get-Command yt-dlp -ErrorAction SilentlyContinue)) { Write-Warning 'yt-dlp PATH uzerinde yok (pip install yt-dlp).' }

$json = @{
    name            = $name
    description     = 'EchoPlay YouTube helper (yt-dlp)'
    path            = (Join-Path $PSScriptRoot 'host.bat')
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[System.IO.File]::WriteAllText($manifest, $json, [System.Text.UTF8Encoding]::new($false))
New-Item $key -Force | Out-Null
Set-ItemProperty $key -Name '(default)' -Value $manifest
Write-Output "Kuruldu: $manifest"
