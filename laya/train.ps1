# Rebuilds the Pariksha intent dataset and fine-tunes Laya's multilingual checkpoint on it (CPU, ~20-40 min).
# Edit make_dataset.py (templates or the hand-written EVAL set) and re-run to improve the classifier.
# LAYA_HOME holds the Python venv and checkpoints (kept outside the repo; ~650 MB).
$layaHome = if ($env:LAYA_HOME) { $env:LAYA_HOME } else { Join-Path $env:USERPROFILE "pariksha-laya" }
$venv = Join-Path $layaHome ".venv"
$out = Join-Path $layaHome "checkpoints\pariksha-intent"
$env:USE_TF = "0"
$env:PYTHONIOENCODING = "utf-8"
$env:HF_HUB_DISABLE_SYMLINKS_WARNING = "1"

Set-Location $PSScriptRoot
& "$venv\Scripts\python.exe" -I make_dataset.py
& "$venv\Scripts\laya-train.exe" --data data\train.jsonl --eval data\eval.jsonl --base multilingual --out $out `
    --epochs 5 --micro-batch 8 --grad-accum 2 --shuffle-options --label-smoothing 0.05 --device cpu --seed 7
