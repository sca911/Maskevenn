'use strict';
// Filene i app/ må henge sammen, ellers virker ikke appen uten nett eller får gamle ikoner på telefonen.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '..', 'app');
const read = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest'));
const cached = [...read('sw.js').match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('alt siden trenger, ligger i lageret for bruk uten nett', () => {
  const used = [...read('index.html').matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  const fonts = [...read('style.css').matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:'));
  for (const f of [...used, ...fonts, ...manifest.icons.map((i) => i.src)]) assert.ok(cached.includes(f), `${f} mangler i sw.js`);
  for (const f of cached.filter((x) => x !== './')) assert.ok(fs.existsSync(path.join(APP, f)), `${f} finnes ikke`);
});

test('PDF-leseren har nytt navn i lageret når filene er byttet', () => {
  const sw = read('sw.js');
  const files = [...sw.match(/const PDFJS_FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const all = fs.readdirSync(path.join(APP, 'pdfjs')).filter((f) => !f.startsWith('LICENSE')).map((f) => `pdfjs/${f}`);
  assert.deepEqual([...files].sort(), all.sort());
  const sum = crypto.createHash('sha256');
  for (const f of files) sum.update(fs.readFileSync(path.join(APP, f)));
  assert.equal(sw.match(/const PDFJS = '([^']+)'/)[1], `pdfjs-${sum.digest('hex').slice(0, 8)}`);
});

test('utrullingen finner stedet der versjonen settes inn', () => {
  for (const f of ['sw.js', 'app.js']) assert.ok(read(f).includes('maskevenn-dev'), f);
});

test('manifestet har ikke theme_color', () => {
  assert.ok(!('theme_color' in manifest), 'Android ville farget navigasjonslinjen med den, lik i lyst og mørkt');
});

test('et ikon som endres, får nytt filnavn', () => {
  const known = JSON.parse(fs.readFileSync(path.join(__dirname, 'ikoner.json'), 'utf8'));
  for (const f of fs.readdirSync(APP).filter((x) => /^ikon-.*\.(png|svg)$/.test(x))) {
    const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(APP, f))).digest('hex');
    assert.ok(known[f], `Ny ikonfil. Legg inn "${f}": "${sum}" i test/ikoner.json`);
    assert.equal(sum, known[f], `${f} er endret. Gi filen nytt navn, ellers beholder telefonene det gamle ikonet`);
  }
});
