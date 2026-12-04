# Bouwspecificatie Pi Planningsscherm voor Claude Code

Dec 3, 2026 · @Koen

## Doel en gebruik

Claude Code bouwt een Electron-app voor de Raspberry Pi die bij het opstarten schermvullend start, links een jaarplanning toont uit een Excel-bestand in een netwerkmap (wordt automatisch opnieuw ingelezen als er een nieuwe versie in de map komt; iCal-links mogen er optioneel bij) en rechts een bedienbaar Miro-bord op 50% van het scherm. De toetscombinatie Ctrl+Alt+Q opent een afsluitvenster in Apple-stijl dat de Pi netjes uitzet.

Zo gebruik je dit document:

1. Maak een lege map aan, bijvoorbeeld `pi-planner`, en open daar Claude Code.
2. Exporteer dit document als Markdown en sla het op als `SPEC.md` in die map. Kopieer de sectie *Regels voor Claude Code* (onderaan) naar `CLAUDE.md`.
3. Plak de startprompt uit de laatste sectie in Claude Code. Laat het fase voor fase bouwen en controleer na elke fase de acceptatiecriteria.
4. Ontwikkel en test op je eigen computer (venstermodus), en installeer pas daarna op de Pi met het installatiescript.

**Benodigd**

- Raspberry Pi 5 (4 of 8 GB) aanbevolen; een Pi 4 met 4 GB werkt, maar Miro is zwaar.
- Raspberry Pi OS (64-bit, Bookworm of nieuwer) met desktop. Toetsenbord en muis of touchscreen (nodig om Miro te bedienen).
- De geheime iCal-link van je agenda (Google: *Instellingen > Agenda > Geheim adres in iCal-indeling*; Outlook: *Agenda publiceren > ICS-link*).
- De URL van je Miro-bord en een Miro-account dat toegang heeft.

## Architectuur en technologiekeuzes

De app is één Electron-venster in kioskmodus met twee lagen: een eigen interface (kalender, bovenbalk, dialogen) en daarnaast een losse webweergave voor Miro. Het hoofdproces haalt de iCal op, zodat er geen CORS-problemen zijn en de agenda ook offline uit een cache getoond kan worden.

| Onderdeel | Keuze | Waarom |
| --- | --- | --- |
| App-shell | Electron (laatste stabiele versie, arm64) | Echte kioskmodus, sneltoets overal opvangen, Miro als bedienbare webweergave met blijvende login, Node voor netwerk en afsluiten |
| Miro | `WebContentsView` met `partition: 'persist:miro'` die de volledige bord-URL laadt | Volledige bediening (tekenen, zoomen, sticky notes); login blijft bewaard na herstart |
| iCal parsen | `ical.js` (Mozilla) | Verwerkt herhalingen (RRULE), uitzonderingen (EXDATE), gewijzigde exemplaren (RECURRENCE-ID) en tijdzones correct |
| Interface | Vanilla TypeScript + Vite, geen framework | Licht genoeg voor de Pi; weinig afhankelijkheden |
| Configuratie | `config.json` in de gebruikersmap van de app | Links aanpassen zonder opnieuw te bouwen |
| Autostart | systemd-gebruikersservice of labwc-autostart | Start na inloggen, herstart bij crash |
| Afsluiten | `systemctl poweroff` vanuit het hoofdproces | Netjes uitzetten zonder wachtwoord (via polkit of sudoers-regel) |

**Processen en verantwoordelijkheden**

- *Main process* (`src/main/`): venster en kioskmodus, Miro-view positioneren, iCal elke 5 minuten ophalen en cachen, toetsen afvangen, afsluiten uitvoeren.
- *Preload* (`src/preload/`): smalle, getypeerde brug via `contextBridge` (`getEvents`, `onEventsUpdated`, `onSyncStatus`, `requestShutdown`, `quitApp`, `toggleMiro`).
- *Renderer* (`src/renderer/`): alle UI. Geen Node-toegang (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`) en een strikte CSP.

&#91;embedded content: architectuur · hoofdproces, twee panelen, uitzetten\]

Alleen het hoofdproces praat met internet en met het systeem; de kalender-UI en Miro krijgen alleen wat ze nodig hebben.

## Projectstructuur en configuratie

Claude Code houdt exact deze structuur aan, zodat elke fase op een vaste plek landt.

```text
pi-planner/
├─ CLAUDE.md                 # regels voor Claude Code
├─ SPEC.md                   # dit document
├─ package.json
├─ tsconfig.json
├─ vite.config.ts
├─ config.example.json
├─ src/
│  ├─ main/
│  │  ├─ index.ts            # app-start, venster, kiosk
│  │  ├─ config.ts           # laden + valideren config
│  │  ├─ calendar.ts         # ophalen, parsen, cachen, timer
│  │  ├─ miro.ts             # WebContentsView + layout
│  │  ├─ keys.ts             # Ctrl+Alt+Q en sneltoetsen
│  │  └─ power.ts            # poweroff / app sluiten
│  ├─ preload/index.ts
│  ├─ shared/types.ts       # CalendarEvent, SyncStatus, Config
│  └─ renderer/
│     ├─ index.html
│     ├─ main.ts
│     ├─ styles/             # tokens.css, base.css, components.css
│     ├─ components/         # menubar, year-view, month-card,
│     │                       # upcoming-list, event-sheet, shutdown-dialog
│     └─ assets/fonts/       # Inter (OFL-licentie)
├─ tests/
│  ├─ fixtures/*.ics        # herhalingen, hele dagen, tijdzones
│  └─ calendar.test.ts      # Vitest
└─ deploy/
   ├─ install.sh
   ├─ pi-planner.service    # systemd user service
   ├─ start.sh
   └─ 010-pi-planner-poweroff  # sudoers fallback
```

**Configuratie** (`~/.config/pi-planner/config.json`, bij eerste start aangemaakt uit het voorbeeld):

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
  "calendarColors": ["#0A84FF", "#FF9F0A", "#30D158"]
}
```

- `miroBoardUrl`: optioneel. Leeg (`""`), `null` of weggelaten = geen Miro-paneel; de planning vult dan het hele scherm en de Miro-knoppen en Ctrl+M verdwijnen (bijv. op een Pi 3, die te licht is voor Miro).
- `agendaFolder`: map met de Excel-jaarplanning (`.xlsx`). `~` = thuismap; een relatief pad geldt vanaf de map van `config.json`. Minstens één van `agendaFolder` en `icalUrls` is verplicht.
- `webcal://` wordt automatisch omgezet naar `https://`.
- Meerdere iCal-links mogen (optioneel); elke agenda krijgt een eigen kleur.
- `shutdownShortcut`: de toetscombinatie die het afsluitvenster opent, in Electron-notatie. Standaard `Control+Alt+Q`; elke andere combinatie mag (bijv. `Control+Shift+Q` of `Control+Alt+End`). De app weigert combinaties zonder Ctrl of Alt, zodat je hem niet per ongeluk indrukt.
- `theme`: `auto` volgt de tijd (licht 07:00–19:00, anders donker), of vast `light` / `dark`.
- Ongeldige config: de app toont een nette foutmelding in Apple-stijl met wat er mis is, in plaats van te crashen.

## Functionele eisen

Het scherm bestaat uit een smalle bovenbalk over de volle breedte, met daaronder links de jaarplanning (50%) en rechts Miro (50%). Als Miro verborgen is, vult de planning het hele scherm.

### Bovenbalk (zoals de macOS-menubalk)

- Hoogte 32 px, doorschijnend met blur. Links: app-naam en huidige week ("Week 49"). Midden: knoppen *Jaar*, *Maand*, *Komend*.
- Rechts: sync-status (groen bolletje + "Bijgewerkt 14:05", oranje bij offline met "Offline – laatst 13:50"), knop Miro tonen/verbergen, datum en klok ("do 3 dec 14:19"), en een aan/uit-icoon dat het afsluitvenster opent.

### Jaarplanning

1. **Ophalen** in het hoofdproces met `fetch`, timeout 20 s. Direct bij start, daarna elke `refreshMinutes` (standaard 5). Bij fout: 3 nieuwe pogingen met oplopende wachttijd (30 s, 60 s, 120 s), daarna weer het normale ritme.
2. **Parsen** met `ical.js`. Herhalingen uitklappen voor het bereik 1 januari van het getoonde jaar tot 31 maart van het jaar erna. EXDATE en RECURRENCE-ID respecteren. Alles omrekenen naar `Europe/Amsterdam`. Hele-dag-afspraken als datum zonder tijd behandelen (DTEND is exclusief).
3. **Normaliseren** naar `CalendarEvent { id, calendarIndex, title, start, end, allDay, location?, description?, color }`, gesorteerd op start.
4. **Cachen** in `cache.json` in de app-map. Bij start eerst de cache tonen, daarna verversen. Alleen de UI bijwerken als de inhoud echt veranderd is (hash vergelijken), zodat het scherm niet knippert.
5. **Weergaven**:
   - *Jaar* (standaard): raster van 12 maandkaarten (4 × 3). Elke dag toont gekleurde stipjes per afspraak; meerdaagse afspraken als dunne balk over de dagen. Vandaag gemarkeerd met een gevulde blauwe cirkel, verstreken dagen gedimd, weekenden licht getint. Weeknummers (ISO) links.
   - *Maand*: grote maandweergave met titels van afspraken in de cellen, "+3 meer" bij overloop.
   - *Komend*: lijst van de komende 30 dagen, gegroepeerd per dag ("Vandaag", "Morgen", "Maandag 7 december"), met tijd, titel en locatie.
6. **Interactie**: klik op een dag of afspraak opent een sheet (schuift omhoog, afgeronde hoeken) met details. Pijltjes links/rechts of veeggebaar wisselen van jaar of maand. Knop "Vandaag" springt terug.
7. **Automatisch**: om middernacht verschuift "vandaag"; na 10 minuten zonder bediening keert de weergave terug naar het huidige jaar.
8. Alle teksten in het Nederlands, datums met `Intl.DateTimeFormat('nl-NL')`.

### Agenda uit Excel (jaarplanning)

1. **Bron**: het nieuwste `.xlsx`-bestand in `agendaFolder` (Office-slotbestanden `~$…` en verborgen bestanden tellen niet). Op de Pi is dit een netwerkmap (Samba-share, zie installatie), zodat een nieuwe versie vanaf een laptop in de map gezet kan worden.
2. **Automatisch bijwerken**: de map wordt bewaakt (plus elke minuut een controle). Een nieuw of gewijzigd bestand wordt ingelezen zodra het 2 s niet meer verandert. Lukt het lezen niet, dan blijven de vorige afspraken staan en toont de bovenbalk een oranje melding ("Excel-bestand onleesbaar" / "Geen Excel-bestand gevonden").
3. **Indeling**: het blad met een kopregel *Week, Datum, Maandag … Vrijdag (Zaterdag, Zondag)*. Elke rij is een week; de datum ("31-08 t/m 06-09", of een Excel-datum) of anders het weeknummer bepaalt de dagen. Het schooljaar komt uit de tekst boven de kopregel ("26-27"), de bladnaam of de bestandsnaam.
4. **Afspraken**: elke regel in een cel is een afspraak. Tijden ("15.00 - 16.30 Teamoverleg") worden getimede afspraken, anders hele dag. Dezelfde tekst op opeenvolgende dagen wordt één meerdaagse afspraak. Regels met "LET OP" worden een opmerking bij de afspraken in die cel.
5. **Kleur**: de vulkleur van de cel wordt omgezet naar de dichtstbijzijnde vrije Apple-systeemkleur; zonder vulkleur blauw.
6. **Cache**: `jaarplanning-cache.json` in de app-map; bij start eerst de cache tonen.
7. Het Excel-bestand bevat namen van collega's: nooit in git (`*.xlsx` in `.gitignore`); tests gebruiken zelfgemaakte testbestanden.

### Miro (50%)

- Een `WebContentsView` die `miroBoardUrl` laadt, met afgeronde hoeken (12 px) en 12 px marge, zodat het als een venster in het geheel oogt. Positie herberekenen bij `resize`.
- `partition: 'persist:miro'`: de eerste keer log je in, daarna blijft de sessie bewaard.
- Volledig bedienbaar met muis, toetsenbord en touch. Pop-ups (bijv. Google-login) openen in een klein modaal venster; alle andere externe links worden geblokkeerd, zodat je niet uit de kiosk kunt navigeren.
- Zolang Miro laadt een skeleton met spinner; bij laadfout of geen netwerk een nette melding met knop "Opnieuw proberen". Herlaadknop in de bovenbalk. Na een fout probeert de app het ook vanzelf opnieuw (na 15 s, 30 s, daarna elke minuut), zodat Miro verschijnt zodra het netwerk na het opstarten klaar is.
- User-agent van een gewone desktop-Chrome instellen als Miro anders een "browser niet ondersteund"-melding geeft.
- Alternatief als het bord alleen bekeken hoeft te worden: `https://miro.com/app/live-embed/<board-id>/` (vereist dat het bord gedeeld is). Standaard de volledige bord-URL gebruiken.
- Sneltoets `Ctrl+M` of de knop in de bovenbalk schakelt Miro aan/uit (geanimeerde overgang van 300 ms).

### Afsluiten met Ctrl+Alt+Q

- Toetsen worden afgevangen met `before-input-event` op **zowel** de renderer als de Miro-view, zodat Ctrl+Alt+Q ook werkt als Miro de focus heeft.
- **Ctrl+Alt+Q** (instelbaar via `shutdownShortcut`) opent een afsluitdialoog in macOS-stijl: vervaagde achtergrond, gecentreerd paneel met aan/uit-icoon, tekst "Wil je de Raspberry Pi nu uitzetten?" en drie knoppen. ESC zelf blijft vrij voor Miro (selectie opheffen) en sluit alleen geopende sheets en deze dialoog. Het aan/uit-icoon in de bovenbalk opent dezelfde dialoog met de muis.
  - **Zet uit** (blauw, standaard, Enter) → `systemctl poweroff`.
  - **Sluit app** → app sluit, je komt op het bureaublad (voor onderhoud).
  - **Annuleer** (Esc) → dialoog sluit.
- Een aftelling van 30 seconden op "Zet uit" is niet nodig; wel een korte bevestiging "De Raspberry Pi wordt uitgezet…" voordat het commando loopt.
- Uitzetten gebeurt alleen vanuit het hoofdproces, nooit via een willekeurig commando uit de renderer.
- Overige sneltoetsen: `Ctrl+R` ververs agenda, `Ctrl+Shift+R` herlaad Miro, `F12` alleen in ontwikkelmodus voor DevTools. `Alt+F4` en `Ctrl+W` zijn in kioskmodus uitgeschakeld.

## Apple-ontwerpsysteem

De interface moet aanvoelen als macOS Sonoma/Sequoia: rustig, veel witruimte, doorschijnende panelen, afgeronde hoeken en de systeemkleuren van Apple. Alle waarden staan als CSS-variabelen in `styles/tokens.css`; componenten gebruiken nooit losse kleurcodes.

**Lettertype.** San Francisco mag niet meegeleverd worden op Linux. Gebruik **Inter** (variabel, OFL-licentie, lokaal in `assets/fonts`, geen CDN) met `font-feature-settings: 'cv11', 'ss01'` en lichte negatieve letterafstand bij grote koppen. Stack: `-apple-system, 'SF Pro Text', 'Inter', system-ui, sans-serif`.

| Token | Licht | Donker |
| --- | --- | --- |
| Achtergrond venster | `#F5F5F7` | `#1C1C1E` |
| Paneel (glas) | `rgba(255,255,255,0.72)` + blur 30 px | `rgba(44,44,46,0.72)` + blur 30 px |
| Tekst primair | `#1D1D1F` | `#F5F5F7` |
| Tekst secundair | `#6E6E73` | `#98989D` |
| Scheidingslijn | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.10)` |
| Accent (systemBlue) | `#007AFF` | `#0A84FF` |
| Rood / Oranje / Groen | `#FF3B30` / `#FF9500` / `#34C759` | `#FF453A` / `#FF9F0A` / `#30D158` |

**Typografie** (px): kop jaartal 34 / 700, maandnaam 17 / 600, dagnummer 13 / 500, gewone tekst 13 / 400, labels 11 / 500 hoofdletters met 0,06em letterafstand.

**Vorm en ruimte**: raster van 8 px; hoekradius 8 (knoppen), 12 (kaarten, Miro-venster), 20 (dialogen en sheets). Schaduw alleen op zwevende elementen: `0 10px 30px rgba(0,0,0,0.12)`.

**Glaseffect**: `backdrop-filter: blur(30px) saturate(180%)`. Op de Pi 4 kan dit traag zijn: maak een instelling `reduceEffects` die blur vervangt door een effen, licht doorschijnende kleur. Zet die automatisch aan als de framerate onder 30 fps zakt.

**Beweging**: overgangen 200–300 ms met `cubic-bezier(0.25, 0.1, 0.25, 1)`; sheets en dialogen veren licht in (schaal 0,96 → 1, opacity 0 → 1). Respecteer `prefers-reduced-motion`.

**Componenten**: segmented control voor Jaar/Maand/Komend (zoals in Agenda op de Mac), knoppen met gevulde blauwe primaire variant en grijze secundaire, SF-achtige lijniconen (gebruik [Lucide](https://lucide.dev) als vrij alternatief voor SF Symbols, met lijndikte 1,75).

**Wat niet mag**: geen Apple-logo, geen SF Pro- of SF Symbols-bestanden, geen nagemaakte macOS-vensterknoppen (rood/geel/groen) – dat roept verwachtingen op die de app niet waarmaakt. De muiscursor blijft zichtbaar, omdat Miro bediend moet worden.

## Raspberry Pi installatie en autostart

Eén script, `deploy/install.sh`, zet een verse Pi in één keer klaar. Het script is idempotent (mag vaker draaien), stopt bij de eerste fout (`set -euo pipefail`) en laat per stap zien wat het doet.

**Wat install.sh doet**

1. Controleert: 64-bit (`uname -m` = `aarch64`), Raspberry Pi OS Bookworm of nieuwer, desktop aanwezig.
2. Installeert Node.js LTS (via NodeSource; de Node uit apt is te oud) plus `git`.
3. Draait `npm ci` en `npm run build` in de projectmap.
4. Zet via `raspi-config nonint`: automatisch inloggen op het bureaublad (`do_boot_behaviour B4`) en schermbeveiliging/blanking uit (`do_blanking 1`).
5. Maakt `~/.config/pi-planner/config.json` aan uit het voorbeeld als die nog niet bestaat, en vraagt interactief om de Miro-URL (optioneel) en optioneel een iCal-link. Zet `agendaFolder` op `~/Jaarplanning`.
6. Registreert autostart, afhankelijk van de compositor:
   - **labwc** (standaard op recente Pi OS): regel toevoegen aan `~/.config/labwc/autostart`.
   - **wayfire** (oudere Bookworm): `[autostart]`-sectie in `~/.config/wayfire.ini`.
   - **X11/LXDE**: `~/.config/autostart/pi-planner.desktop`.
7. Test of uitzetten zonder wachtwoord mag (`pkcheck --action-id org.freedesktop.login1.power-off`; `systemctl --dry-run poweroff` controleert de rechten niet). Zo niet: installeert `/etc/sudoers.d/010-pi-planner-poweroff` met alleen `<gebruiker> ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff` en controleert die met `visudo -c`.
8. Maakt `~/Jaarplanning` aan en deelt die via Samba als netwerkmap `Jaarplanning` (schrijfbaar voor de Pi-gebruiker, `smbpasswd` interactief), zodat een nieuwe jaarplanning vanaf een laptop in de map gezet kan worden.
9. Meldt: "Klaar. Herstart met `sudo reboot`."

**start.sh** (wat de autostart aanroept):

```bash
#!/usr/bin/env bash
# wacht tot netwerk/compositor klaar is, start app, herstart bij crash
cd "$(dirname "$0")/.."
sleep 3
while true; do
  # het Electron-programma zelf (geen npx-wrapper), zodat stopsignalen aankomen
  node_modules/electron/dist/electron . --ozone-platform-hint=auto &
  wait $!
  code=$?
  # exit 0 = gebruiker koos 'Sluit app' of 'Zet uit' -> niet herstarten
  [ "$code" -eq 0 ] && break
  sleep 5
done
```

- Gebruik in productie de gebouwde app (`npm run build` + `electron dist/main/index.js`) in plaats van de dev-server.
- Electron-vlaggen voor de Pi: `--ozone-platform-hint=auto` (Wayland), GPU-rasterisatie aan (`enable-gpu-rasterization`, alleen met hardwareversnelling), `disable-features=Translate`, en geen meldingen over de standaardbrowser.
- Log naar `~/.local/state/pi-planner/app.log` (roteren bij 5 MB) zodat je via SSH kunt zien wat er misging.

**Browsermodus (enige modus op de Pi)**: op een Pi 3 crashen de hulpprocessen van Electron/Chromium (wit scherm). Daarom draait de kalender op de Pi alleen als website in Firefox; de Electron-app start daar niet (start.sh roept start-web.sh aan, install.sh verwijdert het Electron-programma en oude autostartregels, en de app stopt op een Raspberry Pi tenzij `PI_PLANNER_ALLOW_ELECTRON=1`):

- `node dist/main/web.js` (`src/main/web.ts`) is een kleine HTTP-server op `127.0.0.1:8765` (`PI_PLANNER_PORT`). Hij levert de gebouwde renderer en een API met dezelfde acties als de preload (`fetch` voor acties, Server-Sent Events voor meldingen). Zelfde config, caches en logboek als de Electron-app.
- Beveiliging: alleen op 127.0.0.1, Host-header moet `localhost`/`127.0.0.1` op de eigen poort zijn (geen DNS-rebinding), POST-acties vereisen de header `X-Pi-Planner: 1` en geen vreemde `Origin`.
- In de pagina vervangt `src/renderer/web-api.ts` de preload en vangt de sneltoetsen zelf af. Geen Miro in deze modus.
- `deploy/start-web.sh` start de server, wacht tot hij antwoordt en opent `firefox --kiosk` met een eigen profiel; server gestopt met code 0 ("Sluit app") sluit ook Firefox, anders opnieuw starten.
- `install.sh` installeert Firefox en zet `start-web.sh` in de autostart.

**Kioskvenster**: `kiosk: true`, `fullscreen: true`, `autoHideMenuBar: true`, `frame: false`, achtergrondkleur gelijk aan het thema (geen witte flits bij start). Voorkom slapen met `powerSaveBlocker.start('prevent-display-sleep')`.

## Bouwfasen voor Claude Code

Claude Code bouwt in zeven fasen. Na elke fase: tests draaien, de acceptatiecriteria afvinken, een korte samenvatting geven en een git-commit maken. Pas daarna door naar de volgende fase.

1. **Fundament.** `git init`, Electron + Vite + TypeScript (strict), ESLint/Prettier, Vitest. Leeg kioskvenster met juiste achtergrondkleur; `--windowed` opent een venster van 1920 × 1080 voor ontwikkeling.
   - [ ] `npm run dev` opent het venster, `npm run build` slaagt, `npm test` draait.
   - [ ] Renderer heeft geen Node-toegang; CSP actief.
2. **Config en types.** `config.ts` met validatie (zelf geschreven of `zod`), voorbeeldconfig, gedeelde types.
   - [ ] Ontbrekende of foute velden geven een leesbare melding in de UI.
3. **Kalendermotor.** Ophalen, parsen met `ical.js`, herhalingen uitklappen, cache, timer elke 5 minuten, sync-status naar renderer.
   - [ ] Tests slagen voor fixtures: wekelijkse herhaling met EXDATE, verplaatst exemplaar (RECURRENCE-ID), hele dag over meerdere dagen, afspraak in andere tijdzone, zomer-/wintertijdovergang (29 maart en 25 oktober 2026).
   - [ ] Zonder netwerk blijft de laatste cache zichtbaar en kleurt de status oranje.
   - [ ] Timer is aantoonbaar 5 minuten (configureerbaar) en loopt niet dubbel na een sluimerstand.
4. **Apple-UI.** Tokens, bovenbalk, jaarweergave, maandweergave, komende lijst, detail-sheet, licht/donker.
   - [ ] Jaarweergave past zonder scrollen op 1920 × 1080 met Miro aan (dus op 960 px breed) én op 1280 × 720.
   - [ ] Vandaag, weekenden, weeknummers en meerdaagse balken kloppen.
5. **Miro-paneel.** `WebContentsView`, blijvende sessie, layout 50/50, afgeronde hoeken, laad- en foutstatus, tonen/verbergen, pop-upbeleid.
   - [ ] Inloggen blijft bewaard na herstart van de app.
   - [ ] Tekenen, zoomen en sticky notes werken met muis en touch.
   - [ ] Een externe link in Miro opent niet in de kiosk.
6. **Afsluiten met Ctrl+Alt+Q.** `keys.ts`, afsluitdialoog, `power.ts` met poweroff (en sudo-fallback), "Sluit app" met exit-code 0.
   - [ ] Ctrl+Alt+Q werkt zowel met focus in de kalender als in Miro; ESC in Miro heft gewoon de selectie op.
   - [ ] In ontwikkelmodus voert "Zet uit" niets uit maar logt alleen (`DRY_RUN=1`).
7. **Pi-deployment.** `install.sh`, `start.sh`, autostart, sudoers-fallback, Samba-share voor de agendamap, logging, README met stappen.
   - [ ] Na `sudo reboot` start de app binnen 60 seconden schermvullend zonder handelingen.
   - [ ] Ctrl+Alt+Q → Zet uit zet de Pi netjes uit (groene led stopt met knipperen).
   - [ ] Na 24 uur draaien geen geheugenlek boven 1,5 GB (controle met `htop`).

## Valkuilen, regels en startprompt

### Bekende valkuilen

- **Sneltoets en het bureaublad**: controleer dat de compositor `Ctrl+Alt+Q` niet zelf gebruikt (`~/.config/labwc/rc.xml` of `wayfire.ini`). Is hij bezet, kies dan een andere combinatie via `shutdownShortcut`.
- **Miro-login met Google/Microsoft**: die loginpagina's weigeren soms ingebedde browsers. Oplossing: inloggen met e-mail en wachtwoord bij Miro, of een user-agent van desktop-Chrome instellen.
- **iCal-cache bij Google**: Google ververst de geheime iCal-feed zelf maar enkele keren per uur. Elke 5 minuten checken is prima, maar een wijziging kan dus later zichtbaar zijn dan 5 minuten.
- **Prestaties op de Pi 4**: blur en een groot Miro-bord samen kunnen haperen. Gebruik dan `reduceEffects` en houd het Miro-bord beperkt.
- **Tijdzones**: nooit `new Date(string)` op iCal-tijden; altijd via `ical.js` met tijdzone omrekenen.
- **Geheime link**: de iCal-URL geeft volledige leestoegang tot je agenda. Niet in git zetten (`config.json` in `.gitignore`), niet loggen.

### Regels voor Claude Code (kopieer naar CLAUDE.md)

```markdown
# Pi Planner – regels
- Lees SPEC.md volledig voordat je begint. SPEC.md is leidend.
- Werk fase voor fase (sectie "Bouwfasen"). Begin geen nieuwe fase
  voordat alle acceptatiecriteria van de huidige zijn gehaald.
- Na elke fase: `npm run lint && npm test && npm run build`,
  daarna een git-commit "fase N: <onderwerp>".
- TypeScript strict, geen `any`. Kleine modules, één verantwoordelijkheid.
- Renderer: geen Node, alleen de preload-API. contextIsolation en sandbox aan.
- Kleuren, maten en fonts alleen via tokens.css.
- Alle UI-teksten in het Nederlands.
- Nooit echte shutdown in ontwikkelmodus: gebruik DRY_RUN=1.
- Geen nieuwe dependencies zonder reden in de commit-boodschap.
- Commit nooit config.json of iCal-links.
- Twijfel over een eis? Vraag het, gok niet.
```

### Startprompt (plak in Claude Code)

```text
Lees SPEC.md en CLAUDE.md in deze map volledig.
Bouw de Pi Planner zoals beschreven, fase voor fase.
Begin met een korte samenvatting van je plan per fase en
welke vragen je nog hebt. Start daarna met fase 1.
Sluit elke fase af met: wat je bouwde, welke acceptatiecriteria
zijn gehaald (met bewijs: testuitvoer of beschrijving van wat je
zag), en een git-commit. Wacht op mijn "ga door" voor de volgende fase.
```

### Testen op de Pi

1. `git clone` (of kopieer) het project naar `/home/<gebruiker>/pi-planner`.
2. `bash deploy/install.sh` en vul eventueel de Miro-URL en een iCal-link en het wachtwoord voor de netwerkmap in.
3. `sudo reboot`, eenmalig inloggen bij Miro in het rechterpaneel.
4. Controleer: nieuwe versie van de jaarplanning in de netwerkmap zetten → binnen enkele seconden zichtbaar; stekker uit het netwerk → oranje status, planning blijft staan; Ctrl+Alt+Q → Zet uit.
