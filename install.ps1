# jobhunt: installazione su Windows 10/11. Apri PowerShell e incolla:
#
#   irm https://raw.githubusercontent.com/matteomarottam-source/job-scraping/main/install.ps1 | iex
#
# Rilanciarlo aggiorna l'app: scarica la versione nuova e lascia stare i tuoi dati.
#   app:   %USERPROFILE%\jobhunt        (o $env:JOBHUNT_APP)
#   dati:  %USERPROFILE%\jobhunt-data   (o $env:JOBHUNT_HOME): CV, profilo, offerte, candidature

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$RepoUrl = 'https://github.com/matteomarottam-source/job-scraping.git'
$AppDir = if ($env:JOBHUNT_APP) { $env:JOBHUNT_APP } else { Join-Path $HOME 'jobhunt' }
$DataDir = if ($env:JOBHUNT_HOME) { $env:JOBHUNT_HOME } else { Join-Path $HOME 'jobhunt-data' }

function Say($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Warn($text) { Write-Host "!  $text" -ForegroundColor Yellow }
function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe $($arguments -join ' ') non è riuscito (codice $LASTEXITCODE)" }
}
function Write-Utf8($path, $text) { [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false)) }

# ---------------------------------------------------------------- 1. programmi necessari
Say 'Controllo i programmi necessari (git, Node.js, uv)'
if (-not (Have winget)) {
  throw "Manca winget: installa 'App Installer' dal Microsoft Store e rilancia."
}
$packages = [ordered]@{ git = 'Git.Git'; node = 'OpenJS.NodeJS.LTS'; uv = 'astral-sh.uv' }
foreach ($cmd in $packages.Keys) {
  if (-not (Have $cmd)) {
    Say "Installo $cmd"
    Run winget @('install', '--id', $packages[$cmd], '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements')
    Refresh-Path
  }
}
$nodeVersion = [version](node -p 'process.versions.node')
if ($nodeVersion -lt [version]'22.13.0') { throw "Serve Node.js 22.13 o più recente (hai $nodeVersion): aggiornalo e rilancia." }

# ---------------------------------------------------------------- 2. l'app
if (Test-Path (Join-Path $AppDir '.git')) {
  Say "Aggiorno l'app in $AppDir"
  Run git @('-C', $AppDir, 'pull', '--ff-only')
} else {
  Say "Scarico l'app in $AppDir"
  Run git @('clone', '--depth', '1', $RepoUrl, $AppDir)
}
Set-Location $AppDir

$tectonic = Join-Path $AppDir 'tools\tectonic.exe'
if (-not (Have tectonic) -and -not (Test-Path $tectonic)) {
  Say 'Installo Tectonic (per creare i PDF)'
  $release = Invoke-RestMethod 'https://api.github.com/repos/tectonic-typesetting/tectonic/releases/latest' -Headers @{ 'User-Agent' = 'jobhunt-installer' }
  $asset = $release.assets | Where-Object { $_.name -like '*x86_64-pc-windows-msvc.zip' } | Select-Object -First 1
  if (-not $asset) { throw 'Non trovo Tectonic per Windows: riprova più tardi.' }
  $zip = Join-Path $env:TEMP $asset.name
  Invoke-WebRequest $asset.browser_download_url -OutFile $zip
  New-Item -ItemType Directory -Force (Join-Path $AppDir 'tools') | Out-Null
  Expand-Archive $zip -DestinationPath (Join-Path $AppDir 'tools') -Force
  Remove-Item $zip
}

Say 'Installo le dipendenze (qualche minuto la prima volta)'
Run uv @('sync', '--extra', 'jobspy')
Run npm @('--prefix', 'web', 'install', '--no-audit', '--no-fund')
Run npm @('--prefix', 'web', 'run', 'build')

# ---------------------------------------------------------------- 3. l'agente AI
New-Item -ItemType Directory -Force $DataDir | Out-Null
$settingsFile = Join-Path $DataDir 'settings.json'
$agent = ''
if (Test-Path $settingsFile) {
  try { $agent = (Get-Content $settingsFile -Raw | ConvertFrom-Json).agent } catch { $agent = '' }
}
if (-not $agent) {
  Say 'Quale agente AI usi? Serve il tuo abbonamento (Claude Pro/Max, ChatGPT Plus/Pro, o un account Google).'
  Write-Host '  1) Claude Code   (consigliato)'
  Write-Host '  2) Codex CLI     (ChatGPT)'
  Write-Host '  3) Gemini CLI    (Google)'
  $choice = Read-Host 'Scegli 1, 2 o 3 [1]'
  $agent = switch ($choice) { '2' { 'codex' } '3' { 'gemini' } default { 'claude' } }
  Write-Utf8 $settingsFile "{`n  `"agent`": `"$agent`"`n}`n"
}
switch ($agent) {
  'codex' { if (-not (Have codex)) { Run npm @('install', '-g', '@openai/codex') } }
  'gemini' { if (-not (Have gemini)) { Run npm @('install', '-g', '@google/gemini-cli') } }
  default { if (-not (Have claude)) { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression } }
}
Refresh-Path

# ---------------------------------------------------------------- 4. prova dei PDF
Say 'Provo a creare un CV di esempio (la prima volta Tectonic scarica i suoi pacchetti)'
$env:JOBHUNT_HOME = $DataDir
& uv run jobhunt-cv build cv/example/profiles/example.yaml --master cv/example/master_profile.yaml --out (Join-Path $DataDir 'output\esempio') | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Host "   OK: $(Join-Path $DataDir 'output\esempio')" }
else { Warn "Il CV di esempio non è uscito: i PDF potrebbero non funzionare. Riprova più tardi rilanciando l'installazione." }

# ---------------------------------------------------------------- 5. icona per avviarlo
$launcher = Join-Path ([Environment]::GetFolderPath('Desktop')) 'jobhunt.cmd'
Write-Utf8 $launcher "@echo off`r`nrem Avvia jobhunt e apre il browser. Chiudi questa finestra per spegnerlo.`r`ncd /d `"$AppDir`"`r`nset `"JOBHUNT_HOME=$DataDir`"`r`nnpm start`r`n"

Say 'Fatto!'
Write-Host 'Ancora due passi:'
Write-Host "  1. Accedi all'agente una volta: apri PowerShell, scrivi '$agent' e segui le istruzioni per il login."
Write-Host "  2. Fai doppio clic su 'jobhunt' sul Desktop: si apre nel browser. Carica il tuo CV da Impostazioni."
Write-Host "I tuoi dati restano in $DataDir. Per aggiornare l'app, rilancia questo comando di installazione."
