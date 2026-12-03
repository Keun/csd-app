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

## Lokale ontwikkelomgeving

- Node >= 22.12 is vereist (Electron 45, Vitest 5). Op deze Mac staat de
  standaard-`node` op v20; gebruik `PATH=/opt/homebrew/opt/node/bin:$PATH`.
