'use strict';
/* Det viktigste i appen: ingenting brukeren har lagret, skal gå tapt når det kommer en ny versjon. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect, APP, FOTO, count, dlg, nav, save, tap, state, addPattern, skip, seed, stored, pdf } = require('./hjelp');

const ROOT = path.join(APP, '..');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 1 << 28 });
const sample = (v) => JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'data', `v${v}.json`), 'utf8'));
const { VERSION } = require(path.join(APP, 'lager.js'));

// De første og største versjonene som har ligget ute, og de fem siste som ble lagt inn i repoet.
const MILESTONES = ['cc51106', 'cc7824b', 'ef7fc23', '3e817b4', '0252ab5'];
const latest = git('log', '-5', '--format=%h', '--abbrev=7', '--', 'app').toString().trim().split('\n');
const releases = [...new Set([...MILESTONES, ...latest])];

const PDF = pdf(2).buffer.toString('base64');
const PNG = fs.readFileSync(FOTO).toString('base64');
// Filene som hører til eksempelet, i papirkurven også. Tiden settes til i går, ellers tømmes papirkurven med rette.
function phone(data) {
  for (const t of data.trash || []) t.at = Date.now() - 864e5;
  const patterns = [...data.projects.flatMap((x) => x.patterns || []), ...(data.trash || []).flatMap((t) => t.pattern || [])];
  return {
    files: patterns.filter((x) => x.kind === 'fil').map((x) => ({ id: x.id, name: `${x.name}.pdf`, type: 'application/pdf', data: PDF })),
    safe: data.projects.filter((x) => x.photo).map((x) => ({ id: x.photo, type: 'image/png', data: PNG })),
  };
}
// Alt i want finnes likt i got. got kan ha mer.
function contains(got, want, at) {
  if (want && typeof want === 'object') {
    expect(got && typeof got === 'object', `${at} mangler`).toBeTruthy();
    if (Array.isArray(want)) expect(got.length, `antall i ${at}`).toBe(want.length);
    for (const k of Object.keys(want)) contains(got[k], want[k], `${at}.${k}`);
  } else expect(got, at).toStrictEqual(want);
}
const active = (p, version) => expect.poll(() => p.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('maskevenn-')).join()).catch(() => 'siden lastes på nytt'), { message: `versjon ${version} er tatt i bruk`, timeout: 15000 }).toBe(`maskevenn-${version}`);
async function kept(p, before) {
  const { v, guide, ...want } = before.state;
  const got = await state(p);
  contains(got, want, 'lagret');
  if (guide) for (const x of got.projects) contains(x.guide, guide, 'guide');
  for (const name of ['maskevenn', 'maskevenn-trygt']) {
    const now = new Map((await stored(p, name)).map((f) => [f.id, f]));
    for (const f of before[name]) expect(now.get(f.id), `${f.id} i ${name}`).toEqual(f);
  }
}

for (const release of releases) {
  test(`oppdatering fra ${release}: alt som er lagret, blir med`, async ({ p, site }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maskevenn-'));
    try {
      execFileSync('tar', ['-x', '-C', dir], { input: git('archive', release, 'app') });
      const old = path.join(dir, 'app');
      const lager = path.join(old, 'lager.js');
      const data = sample(fs.existsSync(lager) ? require(lager).VERSION : 2);
      const files = phone(data);
      site.root = old;
      site.version = 'gammel';
      await seed(p, site, data, files);
      await p.goto(site.url);
      await active(p, 'gammel');
      await nav(p, 'teller');
      await tap(p, 2);
      await expect(count(p)).toHaveText('36');
      const before = { state: await state(p), maskevenn: files.files, 'maskevenn-trygt': files.safe };

      site.root = APP;
      site.version = 'ny';
      await p.reload();
      await active(p, 'ny');
      await p.reload();
      await expect(count(p)).toHaveText('36');
      await p.waitForTimeout(300);
      await kept(p, before);

      // Appen skal også tåle at man bruker den videre.
      await tap(p, 1);
      await p.reload();
      await expect(count(p)).toHaveText('37');
      before.state.projects[0].count = 37;
      before.state.projects[0].used = (await state(p)).projects[0].used;
      await kept(p, before);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

for (let v = 1; v <= VERSION; v++) {
  test(`data på form ${v} vises riktig`, async ({ p, site }) => {
    const data = { ...sample(v), active: 'p1' };
    await seed(p, site, data, phone(data));
    await p.goto(site.url);
    await nav(p, 'teller');
    await expect(p.locator('h1')).toContainText('Lue til Åse');
    await expect(count(p)).toHaveText('34');
    await expect(p.locator('.item')).toHaveCount(3);
    await expect(p.locator('.note')).toContainText('Tynn ull');
    // Feltet «Her er jeg i oppskriften» er borte fra skjermen, men teksten skal finnes i notatene.
    if (data.projects[0].her) await expect(p.locator('.note')).toContainText(data.projects[0].her);
  });
}

test('filer slettes først når de har vært ute av bruk i 30 dager', async ({ p, site }) => {
  const file = (id) => ({ id, name: `${id}.pdf`, type: 'application/pdf', data: PDF });
  const ago = (days) => Date.now() - days * 864e5;
  const data = { v: 3, active: 'a', projects: [{ id: 'a', name: 'Lue', patterns: [{ id: 'ibruk', kind: 'fil', name: 'Lue' }] }] };
  await seed(p, site, data, {
    files: ['ibruk', 'nettopp', 'dag29', 'dag31'].map(file),
    safe: [{ id: 'papirkurv', since: { ibruk: ago(99), dag29: ago(29), dag31: ago(31) } }],
  });
  await p.goto(site.url);
  const left = async () => (await stored(p, 'maskevenn')).map((f) => f.id).filter((id) => !id.startsWith('bilde:')).sort();
  await expect.poll(left).toEqual(['dag29', 'ibruk', 'nettopp']);
});

test('knappen Oppdater gir ny versjon og beholder tallet', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 4);
  await active(p, 'test1');
  await p.reload();
  site.version = 'test2';
  await p.reload();
  await p.click('[data-do=reload]', { timeout: 15000 });
  await active(p, 'test2');
  await expect(count(p)).toHaveText('4');
});

test('appen virker uten nett', async ({ p, site, context }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 3);
  await active(p, 'test1');
  await context.setOffline(true);
  await p.reload();
  await expect(count(p)).toHaveText('3');
  await tap(p, 1);
  await expect(count(p)).toHaveText('4');
  expect(await p.evaluate(() => document.fonts.ready.then(() => document.fonts.check('16px "Figtree"')))).toBe(true);
});

for (const [name, broken] of [['skadet', '{"projects":[{"na'], ['borte', null]]) {
  test(`er listen ${name}, hentes den tilbake fra den automatiske kopien`, async ({ p, site }) => {
    await seed(p, site, sample(VERSION));
    await p.goto(site.url);
    await expect.poll(async () => (await stored(p, 'maskevenn-trygt')).filter((f) => f.id.startsWith('kopi:')).length).toBeGreaterThan(0);
    await p.goto(`${site.url}utenfor`);
    await p.evaluate((b) => { if (b === null) localStorage.removeItem('maskevenn'); else localStorage.maskevenn = b; }, broken);
    await p.goto(site.url);
    await expect(p.locator('#toast')).toContainText('hentet tilbake');
    contains((await state(p)).projects, sample(VERSION).projects, 'prosjekter');
    if (broken) expect(await p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('maskevenn-skadet'))?.[1])).toBe(broken);
  });
}

test('sikkerhetskopi kan hentes inn på en ny telefon, med PDF og bilde', async ({ p, site, browser }) => {
  await p.goto(site.url);
  const file = pdf(2);
  await addPattern(p, { file });
  await skip(p);
  await p.click('[data-do=menu]');
  await p.click('[data-do=photo]');
  await p.setInputFiles('#f-file', FOTO);
  await save(p);
  await p.click('[data-do=more]');
  await p.click('[data-do=backup]');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#dlg [data-do=savefile]')]);
  const other = await browser.newContext({ viewport: { width: 412, height: 800 } });
  try {
    const q = await other.newPage();
    await q.goto(site.url);
    await q.click('[data-do=more]');
    await q.click('[data-do=backup]');
    await q.setInputFiles('#b-file', await d.path());
    await q.waitForTimeout(200);
    await q.click('[data-do=restore]');
    await expect(dlg(q)).toBeHidden();
    await expect.poll(() => q.evaluate(() => document.querySelector('.photo')?.naturalWidth || 0)).toBeGreaterThan(100);
    const mine = (await state(p)).projects[0];
    const theirs = (await state(q)).projects.find((x) => x.id === mine.id);
    contains(theirs, mine, 'prosjekt');
    expect((await stored(q, 'maskevenn')).find((f) => f.id === mine.patterns[0].id).data).toBe(file.buffer.toString('base64'));
  } finally { await other.close(); }
});

test('ugyldig sikkerhetskopi endrer ingenting', async ({ p, site }) => {
  await seed(p, site, sample(VERSION));
  await p.goto(site.url);
  const before = (await state(p)).projects;
  await p.click('[data-do=more]');
  await p.click('[data-do=backup]');
  await p.fill('#b-text', 'tull');
  await p.click('[data-do=restore]');
  await expect(p.locator('#b-msg')).toContainText('ikke ut som');
  expect((await state(p)).projects).toEqual(before);
});

test('sier fra når enheten ikke får lagret', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('fullt', 'QuotaExceededError'); }; });
  await tap(p, 1);
  await expect(p.locator('#toast')).toContainText('Får ikke lagret');
});
