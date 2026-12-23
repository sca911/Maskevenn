'use strict';
const base = require('@playwright/test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { expect } = base;
const APP = path.join(__dirname, '..', '..', 'app');
const FOTO = path.join(APP, 'ikon-salvie-512.png');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };

/* En liten nettside som viser appen. site.root og site.version kan byttes midt i en test, som ved en utlegging. */
async function startSite() {
  const site = { root: APP, version: 'test1', photo: { status: 200, type: 'image/png', body: fs.readFileSync(FOTO) }, konto: { klar: false, inn: false } };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    // Tom side på samme adresse: utenfor appen, men med tilgang til samme lager.
    if (url === '/utenfor') return send(200, 'text/html', '<title>Utenfor</title>');
    if (url === '/bilde.php') { req.resume(); return send(site.photo.status, site.photo.type, site.photo.body); }
    if (url === '/konto.php') return konto(site, req, res, send);
    const file = path.join(site.root, url.endsWith('/') ? `${url}index.html` : url);
    if (!file.startsWith(site.root) || !fs.existsSync(file)) return send(404, 'text/plain', '');
    let body = fs.readFileSync(file);
    if (['/sw.js', '/app.js'].includes(url)) body = body.toString().replaceAll('maskevenn-dev', `maskevenn-${site.version}`);
    return send(200, TYPES[path.extname(file)] || 'application/octet-stream', body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  site.url = `http://localhost:${server.address().port}/`;
  site.close = () => { server.closeAllConnections(); server.close(); };
  return site;
}

/* Det konto.php svarer telefonen. Selve innloggingen prøves i test/konto.test.php. */
function konto(site, req, res, send) {
  if (req.method === 'GET') {
    site.konto.inn = true;
    res.writeHead(303, { location: './?disk=ok' });
    return res.end();
  }
  let what = '';
  req.on('data', (d) => { what += d; });
  req.on('end', () => {
    const json = (status, x) => send(status, 'application/json', JSON.stringify(x));
    if (what === 'status') return json(200, { klar: site.konto.klar });
    if (what === 'koble-fra') { site.konto.inn = false; return json(200, { ok: true }); }
    return site.konto.inn ? json(200, { nokkel: 'laant', sekunder: 3599 }) : json(401, { feil: 'logg-inn' });
  });
}

/* En liten utgave av Google Disk som husker filene. Kan deles av flere telefoner. */
async function drive(context, disk = { files: new Map(), next: 1, fail: null, puts: 0 }) {
  const wait = new Map();
  await context.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request(), url = new URL(req.url()), id = url.pathname.split('/files/')[1];
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'location' };
    const json = (x, status = 200, more = {}) => route.fulfill({ status, headers: { ...cors, ...more }, contentType: 'application/json', body: JSON.stringify(x) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.headers().authorization !== 'Bearer laant') return json({ error: { code: 401 } }, 401);
    const why = disk.fail?.(req, url);
    if (why) return why === 'nett' ? route.abort() : json({ error: { errors: [{ reason: why }] } }, 403);
    if (url.pathname.endsWith('/about')) return json({ user: { emailAddress: 'anna@example.com' } });
    if (url.searchParams.get('okt')) {
      const { meta, id: old } = wait.get(url.searchParams.get('okt'));
      const body = req.postDataBuffer(), key = old || `d${disk.next++}`;
      const was = disk.files.get(key)?.file || {};
      const file = { ...was, id: key, ...meta, appProperties: { ...was.appProperties, ...meta.appProperties }, size: String(body.length), modifiedTime: new Date().toISOString() };
      disk.files.set(key, { file, body });
      disk.puts++;
      return json(file);
    }
    if (url.pathname.startsWith('/upload/')) {
      const okt = String(Math.random());
      wait.set(okt, { meta: req.postDataJSON(), id });
      return json({}, 200, { location: `https://www.googleapis.com/upload/drive/v3/files?okt=${okt}` });
    }
    if (req.method() === 'PATCH') {
      const { file } = disk.files.get(id);
      for (const [k, v] of Object.entries(req.postDataJSON().appProperties)) if (v === null) delete file.appProperties[k]; else file.appProperties[k] = v;
      return json({ appProperties: file.appProperties });
    }
    if (req.method() === 'DELETE') { disk.files.delete(id); return route.fulfill({ status: 204, headers: cors }); }
    if (id) return route.fulfill({ status: 200, headers: cors, contentType: disk.files.get(id).file.mimeType, body: disk.files.get(id).body });
    return json({ files: [...disk.files.values()].map((f) => f.file) });
  });
  return disk;
}

/* Testen feiler hvis siden gir en feil i JavaScript, uansett hva testen ellers sjekker. */
const test = base.test.extend({
  site: async ({}, use) => {
    const site = await startSite();
    await use(site);
    site.close();
  },
  p: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(page);
    expect(errors, 'feil i JavaScript').toEqual([]);
  },
});

const count = (p) => p.locator('.tap b');
const dlg = (p) => p.locator('#dlg');
const nav = (p, view) => p.click(`#nav-${view}`);
// Når en dialog lukkes, går nettleseren ett steg tilbake i loggen. Lastes siden på nytt midt i det, avbrytes lastingen.
const closed = async (p) => { await expect(dlg(p)).toBeHidden(); await p.waitForTimeout(80); };
const save = async (p) => { await p.click('#dlg .main'); await closed(p); };
const tap = async (p, times) => { for (let i = 0; i < times; i++) await p.click('.tap'); };
// Det som er lagret, eller null før appen har lagret noe.
const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('maskevenn')));
const fits = async (p, what) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what} er bredere enn skjermen`).toBeLessThanOrEqual(0);

async function newProject(p, name) {
  await nav(p, 'prosjekter');
  await p.click('[data-do=newproject]');
  await p.fill('#p-name', name);
  await save(p);
}
// Legger inn en oppskrift fra menyen på første prosjekt. Spørsmålet om prosjektbilde står åpent etterpå.
async function addPattern(p, { url, file }) {
  await p.click('[data-do=menu]');
  await p.click('#dlg [data-do=pattern]');
  if (url) await p.fill('#o-url', url);
  if (file) await p.setInputFiles('#o-file', file);
  await p.click('#dlg .main');
}
const skip = async (p) => { await p.click('text=Hopp over'); await closed(p); };

/* Lagrer data og filer slik en telefon ville hatt dem, før appen åpnes. */
async function seed(p, site, data, { files = [], safe = [] } = {}) {
  await p.goto(`${site.url}utenfor`);
  await p.evaluate(async ({ text, files, safe }) => {
    if (text) localStorage.maskevenn = text;
    for (const [name, list] of [['maskevenn', files], ['maskevenn-trygt', safe]]) {
      const db = await new Promise((ok, no) => {
        const q = indexedDB.open(name, 1);
        q.onupgradeneeded = () => q.result.createObjectStore('filer', { keyPath: 'id' });
        q.onsuccess = () => ok(q.result);
        q.onerror = () => no(q.error);
      });
      const t = db.transaction('filer', 'readwrite');
      for (const f of list) t.objectStore('filer').put(f.data ? { ...f, data: Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)).buffer } : f);
      await new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.error); });
      db.close();
    }
  }, { text: data && (typeof data === 'string' ? data : JSON.stringify(data)), files, safe });
}
// Alt som ligger i en av databasene, med innholdet i filene som tekst.
const stored = (p, name) => p.evaluate(async (name) => {
  const db = await new Promise((ok) => { const q = indexedDB.open(name); q.onsuccess = () => ok(q.result); });
  const all = await new Promise((ok) => { const q = db.transaction('filer').objectStore('filer').getAll(); q.onsuccess = () => ok(q.result); });
  db.close();
  return all.map((f) => ({ id: f.id, name: f.name, type: f.type, data: f.data ? btoa(Array.from(new Uint8Array(f.data), (c) => String.fromCharCode(c)).join('')) : '' }));
}, name);

/* En ekte liten PDF med så mange sider man ber om. Side 3 har et blått felt nederst. */
function pdf(pages = 14) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  for (let n = 1; n <= pages; n++) {
    const draw = `BT /F 40 Tf 40 770 Td (Side ${n}) Tj ET${n === 3 ? ' 0 0 1 rg 0 0 595 400 re f' : ''}`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F 3 0 R>>>>/Contents ${3 + n * 2} 0 R>>`, `<</Length ${draw.length}>>stream\n${draw}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return pos; });
  const xref = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return { name: 'Selbu vott.pdf', mimeType: 'application/pdf', buffer: Buffer.from(out, 'latin1') };
}

module.exports = { drive, test, expect, APP, FOTO, count, dlg, closed, nav, save, tap, state, fits, newProject, addPattern, skip, seed, stored, pdf };
