# Maskevenn

Strikkeprosjekter med oppskrift, rundeteller, felle- og økeguide og strikkefasthet. Vanlig nettside uten byggesteg, som kan installeres som app.

Prosjekter, tall og opplastede PDF-er ligger bare i nettleseren til den som bruker appen. Det eneste som sendes til serveren er lenken når noen henter prosjektbilde fra nettet (`app/bilde.php`). Serveren henter bildet, sender det tilbake og lagrer ingenting.

## Utrulling

GitHub kjører alle testene ved hver endring. På `main` lastes det som er endret opp med FTPS til `/maskevenn/`, men bare hvis alle testene er grønne. Til slutt sjekkes det at https://maskevenn.scadev.no svarer med ny versjon. Kan også startes for hånd under Actions.

Krever hemmelighetene `FTP_SERVER`, `FTP_USERNAME` og `FTP_PASSWORD` under Settings > Secrets and variables > Actions.

## Endre

- `app/felling.js`: regnestykkene
- `app/lager.js`: formen på det brukeren har lagret, og innlesing av data fra alle tidligere versjoner
- `app/app.js`: skjermbilder og lagring (localStorage for tall, IndexedDB for filer og bilder)
- `app/bilde.php`: henter prosjektbilde fra en lenke til et bilde eller en side. Krever PHP med curl.
- `app/style.css`: utseende
- `app/pdfjs/`: PDF.js fra Mozilla (Apache 2.0), viser og lager miniatyrbilder av PDF-er på enheten. Byttes filene, må `PDFJS` i `app/sw.js` få nytt navn. Testen sier hvilket.
- `app/manifest.webmanifest`: skal ikke ha `theme_color`. Android maler navigasjonslinjen med den fargen, lik i lyst og mørkt. Uten følger linjen telefonen, og statuslinjen styres av `theme-color` i siden. Endres et ikon, må filen få nytt navn. Chrome 144 og nyere sammenligner bare adressene.
- `app/sw.js`: bruk uten nett. Versjonen settes av utrullingen.

## Lagrede data skal aldri gå tapt

- Legg til felter i `lager.js`, men slett eller omdøp aldri et felt, en lagringsnøkkel eller en database som har vært i bruk.
- Endres formen, øk `VERSION` og legg et eksempel fra den nye versjonen i `test/data/`. Eksemplene som ligger der, skal ikke endres.
- Testene leser alle eksemplene, og oppdaterer dessuten fra gamle utgaver av hele appen. Mangler noe etterpå, stopper utleggingen.
- `maskevenn-lest` i localStorage husker hvor langt man har lest i hver oppskrift. Det er ikke med i sikkerhetskopien.
- Appen tar en kopi av prosjektlisten før en ny versjon rører den. Slettede prosjekter, oppskrifter og filer ligger i minst 30 dager.

Prøv lokalt med `php -S localhost:8123 -t app`.

## Tester

`npm ci` én gang, deretter `npm test`. Krever Node, PHP og Chrome.

| Fil | Passer på |
| --- | --- |
| `test/felling.test.js` | regnestykkene for felling, øking og strikkefasthet |
| `test/lager.test.js` | at data fra alle dataversjoner leses uten tap |
| `test/app.test.js` | at filene henger sammen, og at endrede ikoner får nytt navn |
| `test/bilde.test.php` | at bildehentingen ikke slipper til på interne adresser |
| `test/nettleser/lagring.spec.js` | oppdatering fra gamle utgaver, bruk uten nett, skadet lager og sikkerhetskopi |
| `test/nettleser/teller.spec.js` | telling, rapporter, felleplan, og at tallet står i ro |
| `test/nettleser/tilbake.spec.js` | tilbakeknappen |
| `test/nettleser/prosjekter.spec.js` | felter, papirkurv, fullføring, og at alt får plass på små skjermer |
| `test/nettleser/oppskrift.spec.js` | PDF, leseren, lenker og prosjektbilde |
| `test/nettleser/guide.spec.js` | felle- og økeguiden og strikkefasthet på skjermen |

Retter du en feil, legg inn en test som ville fanget den.

Dette må prøves på en telefon: installering, ikon, oppstartsskjerm og navigasjonslinje, deling av PDF til en annen app, at skjermen holder seg våken, og Safari på iPhone. Testene sjekker heller ikke om noe er pent.

Skriften er Figtree (SIL Open Font License, se `app/figtree-LICENSE.txt`).
