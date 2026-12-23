# Maskevenn

En rolig strikkeapp på norsk som holder styr på prosjektene, oppskriftene og omgangene dine.

**[Åpne Maskevenn](https://maskevenn.scadev.no)**. Den er gratis, og kan legges på hjemskjermen som en vanlig app.

<p>
  <img src="docs/prosjekter.png" width="260" alt="Oversikt over strikkeprosjektene">
  <img src="docs/teller.png" width="260" alt="Rundetelleren med stort tall og påminnelse om økning">
  <img src="docs/guide.png" width="260" alt="Guiden som fordeler fellinger jevnt">
</p>

- **Prosjekter:** eget bilde, garn, pinner, strikkefasthet og notater, og litt konfetti når du er ferdig.
- **Teller:** én stor knapp, med rapporter og påminnelser som følger omgangen.
- **Guide:** regner ut jevn felling og øking, luetopp, erme og raglan, og kan følges rett i telleren.
- **Strikkefasthet:** sier om du bør bytte til større eller mindre pinne.
- **Oppskrifter:** PDF, bilde eller lenke. PDF-er leses i appen, og den husker hvor du var.
- **Uten nett:** alt du har lagt inn, virker også uten dekning.

## Personvern

Ingen reklame eller sporing. Prosjekter, bilder og PDF-er ligger på din egen enhet og lagres aldri på serveren. Den som vil, kan slå på automatisk kopi til sin egen Google Disk. Mer på [personvernsiden](https://maskevenn.scadev.no/personvern.html).

# For utviklere

Vanlig nettside uten byggesteg. Serveren gjør bare to ting: henter prosjektbilde fra en lenke uten å lagre det (`app/bilde.php`), og tar innloggingen for kopi i Google Disk (`app/konto.php`).

## Utrulling

GitHub kjører alle testene ved hver endring. På `main` lastes det som er endret opp med FTPS til `/maskevenn/`, men bare hvis alle testene er grønne. Til slutt sjekkes det at https://maskevenn.scadev.no svarer med ny versjon. Kan også startes for hånd under Actions.

Krever hemmelighetene `FTP_SERVER`, `FTP_USERNAME` og `FTP_PASSWORD` under Settings > Secrets and variables > Actions.

## Kopi i Google Disk

Frivillig. Telefonen sender kopien rett til den skjulte appmappen i brukerens Google Disk (`drive.appdata`). `app/konto.php` tar bare innloggingen: Googles varige nøkkel ligger kryptert i MySQL, og telefonen får låne en nøkkel som varer en time.

- Krever hemmelighetene `DB_HOST`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD`, `GOOGLE_CLIENT_ID` og `GOOGLE_CLIENT_SECRET`. Utrullingen legger dem i `/maskevenn-privat/`, utenfor nettsiden. Mangler noe, vises ikke valget i appen, og resten virker som før.
- Hos Google må appen være publisert (External, In production), med `https://maskevenn.scadev.no/konto.php` som redirect URI.
- Tabellen lages av seg selv. Krypteringsnøkkelen lages av `GOOGLE_CLIENT_SECRET`, så byttes den, må alle logge inn på nytt. Kopiene blir liggende.
- Hver enhet har sine egne lister, én per dag. De 30 siste beholdes, og alle som er under 30 dager gamle. En tom app tar aldri kopi. Er det blitt færre prosjekter, skrives det en ny liste i stedet for å oppdatere dagens.
- En PDF eller et bilde slettes fra Google Disk når ingen liste fra noen enhet har nevnt filen på minst 30 dager. Det ryddes én gang i uken. Kan én liste ikke leses, slettes ingenting. Legges det en ny type fil i mappen, må den ha en egen `slag`, så eldre utgaver lar være å rydde.
- `maskevenn-disk` i localStorage husker enheten og siste kopi. Det er ikke med i kopiene.
- Endres hva som lagres eller hvor, må `app/personvern.html` rettes.

## Endre

- `app/felling.js`: regnestykkene
- `app/lager.js`: formen på det brukeren har lagret, og innlesing av data fra alle tidligere versjoner
- `app/app.js`: skjermbilder og lagring (localStorage for tall, IndexedDB for filer og bilder)
- `app/bilde.php`: henter prosjektbilde fra en lenke til et bilde eller en side. Krever PHP med curl.
- `app/disk.js`: snakker med Google Disk
- `app/konto.php`: innlogging hos Google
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
| `test/konto.test.php` | innloggingen hos Google, at nøkkelen er kryptert, og at den slettes |
| `test/nettleser/disk.spec.js` | kopi til Google Disk og tilbake, og at en tom telefon ikke ødelegger kopien |
| `test/nettleser/lagring.spec.js` | oppdatering fra gamle utgaver, bruk uten nett, skadet lager og sikkerhetskopi |
| `test/nettleser/teller.spec.js` | telling, rapporter, felleplan, og at tallet står i ro |
| `test/nettleser/tilbake.spec.js` | tilbakeknappen |
| `test/nettleser/prosjekter.spec.js` | felter, papirkurv, fullføring, og at alt får plass på små skjermer |
| `test/nettleser/oppskrift.spec.js` | PDF, leseren, lenker og prosjektbilde |
| `test/nettleser/guide.spec.js` | felle- og økeguiden og strikkefasthet på skjermen |

Retter du en feil, legg inn en test som ville fanget den.

Dette må prøves på en telefon: installering, ikon, oppstartsskjerm og navigasjonslinje, deling av PDF til en annen app, innloggingen hos Google, at skjermen holder seg våken, og Safari på iPhone. Testene sjekker heller ikke om noe er pent.

Skriften er Figtree (SIL Open Font License, se `app/figtree-LICENSE.txt`).
