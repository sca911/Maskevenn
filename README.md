# Maskevenn

Strikkeprosjekter med oppskrift, rundeteller og felleguide. Vanlig nettside uten byggesteg, som kan installeres som app.

Prosjekter, tall og opplastede PDF-er ligger bare i nettleseren til den som bruker appen. Ingenting sendes til en server.

## Utrulling

Når noe i `app/` endres på `main`, tester GitHub regnestykkene, laster opp det som er endret med FTPS til `/maskevenn/` og sjekker at https://maskevenn.scadev.no svarer med ny versjon. Kan også startes for hånd under Actions.

Krever hemmelighetene `FTP_SERVER`, `FTP_USERNAME` og `FTP_PASSWORD` under Settings > Secrets and variables > Actions.

## Endre

- `app/felling.js`: regnestykkene
- `app/app.js`: skjermbilder og lagring (localStorage for tall, IndexedDB for filer)
- `app/style.css`: utseende
- `app/pdfjs/`: PDF.js fra Mozilla (Apache 2.0), lager miniatyrbilder av PDF-er på enheten
- `app/sw.js`: bruk uten nett. Versjonen settes av utrullingen.

Kjør testene med `node --test test/*.test.js`. Prøv lokalt med `python3 -m http.server` i `app/`.

Skriften er Familjen Grotesk (SIL Open Font License, se `app/familjen-grotesk-LICENSE.txt`).
