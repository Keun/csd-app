# Pi Planner

Planningsscherm voor de Raspberry Pi. Links de jaarplanning uit een Excel-bestand,
rechts een bedienbaar Miro-bord. Met **Ctrl+Alt+Q** zet je de Pi netjes uit.

- De jaarplanning komt uit het nieuwste `.xlsx`-bestand in de netwerkmap
  **Jaarplanning** op de Pi. Zet je er een nieuwe versie in, dan past het
  scherm zich binnen een paar seconden aan.
- Optioneel kunnen er iCal-links bij (bijv. een Google- of Outlook-agenda).
- Werkt ook zonder internet: de laatst ingelezen planning blijft staan.

## Wat je nodig hebt

- Raspberry Pi 5 (4 of 8 GB) aanbevolen; een Pi 4 met 4 GB werkt ook.
- Raspberry Pi OS **64-bit met desktop**, Bookworm of nieuwer.
- Scherm, toetsenbord en muis of touchscreen (om Miro te bedienen).
- Een Miro-account met toegang tot het bord.

## Installeren op de Pi

1. Zet het project op de Pi, bijvoorbeeld in `/home/<gebruiker>/pi-planner`:

   ```bash
   git clone <repository-url> ~/pi-planner
   ```

2. Draai het installatiescript als de gewone gebruiker (niet met `sudo`):

   ```bash
   cd ~/pi-planner
   bash deploy/install.sh
   ```

   Het script vraagt om:
   - eventueel de **URL van je Miro-bord** (Enter = geen Miro);
   - eventueel een **iCal-link** (Enter om over te slaan);
   - een **wachtwoord voor de netwerkmap** (Samba).

   Het script mag vaker draaien; wat al klaar is, slaat het over.

3. Herstart: `sudo reboot`. De kalender opent daarna vanzelf schermvullend in Firefox.

### Alleen de website op de Pi

Op de Pi draait de kalender als website in **Firefox**: `deploy/start-web.sh`
start een kleine server (`node dist/main/web.js`) op `http://localhost:8765` en
opent die pagina in Firefox-kioskmodus. Dit werkt ook op een Pi 3.

- De Electron-app start op de Pi niet meer: install.sh haalt oude
  autostartregels en het Electron-programma weg, `deploy/start.sh` start ook
  de website, en de Electron-app stopt op een Raspberry Pi meteen.
- Andere poort: zet `PI_PLANNER_PORT` (in de omgeving van start-web.sh).
- De server luistert alleen op de Pi zelf (127.0.0.1), niet op het netwerk.
- Geen Miro op de Pi (dat kan alleen in de Electron-app op een computer).
- Op je eigen computer proberen: `npm run web` en open `http://localhost:8765`.

### Wat install.sh doet

1. Controleert 64-bit, Raspberry Pi OS Bookworm of nieuwer en een bureaublad.
2. Installeert Node.js 22 (via NodeSource) en git.
3. `npm ci` en `npm run build`.
4. Automatisch inloggen op het bureaublad en schermbeveiliging uit (`raspi-config`).
5. Maakt `~/.config/pi-planner/config.json` aan (als die nog niet bestaat).
6. Autostart via het bureaublad (labwc, wayfire of LXDE), die `deploy/start-web.sh` start.
7. Uitzetten zonder wachtwoord: als polkit het niet al toestaat, een sudoers-regel
   die alleen `systemctl poweroff` toestaat (`/etc/sudoers.d/010-pi-planner-poweroff`).
8. Netwerkmap **Jaarplanning** (`~/Jaarplanning`) via Samba.

## Een nieuwe jaarplanning neerzetten

Open de netwerkmap op je laptop en zet het Excel-bestand erin (of overschrijf het oude):

- **Mac**: Finder → _Ga_ → _Verbind met server…_ → `smb://<naam-van-de-pi>.local/Jaarplanning`
- **Windows**: Verkenner → adresbalk → `\\<naam-van-de-pi>\Jaarplanning`

Log in met de gebruikersnaam van de Pi en het Samba-wachtwoord uit de installatie.

- Het **nieuwste** `.xlsx`-bestand in de map telt; oude versies mogen blijven staan.
- Na ongeveer 3 seconden staat de nieuwe planning op het scherm.
- Kan het bestand niet gelezen worden, dan blijft de vorige planning staan en
  wordt het bolletje rechtsboven oranje ("Excel-bestand onleesbaar").
  Beweeg de muis over de melding voor de reden.

### Wat de app uit het Excel-bestand haalt

- Het blad met een kopregel _Week, Datum, Maandag … Vrijdag_ (Zaterdag en Zondag mogen).
- Elke rij is een week. De datumkolom ("31-08 t/m 06-09") of het weeknummer bepaalt de dagen.
- Elke regel in een cel is een afspraak. "15.00 - 16.30 Teamoverleg" wordt een
  afspraak met tijd; zonder tijd is het een hele dag.
- Dezelfde tekst op opeenvolgende dagen (bijv. "Vakantie") wordt één balk.
- Regels met "LET OP" komen als opmerking bij de afspraken in die cel.
- De celkleur wordt een passende Apple-kleur; zonder kleur blauw.

## Bediening

| Toets / knop                   | Wat het doet                                                       |
| ------------------------------ | ------------------------------------------------------------------ |
| **Ctrl+Alt+Q** of aan/uit-knop | Afsluitvenster: _Zet uit_, _Sluit app_ of _Annuleer_               |
| Ctrl+M of paneelknop           | Miro tonen/verbergen                                               |
| Ctrl+R                         | Agenda nu verversen                                                |
| Ctrl+Shift+R of herlaadknop    | Miro opnieuw laden                                                 |
| ← / → of vegen                 | Vorig / volgend jaar of maand                                      |
| Esc                            | Sluit een sheet of het afsluitvenster (in Miro: selectie opheffen) |

_Sluit app_ brengt je naar het bureaublad (voor onderhoud). De app start weer
na een herstart, of met `~/pi-planner/deploy/start-web.sh &`.

## Instellingen

`~/.config/pi-planner/config.json`:

```json
{
  "agendaFolder": "~/Jaarplanning",
  "icalUrls": [],
  "refreshMinutes": 5,
  "timezone": "Europe/Amsterdam",
  "locale": "nl-NL",
  "miroBoardUrl": "https://miro.com/app/board/XXXXXXXX=/",
  "miroWidthPercent": 50,
  "miroVisibleOnStart": true,
  "shutdownShortcut": "Control+Alt+Q",
  "theme": "auto",
  "calendarColors": ["#0A84FF", "#FF9F0A", "#30D158"],
  "reduceEffects": "auto"
}
```

- `agendaFolder`: map met de Excel-jaarplanning (`~` = thuismap).
- `miroBoardUrl`: link naar het Miro-bord. Leeg laten (`""`) = geen Miro:
  de planning vult dan het hele scherm.
- `icalUrls`: optionele iCal-links (`webcal://` mag). Deze links zijn geheim:
  deel ze niet en zet ze nooit in git.
- `shutdownShortcut`: andere toetscombinatie voor het afsluitvenster, bijv.
  `Control+Alt+End`. Moet Ctrl of Alt bevatten.
- `theme`: `auto` (licht 07:00–19:00, anders donker), `light` of `dark`.
- `reduceEffects`: `true` zet blur uit (sneller op een Pi 4); `auto` doet dat
  vanzelf als het scherm hapert.

Na een wijziging: herstart de Pi, of kies _Sluit app_ en start de app opnieuw.
Klopt er iets niet, dan toont de app een melding met wat er mis is.

## Bijwerken

```bash
cd ~/pi-planner
git pull
bash deploy/install.sh
sudo reboot
```

## Problemen oplossen

- **Logboek**: `~/.local/state/pi-planner/app.log` (bij 5 MB naar `app.log.1`).
  Ook `server.log` en `firefox.log` in dezelfde map. Via SSH:
  `tail -f ~/.local/state/pi-planner/app.log`
- **Miro laadt niet**: het paneel toont de reden en probeert het vanzelf
  opnieuw. Inloggen met Google/Microsoft lukt niet? Log in met e-mail en
  wachtwoord bij Miro.
- **Ctrl+Alt+Q doet niets**: misschien gebruikt het bureaublad die combinatie
  zelf (install.sh waarschuwt dan). Kies een andere `shutdownShortcut`.
- **Zet uit werkt niet**: draai `bash deploy/install.sh` opnieuw; het venster
  meldt dan wat er mis is.
- **Netwerkmap niet te vinden**: probeer het IP-adres van de Pi
  (`hostname -I`), bijv. `smb://192.168.1.20/Jaarplanning`.
- **Start nog de Electron-app?** Draai `bash deploy/install.sh`: dat stopt
  Electron, haalt het programma weg en ruimt oude autostartregels op.
- **Draait de Pi de nieuwste versie?** Na "Pi Planner … gestart" in `app.log`
  staat de gebouwde versie (git-commit). Na `git pull` altijd
  `bash deploy/install.sh` draaien, anders blijft de oude versie staan.
- **Hapert op een Pi 4**: zet `"reduceEffects": true`.

## Ontwikkelen

Node.js 22.12 of nieuwer.

```bash
npm install
npm run dev     # venster van 1920 × 1080, uitzetten alleen gelogd (DRY_RUN=1)
npm run lint && npm test && npm run build
npm run smoke   # start de gebouwde app en controleert hem automatisch
```

In ontwikkelmodus wordt `./config.json` gebruikt als die bestaat (staat in
`.gitignore`). De Pi wordt tijdens ontwikkelen nooit echt uitgezet.
Zie `SPEC.md` voor de volledige specificatie.

`deploy/pi-planner.service` is een alternatief voor de autostart (systemd-
gebruikersdienst) en wordt standaard niet gebruikt; zie de uitleg in dat bestand.
