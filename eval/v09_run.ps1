# Run from the project root. A sealed cache is reusable for reporting only.
param([ValidateSet('source','split','train','valid','blind','cities','english','report','checks')] [string]$Stage = 'checks')
$ErrorActionPreference = 'Stop'
$main = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cache = "$main\eval\.cache"
$env:HF_HOME = "$cache\hf_home"
$env:TORCH_HOME = "$cache\torch_home"
$env:MODELSCOPE_CACHE = "$cache\modelscope"
$env:V09_CACHE = "$cache\v09_chinese_outfits"
$env:TEMP = $env:V09_CACHE
$env:TMP = $env:V09_CACHE
$env:XDG_CACHE_HOME = $env:V09_CACHE
$env:CUDA_CACHE_PATH = "$env:V09_CACHE\cuda"
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:npm_config_cache = "$env:V09_CACHE\npm"
$py = "$main\.venv-train\Scripts\python.exe"
New-Item -Force -ItemType Directory $env:V09_CACHE | Out-Null
if ($Stage -in @('source','split','train','blind') -and (Test-Path "$env:V09_CACHE\blind.lock")) {
  throw 'Sealed POG experiment. Use report to inspect the existing results.'
}
switch ($Stage) {
  'source' { & $py -X utf8 eval/v09_source.py }
  'split'  { & $py -X utf8 eval/v09_split.py }
  'train'  { & $py -X utf8 eval/v09_train.py }
  'valid'  { & $py -X utf8 eval/v09_evaluate.py }
  'blind'  { & $py -X utf8 eval/v09_evaluate.py --blind }
  'cities' { node --import tsx eval/v09_wardrobes.ts }
  'english' { node --import tsx eval/v09_english.ts }
  'report' { & $py -X utf8 eval/v09_report.py }
  'checks' {
    npx tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw 'Type check failed' }
    npm test
  }
}
if ($LASTEXITCODE -ne 0) { throw "v0.9 stage failed ($Stage)" }
