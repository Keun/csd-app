#!/usr/bin/env bash
# Pi Planner: zet een verse Raspberry Pi in één keer klaar.
#
#   bash deploy/install.sh
#
# De kalender draait als website in Firefox (http://localhost:8765, via
# deploy/start-web.sh). De Electron-app wordt op de Pi niet meer gestart.
#
# Draai als de gewone gebruiker (niet met sudo); het script vraagt zelf om
# sudo waar nodig. Mag vaker draaien: wat al klaar is, wordt overgeslagen.
set -Eeuo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USER_NAME="$(id -un)"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/pi-planner"
CONFIG_FILE="$CONFIG_DIR/config.json"
AGENDA_DIR="$HOME/Jaarplanning"
SHARE_NAME="Jaarplanning"
START_SCRIPT="$APP_DIR/deploy/start-web.sh"
SUDOERS_FILE="/etc/sudoers.d/010-pi-planner-poweroff"
NODE_MAJOR=22
NODE_MIN="22.12.0"
STEPS=9
step_no=0

step() {
  step_no=$((step_no + 1))
  printf '\n\033[1m==> Stap %d/%d: %s\033[0m\n' "$step_no" "$STEPS" "$*"
}
info() { printf '    %s\n' "$*"; }
warn() { printf '    \033[33mLet op:\033[0m %s\n' "$*"; }
fail() {
  printf '\n\033[31mFout:\033[0m %s\n' "$*" >&2
  exit 1
}
trap 'fail "regel $LINENO mislukte (zie de melding hierboven; alles staat ook in $INSTALL_LOG)."' ERR

# Alle uitvoer ook in een logbestand, om bij problemen te kunnen delen.
INSTALL_LOG="${XDG_STATE_HOME:-$HOME/.local/state}/pi-planner/install.log"
mkdir -p "$(dirname "$INSTALL_LOG")"
exec > >(tee -a "$INSTALL_LOG") 2>&1
printf '\n##### install.sh %s #####\n' "$(date)"

# a >= b (versienummers)
version_ge() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$2" ]; }

apt_install() {
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@"
}

[ "$(id -u)" -ne 0 ] || fail "Draai dit script als de gewone gebruiker, zonder sudo: bash deploy/install.sh"

# --- 1. Controles ------------------------------------------------------------
step "Controleren of deze Pi geschikt is"
arch="$(uname -m)"
[ "$arch" = "aarch64" ] || fail "64-bit Raspberry Pi OS is nodig (uname -m geeft \"$arch\")."
os_version="$(. /etc/os-release && echo "${VERSION_ID:-0}")"
os_name="$(. /etc/os-release && echo "${PRETTY_NAME:-onbekend}")"
[ "${os_version%%.*}" -ge 12 ] 2>/dev/null ||
  fail "Raspberry Pi OS Bookworm (12) of nieuwer is nodig (gevonden: $os_name)."
if ! command -v labwc >/dev/null && ! command -v wayfire >/dev/null && ! command -v lxsession >/dev/null; then
  fail "Geen bureaublad gevonden. Installeer Raspberry Pi OS met desktop."
fi
info "$os_name, $arch, bureaublad aanwezig."
model="$(tr -d '\0' </proc/device-tree/model 2>/dev/null || echo onbekend)"
info "Model: $model"
case "$model" in
  "Raspberry Pi 4"* | "Raspberry Pi 5"* | "Raspberry Pi 400"* | "Raspberry Pi 500"*) ;;
  *)
    warn "Op dit model werkt de app zonder hardwareversnelling (de grafische chip kan geen OpenGL ES 3.0)."
    warn "De kalender werkt, maar Miro wordt traag. Aanbevolen: Raspberry Pi 4 of 5."
    ;;
esac
sudo -v || fail "sudo is nodig voor de installatie."

# --- 2. Node.js en git -------------------------------------------------------
step "Node.js $NODE_MAJOR (LTS) en git installeren"
current_node="$(node --version 2>/dev/null | sed 's/^v//' || true)"
if [ -n "$current_node" ] && version_ge "$current_node" "$NODE_MIN"; then
  info "Node.js $current_node is al aanwezig."
  apt_install git
else
  info "Node.js uit apt is te oud; installeren via NodeSource."
  sudo apt-get update
  apt_install ca-certificates curl gnupg git
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | sudo -E bash -
  apt_install nodejs
  info "Node.js $(node --version) geïnstalleerd."
fi
if command -v firefox >/dev/null || command -v firefox-esr >/dev/null; then
  info "Firefox is al aanwezig."
else
  info "Firefox installeren."
  sudo apt-get update
  apt_install firefox || apt_install firefox-esr
fi
apt_install curl

# --- 3. App bouwen -----------------------------------------------------------
step "App installeren en bouwen (npm ci, npm run build)"
cd "$APP_DIR"
npm ci --no-audit --no-fund
# Electron-app staat op de Pi uit: draaiende Electron stoppen en het
# Electron-programma weghalen (npm ci downloadt het niet opnieuw).
pkill -f "$APP_DIR/node_modules/electron/dist/electron" 2>/dev/null || true
rm -rf "$APP_DIR/node_modules/electron/dist"
npm run build
for required in "$APP_DIR/dist/renderer/index.html" "$APP_DIR/dist/main/web.js"; do
  [ -e "$required" ] || fail "Na het bouwen ontbreekt $required."
done
# Welke versie is gebouwd? (komt in het logboek van de app)
git -C "$APP_DIR" rev-parse --short HEAD >"$APP_DIR/dist/versie.txt" 2>/dev/null || true
chmod +x "$APP_DIR/deploy/start.sh" "$APP_DIR/deploy/start-web.sh"
info "Gebouwd in $APP_DIR/dist."

# --- 4. Automatisch inloggen, scherm niet op zwart ---------------------------
step "Automatisch inloggen en schermbeveiliging uitzetten"
if command -v raspi-config >/dev/null; then
  sudo raspi-config nonint do_boot_behaviour B4
  sudo raspi-config nonint do_blanking 1
  info "Automatisch inloggen op het bureaublad aan, scherm-blanking uit."
else
  warn "raspi-config niet gevonden; zet automatisch inloggen en blanking zelf in."
fi

# --- 5. Instellingen -----------------------------------------------------------
step "Instellingen ($CONFIG_FILE)"
mkdir -p "$CONFIG_DIR" "$AGENDA_DIR"
if [ -f "$CONFIG_FILE" ]; then
  info "Bestaat al; niet aangepast."
else
  miro_url=""
  ical_url=""
  if [ -t 0 ]; then
    read -r -p "    URL van je Miro-bord (optioneel, Enter = geen Miro): " miro_url || true
    read -r -p "    iCal-link (optioneel, Enter om over te slaan): " ical_url || true
  else
    warn "Geen toetsenbord-invoer; vul een Miro-URL eventueel later in $CONFIG_FILE in."
  fi
  # Via Node schrijven, zodat bijzondere tekens in links goed in de JSON komen.
  EXAMPLE="$APP_DIR/config.example.json" OUT="$CONFIG_FILE" MIRO_URL="$miro_url" ICAL_URL="$ical_url" \
    node -e '
      const fs = require("fs");
      const c = JSON.parse(fs.readFileSync(process.env.EXAMPLE, "utf8"));
      c.agendaFolder = "~/Jaarplanning";
      const miro = process.env.MIRO_URL.trim();
      const ical = process.env.ICAL_URL.trim();
      c.miroBoardUrl = miro; // leeg = geen Miro-paneel
      c.icalUrls = ical ? [ical] : [];
      fs.writeFileSync(process.env.OUT, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
    '
  chmod 600 "$CONFIG_FILE"
  info "Aangemaakt (agendamap: ~/Jaarplanning)."
fi

# --- 6. Autostart ----------------------------------------------------------------
step "Autostart instellen"
session="$(grep -hsE '^\s*(autologin-session|user-session)\s*=' /etc/lightdm/lightdm.conf | tail -n1 | cut -d= -f2 | tr -d '[:space:]' || true)"
case "$session" in
  *labwc*) compositor=labwc ;;
  *wayfire*) compositor=wayfire ;;
  ?*) compositor=x11 ;;
  *)
    if command -v labwc >/dev/null; then compositor=labwc
    elif command -v wayfire >/dev/null; then compositor=wayfire
    else compositor=x11
    fi
    ;;
esac

case "$compositor" in
  labwc)
    file="$HOME/.config/labwc/autostart"
    system_file=/etc/xdg/labwc/autostart
    mkdir -p "$(dirname "$file")"
    # Draait labwc met -m (--merge-config, zoals op Raspberry Pi OS Trixie), dan
    # voert hij de systeem-autostart (paneel, bureaublad) óók uit en hoort hier
    # alleen onze regel. Zonder -m vervangt dit bestand die van het systeem:
    # begin dan met een kopie ervan.
    if pgrep -a labwc | grep -qE -- '(^| )(-m|--merge-config)( |$)' ||
      grep -qsE 'labwc .*(-m|--merge-config)' /usr/bin/labwc-pi; then
      if [ -f "$file" ] && [ -f "$system_file" ]; then
        # Herstel: eerder gekopieerde systeemregels weghalen (anders alles dubbel).
        tmp="$(mktemp)"
        grep -vxF -f "$system_file" "$file" >"$tmp" || true
        cat "$tmp" >"$file"
        rm -f "$tmp"
      fi
    elif [ ! -f "$file" ] && [ -f "$system_file" ]; then
      cp "$system_file" "$file"
    fi
    # Andere modus eerder ingesteld? Die regel eerst weghalen.
    if [ -f "$file" ]; then
      sed -i '\#/deploy/start[-a-z]*\.sh#d' "$file"
    fi
    printf '%s &\n' "$START_SCRIPT" >>"$file"
    ;;
  wayfire)
    file="$HOME/.config/wayfire.ini"
    touch "$file"
    sed -i '/^pi_planner = /d' "$file"
    if ! grep -qF "$START_SCRIPT" "$file"; then
      if grep -q '^\[autostart\]' "$file"; then
        sed -i "/^\[autostart\]/a pi_planner = $START_SCRIPT" "$file"
      else
        printf '\n[autostart]\npi_planner = %s\n' "$START_SCRIPT" >>"$file"
      fi
    fi
    ;;
  x11)
    file="$HOME/.config/autostart/pi-planner.desktop"
    mkdir -p "$(dirname "$file")"
    cat >"$file" <<EOF
[Desktop Entry]
Type=Application
Name=Pi Planner
Comment=Planningsscherm
Exec=$START_SCRIPT
X-GNOME-Autostart-enabled=true
EOF
    ;;
esac
# Oude autostartregels van eerdere installaties opruimen: alleen
# start-web.sh mag de app starten (nooit Electron).
if [ "$compositor" != x11 ] && [ -f "$HOME/.config/autostart/pi-planner.desktop" ]; then
  rm -f "$HOME/.config/autostart/pi-planner.desktop"
  info "Oude autostart ~/.config/autostart/pi-planner.desktop verwijderd."
fi
for f in "$HOME"/.config/autostart/*.desktop; do
  [ -f "$f" ] && [ "$f" != "$file" ] || continue
  if grep -qE "$APP_DIR|electron" "$f"; then
    rm -f "$f"
    info "Oude autostart $f verwijderd."
  fi
done
lx_autostart="$HOME/.config/lxsession/LXDE-pi/autostart"
if [ -f "$lx_autostart" ] && grep -qF "$APP_DIR" "$lx_autostart"; then
  sed -i "\#$APP_DIR#d" "$lx_autostart"
  info "Oude regel uit $lx_autostart verwijderd."
fi
if crontab -l 2>/dev/null | grep -qF "$APP_DIR"; then
  { crontab -l 2>/dev/null | grep -vF "$APP_DIR" || true; } | crontab -
  info "Oude @reboot-regel uit crontab verwijderd."
fi
if systemctl --user is-enabled pi-planner.service >/dev/null 2>&1; then
  systemctl --user disable --now pi-planner.service >/dev/null 2>&1 || true
  info "Systemd-dienst pi-planner uitgezet (de autostart start de app)."
fi
rm -f "$CONFIG_DIR/modus"
info "Bureaublad: $compositor ($file), start $(basename "$START_SCRIPT")."

# Gebruikt het bureaublad de sneltoets zelf al? (SPEC: bekende valkuilen)
shortcut="$(node -e 'try{const c=require(process.argv[1]);console.log(c.shutdownShortcut||"Control+Alt+Q")}catch{console.log("Control+Alt+Q")}' "$CONFIG_FILE")"
if [ "$shortcut" = "Control+Alt+Q" ]; then
  if grep -qsiE 'key="C-A-q"' "$HOME/.config/labwc/rc.xml" /etc/xdg/labwc/rc.xml ||
    grep -qsiE '<ctrl>\s*<alt>\s*KEY_Q' "$HOME/.config/wayfire.ini"; then
    warn "Ctrl+Alt+Q is al in gebruik door het bureaublad. Kies een andere \"shutdownShortcut\" in $CONFIG_FILE."
  fi
fi

# --- 7. Uitzetten zonder wachtwoord ----------------------------------------------
step "Toestemming om de Pi uit te zetten"
# Mag het al zonder wachtwoord (polkit, ingelogde gebruiker)? pkcheck vraagt niets.
if command -v pkcheck >/dev/null &&
  pkcheck --action-id org.freedesktop.login1.power-off --process $$ >/dev/null 2>&1; then
  info "Uitzetten mag al zonder wachtwoord (polkit)."
elif sudo test -f "$SUDOERS_FILE"; then
  info "Sudoers-regel staat er al ($SUDOERS_FILE)."
else
  tmp="$(mktemp)"
  sed "s/__USER__/$USER_NAME/" "$APP_DIR/deploy/010-pi-planner-poweroff" >"$tmp"
  sudo visudo -cf "$tmp" >/dev/null || fail "De sudoers-regel is ongeldig; niets aangepast."
  sudo install -m 0440 -o root -g root "$tmp" "$SUDOERS_FILE"
  rm -f "$tmp"
  info "Sudoers-regel geïnstalleerd: alleen \"systemctl poweroff\" zonder wachtwoord."
fi
sudo visudo -c >/dev/null || fail "visudo -c meldt een fout in de sudoers-bestanden."

# --- 8. Netwerkmap voor de jaarplanning ---------------------------------------
step "Netwerkmap \"$SHARE_NAME\" (Samba) voor de Excel-jaarplanning"
apt_install samba
mkdir -p "$AGENDA_DIR"
if ! grep -q "^\[$SHARE_NAME\]" /etc/samba/smb.conf; then
  sudo tee -a /etc/samba/smb.conf >/dev/null <<EOF

# --- pi-planner: netwerkmap voor de Excel-jaarplanning ---
[$SHARE_NAME]
   comment = Jaarplanning voor Pi Planner
   path = $AGENDA_DIR
   valid users = $USER_NAME
   force user = $USER_NAME
   read only = no
   browseable = yes
   create mask = 0644
   directory mask = 0755
   veto files = /._*/.DS_Store/Thumbs.db/
   delete veto files = yes
# --- einde pi-planner ---
EOF
  info "Map gedeeld: $AGENDA_DIR"
else
  info "Map was al gedeeld."
fi
sudo testparm -s >/dev/null 2>&1 || fail "De Samba-instellingen kloppen niet (sudo testparm)."
if sudo pdbedit -L 2>/dev/null | cut -d: -f1 | grep -qx "$USER_NAME"; then
  info "Samba-wachtwoord voor $USER_NAME bestaat al."
elif [ -t 0 ]; then
  info "Kies een wachtwoord voor de netwerkmap (gebruiker: $USER_NAME):"
  sudo smbpasswd -a "$USER_NAME"
else
  warn "Stel later een wachtwoord in met: sudo smbpasswd -a $USER_NAME"
fi
sudo systemctl enable --now smbd >/dev/null
sudo systemctl restart smbd

# --- 9. Klaar ---------------------------------------------------------------------
step "Klaar"
host="$(hostname)"
info "Netwerkmap:  Mac: smb://$host.local/$SHARE_NAME   Windows: \\\\$host\\$SHARE_NAME"
info "Instellingen: $CONFIG_FILE"
info "Logboek:      ~/.local/state/pi-planner/app.log"
printf '\n\033[1mKlaar. Herstart met \033[0m\033[1;34msudo reboot\033[0m\n'
