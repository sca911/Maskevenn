# Maskevenn

Strikkeprosjekter med oppskrift, rundeteller, felle- og økeguide og strikkefasthet. Vanlig nettside uten byggesteg, som kan installeres som app.

Prosjekter, tall og opplastede PDF-er ligger bare i nettleseren til den som bruker appen. Ingenting sendes til en server.

## Utrulling

Når noe i `app/` endres på `main`, tester GitHub regnestykkene, laster opp det som er endret med FTPS til `/maskevenn/` og sjekker at https://maskevenn.scadev.no svarer med ny versjon. Kan også startes for hånd under Actions.

Krever hemmelighetene `FTP_SERVER`, `FTP_USERNAME` og `FTP_PASSWORD` under Settings > Secrets and variables > Actions.

## Endre

- `app/felling.js`: regnestykkene
- `app/lager.js`: formen på det brukeren har lagret, og innlesing av data fra alle tidligere versjoner
- `app/app.js`: skjermbilder og lagring (localStorage for tall, IndexedDB for filer og bilder)
- `app/style.css`: utseende
- `app/pdfjs/`: PDF.js fra Mozilla (Apache 2.0), lager miniatyrbilder av PDF-er på enheten
- `app/sw.js`: bruk uten nett. Versjonen settes av utrullingen.

## Lagrede data skal aldri gå tapt

- Legg til felter i `lager.js`, men slett eller omdøp aldri et felt, en lagringsnøkkel eller en database som har vært i bruk.
- Endres formen, øk `VERSION` og legg et eksempel fra den nye versjonen i `test/data/`. Eksemplene som ligger der, skal ikke endres.
- Testene leser alle eksemplene og stopper utleggingen hvis noe mangler.
- Appen tar en kopi av prosjektlisten før en ny versjon rører den. Slettede prosjekter, oppskrifter og filer ligger i minst 30 dager.

Kjør testene med `node --test test/*.test.js`. Prøv lokalt med `python3 -m http.server` i `app/`.

Skriften er Familjen Grotesk (SIL Open Font License, se `app/familjen-grotesk-LICENSE.txt`).
