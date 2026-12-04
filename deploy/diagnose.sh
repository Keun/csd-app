#!/usr/bin/env bash
# Pi Planner: verzamelt informatie om te zien waarom de app niet (automatisch)
# start. Verandert niets. Links in logboeken worden vervangen door <link>, en
# van config.json worden alleen de veldnamen getoond.
#
#   bash ~/pi-planner/deploy/diagnose.sh
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/pi-planner"
CONFIG_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/pi-planner/config.json"

section() { printf '\n===== %s =====\n' "$*"; }
mask() { sed -E 's#(https?|webcal)://[^[:space:]"]*#<link>#g'; }
show() {
  local f="$1"
  if [ -e "$f" ]; then
    printf -- '--- %s\n' "$f"
    mask <"$f"
  else
    printf -- '--- %s (bestaat niet)\n' "$f"
  fi
}

section "Systeem"
uname -m
(. /etc/os-release && echo "$PRETTY_NAME")
echo "gebruiker: $(id -un)  thuismap: $HOME"
echo "project:   $APP_DIR"
echo "model:     $(tr -d '\0' </proc/device-tree/model 2>/dev/null || echo onbekend)"
echo "geheugen:  $(free -h 2>/dev/null | awk '/^Mem:/ {print $2}')"

section "Grafisch"
ls -la /dev/dri 2>&1
echo "groepen: $(id -nG)"
if command -v eglinfo >/dev/null; then
  eglinfo -B 2>/dev/null | grep -iE 'platform|renderer|version' | head -n 20
else
  echo "(eglinfo niet geïnstalleerd: sudo apt install mesa-utils)"
fi
grep -hE 'Grafisch|GPU|hardwareversnelling|Venster' "$STATE_DIR/app.log" 2>/dev/null | tail -n 10

section "Sessie (dit terminalvenster)"
echo "XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-}  XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-}"
echo "WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}  DISPLAY=${DISPLAY:-}"
grep -hsE '^\s*(autologin-user|autologin-session|user-session)\s*=' /etc/lightdm/lightdm.conf
ls /usr/share/wayland-sessions /usr/share/xsessions 2>/dev/null
echo "--- draaiende bureaubladprocessen:"
pgrep -af 'labwc|wayfire|lxsession|Xorg|lwrespawn' || echo "(geen gevonden)"

section "Autostart"
show "$HOME/.config/labwc/autostart"
show /etc/xdg/labwc/autostart
if [ -f "$HOME/.config/wayfire.ini" ]; then
  echo "--- ~/.config/wayfire.ini [autostart]:"
  sed -n '/^\[autostart\]/,/^\[/p' "$HOME/.config/wayfire.ini"
fi
ls -la "$HOME/.config/autostart" 2>/dev/null
show "$HOME/.config/autostart/pi-planner.desktop"
for f in /usr/bin/labwc-pi /usr/bin/startlabwc-pi; do [ -f "$f" ] && show "$f"; done

section "App"
ls -la "$APP_DIR/deploy/start.sh" "$APP_DIR/deploy/start-web.sh"
ls -la "$APP_DIR/dist/main/web.js" 2>&1
echo "firefox: $(command -v firefox || command -v firefox-esr || echo 'niet gevonden')"
ls -la "$APP_DIR/dist/main/index.js" 2>&1
ls -la "$APP_DIR/node_modules/electron/dist/electron" 2>&1
ls -la "$APP_DIR/node_modules/electron/dist/chrome-sandbox" 2>&1
echo "node: $(node --version 2>&1)"
echo "user namespaces: $(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || echo onbekend)"
echo "--- draait de app?"
pgrep -af 'deploy/start|electron/dist/electron|dist/main/web.js|firefox' || echo "(nee)"
echo "--- antwoordt de server? $(curl -fsS -o /dev/null -w '%{http_code}' "http://localhost:${PI_PLANNER_PORT:-8765}/api/info" 2>/dev/null || echo nee)"

section "Instellingen"
if [ -f "$CONFIG_FILE" ]; then
  node -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      console.log("geldige JSON; velden:", Object.keys(c).join(", "));
      console.log("agendaFolder:", c.agendaFolder);
    } catch (e) { console.log("ONGELDIG:", e.message); }
  ' "$CONFIG_FILE"
else
  echo "$CONFIG_FILE bestaat niet"
fi

section "Logboeken (laatste regels)"
for f in app.log server.log firefox.log console.log console.log.1; do
  if [ -f "$STATE_DIR/$f" ]; then
    printf -- '--- %s\n' "$STATE_DIR/$f"
    tail -n 40 "$STATE_DIR/$f" | mask
  else
    printf -- '--- %s (bestaat niet)\n' "$STATE_DIR/$f"
  fi
done
