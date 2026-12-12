# Starts everything the Pariksha website needs: Laya classifier, ngrok tunnel and n8n.
# Usage: stop any running n8n first, then run  .\start-pariksha.ps1
#        .\start-pariksha.ps1 -SyncVercel   also points the Vercel site at the current ngrok URL and redeploys
# ngrok is found via $env:NGROK_EXE, then PATH, then ..\..\ngrok-v3-stable-windows-amd64\ngrok.exe
param([switch]$SyncVercel)

$laya = Join-Path $PSScriptRoot "laya\serve.ps1"
$web = Join-Path $PSScriptRoot "web"

$ngrok = $env:NGROK_EXE
if (-not $ngrok) { $ngrok = (Get-Command ngrok -ErrorAction SilentlyContinue).Source }
if (-not $ngrok) { $ngrok = Join-Path $PSScriptRoot "..\..\ngrok-v3-stable-windows-amd64\ngrok.exe" }
if (-not (Test-Path $ngrok)) {
    Write-Error "ngrok not found. Install it, add it to PATH, or set `$env:NGROK_EXE to ngrok.exe"
    exit 1
}

function Test-Port($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }

# 1. Laya intent classifier (own window; first start loads the model for ~20 s)
if (-not (Test-Port 8000)) {
    Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$laya`"" -WindowStyle Minimized
    Write-Host "Starting Laya on http://127.0.0.1:8000 ..." -ForegroundColor Yellow
}

# 2. ngrok tunnel for the n8n webhooks
if (-not (Get-Process ngrok -ErrorAction SilentlyContinue)) {
    Start-Process $ngrok -ArgumentList "http 5678"
}
$url = $null
for ($i = 0; $i -lt 20 -and -not $url; $i++) {
    Start-Sleep -Seconds 1
    try {
        $url = (Invoke-RestMethod http://127.0.0.1:4040/api/tunnels).tunnels |
            Where-Object { $_.public_url -like 'https://*' } |
            Select-Object -First 1 -ExpandProperty public_url
    } catch {}
}
if (-not $url) {
    Write-Error "ngrok did not start - check the ngrok window for errors"
    exit 1
}
Write-Host "Public webhook URL: $url" -ForegroundColor Green
Write-Host "Vercel N8N_WEBHOOK_BASE should be: $url/webhook" -ForegroundColor Green
Write-Host "Editor: http://localhost:5678" -ForegroundColor Green

# 3. optional: point the website at this tunnel
if ($SyncVercel) {
    Push-Location $web
    vercel env rm N8N_WEBHOOK_BASE production -y 2>$null | Out-Null
    "$url/webhook" | vercel env add N8N_WEBHOOK_BASE production | Out-Null
    vercel deploy --prod --yes | Select-Object -Last 1
    Pop-Location
}

# 4. n8n
# The PDF library workflow reads and writes textbook records under PARIKSHA_LIB_DIR.
# Forward slashes: n8n's file selector is a glob, and backslashes break globs.
$env:PARIKSHA_LIB_DIR = (Join-Path $PSScriptRoot "rag-library") -replace '\\', '/'
$env:N8N_BLOCK_ENV_ACCESS_IN_NODE = "false"
$env:WEBHOOK_URL = "$url/"
$env:N8N_PROXY_HOPS = "1"   # ngrok is a reverse proxy; avoids X-Forwarded-For errors
n8n start
