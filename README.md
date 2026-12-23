# Maskevenn

Strikkeprosjekter med oppskrift, rundeteller, felle- og økeguide og strikkefasthet. Vanlig nettside uten byggesteg, som kan installeres som app.

Prosjekter, tall og opplastede PDF-er ligger bare i nettleseren til den som bruker appen. Det eneste som sendes til serveren er lenken når noen henter prosjektbilde fra nettet (`app/bilde.php`). Serveren henter bildet, sender det tilbake og lagrer ingenting.

## Utrulling

Når noe i `app/` endres på `main`, tester GitHub regnestykkene, laster opp det som er endret med FTPS til `/maskevenn/` og sjekker at https://maskevenn.scadev.no svarer med ny versjon. Kan også startes for hånd under Actions.

Krever hemmelighetene `FTP_SERVER`, `FTP_USERNAME` og `FTP_PASSWORD` under Settings > Secrets and variables > Actions.

## Endre

- `app/felling.js`: regnestykkene
- `app/lager.js`: formen på det brukeren har lagret, og innlesing av data fra alle tidligere versjoner
- `app/app.js`: skjermbilder og lagring (localStorage for tall, IndexedDB for filer og bilder)
- `app/bilde.php`: henter prosjektbilde fra en lenke til et bilde eller en side. Krever PHP med curl.
- `app/style.css`: utseende
- `app/pdfjs/`: PDF.js fra Mozilla (Apache 2.0), lager miniatyrbilder av PDF-er på enheten
- `app/manifest.webmanifest`: skal ikke ha `theme_color`. Android maler navigasjonslinjen med den fargen, lik i lyst og mørkt. Uten følger linjen telefonen, og statuslinjen styres av `theme-color` i siden. Endres et ikon, må filen få nytt navn. Chrome 144 og nyere sammenligner bare adressene.
- `app/sw.js`: bruk uten nett. Versjonen settes av utrullingen.

## Lagrede data skal aldri gå tapt

- Legg til felter i `lager.js`, men slett eller omdøp aldri et felt, en lagringsnøkkel eller en database som har vært i bruk.
- Endres formen, øk `VERSION` og legg et eksempel fra den nye versjonen i `test/data/`. Eksemplene som ligger der, skal ikke endres.
- Testene leser alle eksemplene og stopper utleggingen hvis noe mangler.
- Appen tar en kopi av prosjektlisten før en ny versjon rører den. Slettede prosjekter, oppskrifter og filer ligger i minst 30 dager.

Kjør testene med `node --test test/*.test.js` og `php test/bilde.test.php`. Prøv lokalt med `php -S localhost:8123 -t app`.

Skriften er Figtree (SIL Open Font License, se `app/figtree-LICENSE.txt`).
