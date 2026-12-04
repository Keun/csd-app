#!/usr/bin/env bash
# Pi Planner starten (wordt aangeroepen door de autostart van het bureaublad).
# Wacht kort tot netwerk en compositor klaar zijn, start de gebouwde app
# schermvullend en herstart hem na een crash.
# Exit-code 0 = de gebruiker koos "Sluit app" (of de Pi gaat uit): niet herstarten.
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Standaard draait Pi Planner in de browser (start-web.sh). Alleen als de
# Electron-app gekozen is (PI_PLANNER_MODE=electron, of "electron" in
# ~/.config/pi-planner/modus via install.sh) start dit script Electron. Zo
# komt ook een oude autostartregel die start.sh aanroept in de browser uit.
MODE_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/pi-planner/modus"
mode="${PI_PLANNER_MODE:-$(cat "$MODE_FILE" 2>/dev/null || echo browser)}"
if [ "$mode" != "electron" ]; then
  exec "$APP_DIR/deploy/start-web.sh" "$@"
fi
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/pi-planner"
LOG="$STATE_DIR/app.log"
CONSOLE_LOG="$STATE_DIR/console.log"
# Het Electron-programma zelf (niet de Node-wrapper in .bin), zodat een
# stopsignaal direct bij de app aankomt.
ELECTRON="$APP_DIR/node_modules/electron/dist/electron"

mkdir -p "$STATE_DIR"
# De app weet zo dat start.sh hem herstart (zie exit-code 75 hieronder).
export PI_PLANNER_SUPERVISED=1
log() { printf '%s start.sh: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"; }

child=""
stop() {
  log "gestopt (signaal)"
  [ -n "$child" ] && kill "$child" 2>/dev/null
  exit 0
}
trap stop TERM INT HUP

# Electron-programma nog niet gedownload (Electron 45+ doet dat niet bij
# npm ci)? Dan nu ophalen.
if [ ! -e "$ELECTRON" ] && [ -f "$APP_DIR/node_modules/electron/install.js" ]; then
  log "Electron-programma ontbreekt; downloaden"
  node "$APP_DIR/node_modules/electron/install.js" >>"$LOG" 2>&1 || log "downloaden mislukt"
fi

for required in "$ELECTRON" "$APP_DIR/dist/main/index.js"; do
  if [ ! -e "$required" ]; then
    msg="app niet (goed) gebouwd: $required ontbreekt. Draai: bash $APP_DIR/deploy/install.sh"
    log "$msg"
    echo "Pi Planner: $msg" >&2
    exit 1
  fi
done

cd "$APP_DIR"
sleep 3

crashes=0
first_crash=0
while true; do
  # Uitvoer van Electron/Chromium per start bewaren (vorige start in .1).
  [ -f "$CONSOLE_LOG" ] && mv -f "$CONSOLE_LOG" "$CONSOLE_LOG.1"
  log "app starten"
  # Zonder --windowed start de app in kioskmodus. Wayland waar mogelijk.
  "$ELECTRON" . --ozone-platform-hint=auto >"$CONSOLE_LOG" 2>&1 &
  child=$!
  wait "$child"
  code=$?
  child=""

  if [ "$code" -eq 0 ]; then
    log "app gesloten (code 0): niet herstarten"
    break
  fi

  # 75 = de app meldt dat de GPU niet werkt: direct zonder hardwareversnelling.
  if [ "$code" -eq 75 ]; then
    export PI_PLANNER_GPU=off
    log "GPU werkt niet: opnieuw starten zonder hardwareversnelling"
    continue
  fi

  now=$(date +%s)
  if [ $((now - first_crash)) -gt 120 ]; then
    crashes=0
    first_crash=$now
  fi
  crashes=$((crashes + 1))
  # Stopt de app steeds meteen (bijv. "GPU process isn't usable")? Dan verder
  # zonder hardwareversnelling; bij de volgende herstart van de Pi wordt
  # het weer eerst met de GPU geprobeerd.
  if [ "$crashes" -ge 2 ] && [ "${PI_PLANNER_GPU:-}" != "off" ]; then
    export PI_PLANNER_GPU=off
    log "app stopt herhaaldelijk (code $code): verder zonder hardwareversnelling"
    sleep 2
    continue
  fi
  if [ "$crashes" -ge 5 ]; then
    log "app gestopt met code $code (vaak achter elkaar): over 60 s opnieuw"
    sleep 60
    crashes=0
  else
    log "app gestopt met code $code: over 5 s opnieuw"
    sleep 5
  fi
done
