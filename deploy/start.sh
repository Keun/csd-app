#!/usr/bin/env bash
# Pi Planner starten. Op de Pi draait alleen de website (browsermodus):
# dit script bestaat nog zodat oude autostartregels blijven werken, en start
# altijd deploy/start-web.sh (server + Firefox op http://localhost:8765).
# De Electron-app wordt op de Pi nooit meer gestart.
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/start-web.sh" "$@"
