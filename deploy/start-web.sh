#!/usr/bin/env bash
# Pi Planner in browsermodus (wordt aangeroepen door de autostart van het
# bureaublad): start de lokale server (node dist/main/web.js) en opent de
# kalender schermvullend in Firefox op http://localhost:<poort>.
# - Server gestopt met code 0 ("Sluit app"): Firefox sluiten en stoppen.
# - Server of Firefox gecrasht: opnieuw starten.
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/pi-planner"
LOG="$STATE_DIR/app.log"
SERVER_LOG="$STATE_DIR/server.log"
FIREFOX_LOG="$STATE_DIR/firefox.log"
PROFILE="$STATE_DIR/firefox-profiel"
PORT="${PI_PLANNER_PORT:-8765}"
URL="http://localhost:$PORT/"

mkdir -p "$STATE_DIR"
# Maar één keer tegelijk (bijv. als twee autostartregels dit script starten).
if command -v flock >/dev/null; then
  exec 9>"$STATE_DIR/start-web.lock"
  if ! flock -n 9; then
    echo "Pi Planner draait al." >&2
    exit 0
  fi
fi
log() { printf '%s start-web.sh: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"; }
die() {
  log "$*"
  echo "Pi Planner: $*" >&2
  exit 1
}

FIREFOX="$(command -v firefox || command -v firefox-esr || true)"
[ -n "$FIREFOX" ] || die "Firefox ontbreekt. Draai: bash $APP_DIR/deploy/install.sh"
# Na alleen "git pull" is de browsermodus misschien nog niet gebouwd.
if [ ! -f "$APP_DIR/dist/main/web.js" ] && [ -d "$APP_DIR/node_modules" ]; then
  log "browsermodus nog niet gebouwd: npm run build"
  (cd "$APP_DIR" && npm run build >>"$LOG" 2>&1) || log "bouwen mislukt"
fi
[ -f "$APP_DIR/dist/main/web.js" ] || die "app niet gebouwd. Draai: bash $APP_DIR/deploy/install.sh"

# Eigen Firefox-profiel: geen welkomstpagina's, geen "sessie herstellen",
# geen updatemeldingen, Ctrl+Q sluit Firefox niet.
mkdir -p "$PROFILE"
cat >"$PROFILE/user.js" <<'EOF'
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.sessionstore.max_resumed_crashes", 0);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("startup.homepage_welcome_url", "");
user_pref("startup.homepage_welcome_url.additional", "");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("trailhead.firstrun.didSeeAboutWelcome", true);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("app.update.auto", false);
user_pref("app.update.enabled", false);
user_pref("browser.quitShortcut.disabled", true);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.translations.automaticallyPopup", false);
user_pref("extensions.pocket.enabled", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("browser.download.panel.shown", true);
user_pref("signon.rememberSignons", false);
EOF

server_pid=""
firefox_pid=""

stop_all() {
  [ -n "$firefox_pid" ] && kill "$firefox_pid" 2>/dev/null
  [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null
  wait 2>/dev/null
}
trap 'log "gestopt (signaal)"; stop_all; exit 0' TERM INT HUP

start_server() {
  [ -f "$SERVER_LOG" ] && mv -f "$SERVER_LOG" "$SERVER_LOG.1"
  log "server starten (poort $PORT)"
  node "$APP_DIR/dist/main/web.js" >"$SERVER_LOG" 2>&1 &
  server_pid=$!
  # Wachten tot de server antwoordt (een Pi 3 is traag).
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null "${URL}api/info" 2>/dev/null && return 0
    kill -0 "$server_pid" 2>/dev/null || return 1
    sleep 1
  done
  return 1
}

start_firefox() {
  [ -f "$FIREFOX_LOG" ] && mv -f "$FIREFOX_LOG" "$FIREFOX_LOG.1"
  log "Firefox starten"
  "$FIREFOX" --kiosk --no-remote --profile "$PROFILE" "$URL" >"$FIREFOX_LOG" 2>&1 &
  firefox_pid=$!
}

cd "$APP_DIR"
sleep 3

crashes=0
first_crash=0
while true; do
  if [ -z "$server_pid" ] || ! kill -0 "$server_pid" 2>/dev/null; then
    start_server || log "server antwoordt niet (zie $SERVER_LOG)"
  fi
  if [ -z "$firefox_pid" ] || ! kill -0 "$firefox_pid" 2>/dev/null; then
    start_firefox
  fi

  # Wachten tot de server of Firefox stopt.
  exited=""
  wait -n -p exited "$server_pid" "$firefox_pid"
  code=$?

  if [ "$exited" = "$server_pid" ]; then
    server_pid=""
    if [ "$code" -eq 0 ]; then
      log "server gestopt met code 0 (\"Sluit app\"): Firefox sluiten"
      stop_all
      exit 0
    fi
    log "server gestopt met code $code: opnieuw starten"
    # Firefox ook opnieuw, zodat de pagina vers laadt.
    [ -n "$firefox_pid" ] && kill "$firefox_pid" 2>/dev/null
    wait "$firefox_pid" 2>/dev/null
    firefox_pid=""
  else
    firefox_pid=""
    log "Firefox gesloten (code $code): opnieuw openen"
  fi

  now=$(date +%s)
  if [ $((now - first_crash)) -gt 120 ]; then
    crashes=0
    first_crash=$now
  fi
  crashes=$((crashes + 1))
  if [ "$crashes" -ge 5 ]; then
    log "vaak achter elkaar gestopt: over 60 s opnieuw"
    sleep 60
    crashes=0
  else
    sleep 3
  fi
done
