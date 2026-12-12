# Starts the Laya intent classifier for n8n on http://127.0.0.1:8000
# (POST /v1/systemone, GET /health). Serves the fine-tuned "pariksha" checkpoint when it exists.
# LAYA_HOME holds the Python venv and checkpoints (kept outside the repo; ~650 MB).
$layaHome = if ($env:LAYA_HOME) { $env:LAYA_HOME } else { Join-Path $env:USERPROFILE "pariksha-laya" }
$venv = Join-Path $layaHome ".venv"
$checkpoint = Join-Path $layaHome "checkpoints\pariksha-intent"

$env:USE_TF = "0"
$env:HF_HUB_DISABLE_TELEMETRY = "1"
$env:HF_HUB_DISABLE_SYMLINKS_WARNING = "1"
$env:LAYA_HOST = "127.0.0.1"
$env:LAYA_PORT = "8000"
$env:LAYA_DEVICE = "cpu"
$env:LAYA_THREADS = "6"

if (Test-Path "$checkpoint\questions.json") {
    $env:LAYA_EXTRA_MODELS = (@{ pariksha = ($checkpoint -replace '\\', '/') } | ConvertTo-Json -Compress)
    $env:LAYA_MODELS = "pariksha"
    $env:LAYA_DEFAULT_MODEL = "pariksha"
} else {
    Write-Warning "Fine-tuned checkpoint not found at $checkpoint - n8n will fall back to the LLM classifier. Run laya\train.ps1 to create it."
    $env:LAYA_MODELS = "multilingual"
}

& "$venv\Scripts\laya-serve.exe"
