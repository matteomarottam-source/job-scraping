#!/usr/bin/env bash
# jobhunt: installazione su Mac (e Linux, al meglio).
#
#   curl -fsSL https://raw.githubusercontent.com/matteomarottam-source/job-scraping/main/install.sh | bash
#
# Rilanciarlo aggiorna l'app: scarica la versione nuova e lascia stare i tuoi dati.
#   app:   ~/jobhunt        (o $JOBHUNT_APP)
#   dati:  ~/jobhunt-data   (o $JOBHUNT_HOME): CV, profilo, offerte, candidature

set -Eeuo pipefail

REPO_URL="https://github.com/matteomarottam-source/job-scraping.git"
APP_DIR="${JOBHUNT_APP:-$HOME/jobhunt}"
DATA_DIR="${JOBHUNT_HOME:-$HOME/jobhunt-data}"
OS="$(uname -s)"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33m!  %s\033[0m\n' "$*"; }
die() { printf '\033[31mX  %s\033[0m\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
ask() { # ask "domanda" -> risposta (legge dal terminale anche con curl | bash)
  local answer=""
  if [ -r /dev/tty ]; then read -r -p "$1 " answer </dev/tty || true; fi
  printf '%s' "$answer"
}
STEP="preparazione"
step() { STEP="$2"; say "Passo $1 di 5: $2"; }
# any command that fails stops the script: say where, so the message is not just the last error
trap 'printf "\n\033[31mX  L’installazione si è fermata durante: %s.\033[0m\n   Leggi il messaggio qui sopra, poi rilancia lo stesso comando: riparte da dove serve.\n" "$STEP" >&2' ERR

# Homebrew asks for the Mac password through sudo: with `curl | bash` the script's input is the
# download, not the keyboard, so it must read from the terminal (/dev/tty) and the user must be an admin.
install_homebrew() {
  if ! id -Gn | tr ' ' '\n' | grep -qx admin; then
    die "Per installare Homebrew serve un utente amministratore del Mac. Accedi con un account amministratore (o chiedi a chi lo è di installare Homebrew da https://brew.sh) e rilancia."
  fi
  if [ ! -r /dev/tty ]; then
    die "Non riesco a chiederti la password del Mac da qui. Installa Homebrew a parte da https://brew.sh, poi rilancia questo comando."
  fi
  say "Installo Homebrew: ti chiederà la password del Mac (mentre la scrivi non compare nulla, è normale)"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" </dev/tty
}

# ---------------------------------------------------------------- 1. programmi necessari
step 1 "programmi necessari (git, Node.js, uv, Tectonic)"
if [ "$OS" = "Darwin" ]; then
  if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; fi
  if [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi
  if ! have brew; then
    install_homebrew
    if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; fi
    if [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi
    have brew || die "Homebrew non risulta installato. Installalo da https://brew.sh e rilancia questo comando."
  fi
  for pkg in git node uv tectonic; do
    if have "$pkg"; then echo "   $pkg: già presente"; else echo "   $pkg: lo installo"; brew install "$pkg"; fi
  done
else
  have git || die "Installa git (es. sudo apt install git) e rilancia."
  have node || die "Installa Node.js 22 o più recente (https://nodejs.org) e rilancia."
  if ! have uv; then
    curl -LsSf https://astral.sh/uv/install.sh | sh
    export PATH="$HOME/.local/bin:$PATH"
  fi
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 13 ]; }; then
  die "Serve Node.js 22.13 o più recente (hai $(node -v)). Aggiornalo e rilancia."
fi

# ---------------------------------------------------------------- 2. l'app
step 2 "scarico l'app"
if [ -d "$APP_DIR/.git" ]; then
  say "Aggiorno l'app in $APP_DIR"
  git -C "$APP_DIR" pull --ff-only
else
  say "Scarico l'app in $APP_DIR"
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

if [ "$OS" != "Darwin" ] && ! have tectonic && [ ! -x tools/tectonic ]; then
  say "Installo Tectonic (per creare i PDF) in $APP_DIR/tools"
  mkdir -p tools
  (cd tools && curl --proto '=https' --tlsv1.2 -fsSL https://drop-sh.fullyjustified.net | sh)
fi

say "Installo le dipendenze (qualche minuto la prima volta)"
STEP="installazione delle dipendenze"
uv sync --extra jobspy
npm --prefix web install --no-audit --no-fund
npm --prefix web run build

# ---------------------------------------------------------------- 3. l'agente AI
step 3 "agente AI"
mkdir -p "$DATA_DIR"
AGENT=""
if [ -f "$DATA_DIR/settings.json" ]; then
  AGENT="$(node -e 'try{process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).agent||"")}catch{}' "$DATA_DIR/settings.json")"
fi
if [ -z "$AGENT" ]; then
  say "Quale agente AI usi? Serve il tuo abbonamento (Claude Pro/Max, ChatGPT Plus/Pro, o un account Google)."
  echo "  1) Claude Code   (consigliato)"
  echo "  2) Codex CLI     (ChatGPT)"
  echo "  3) Gemini CLI    (Google)"
  case "$(ask 'Scegli 1, 2 o 3 [1]:')" in
    2) AGENT=codex ;;
    3) AGENT=gemini ;;
    *) AGENT=claude ;;
  esac
  printf '{\n  "agent": "%s"\n}\n' "$AGENT" >"$DATA_DIR/settings.json"
fi

case "$AGENT" in
  codex) have codex || npm install -g @openai/codex ;;
  gemini) have gemini || npm install -g @google/gemini-cli ;;
  *) have claude || curl -fsSL https://claude.ai/install.sh | bash ;;
esac

# ---------------------------------------------------------------- 4. prova dei PDF
step 4 "prova dei PDF (la prima volta Tectonic scarica i suoi pacchetti)"
if JOBHUNT_HOME="$DATA_DIR" uv run jobhunt-cv build cv/example/profiles/example.yaml \
    --master cv/example/master_profile.yaml --out "$DATA_DIR/output/esempio" >/dev/null; then
  echo "   OK: $DATA_DIR/output/esempio"
else
  warn "Il CV di esempio non è uscito: i PDF potrebbero non funzionare. Riprova più tardi rilanciando l'installazione."
fi

# ---------------------------------------------------------------- 5. icona per avviarlo
step 5 "icona per avviarlo"
LAUNCHER=""
if [ "$OS" = "Darwin" ]; then
  LAUNCHER="$HOME/Desktop/jobhunt.command"
  cat >"$LAUNCHER" <<EOF
#!/bin/bash
# Avvia jobhunt e apre il browser. Chiudi questa finestra per spegnerlo.
cd "$APP_DIR" && JOBHUNT_HOME="$DATA_DIR" npm start
EOF
  chmod +x "$LAUNCHER"
fi

trap - ERR
say "Installazione completata"
echo "App:        $APP_DIR"
echo "Tuoi dati:  $DATA_DIR"
echo ""
echo "Ancora due passi:"
echo "  1. Accedi all'agente una volta: apri il Terminale, scrivi '$AGENT' e segui le istruzioni per il login."
if [ -n "$LAUNCHER" ]; then
  echo "  2. Fai doppio clic su 'jobhunt' sulla Scrivania ($LAUNCHER): si apre nel browser."
  echo "     La prima volta macOS può chiedere conferma: clic destro sull'icona > Apri."
  echo "     Poi vai in Impostazioni e carica il tuo CV."
else
  echo "  2. Avvia con:  cd $APP_DIR && JOBHUNT_HOME=$DATA_DIR npm start   e carica il tuo CV da Impostazioni."
fi
echo "I tuoi dati restano in $DATA_DIR. Per aggiornare l'app, rilancia questo comando di installazione."
