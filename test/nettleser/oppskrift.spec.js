'use strict';
const fs = require('node:fs');
const { test, expect, FOTO, dlg, nav, save, state, addPattern, skip, pdf } = require('./hjelp');

const photo = async (p) => (await state(p))?.projects[0].photo;
const shown = (p) => expect.poll(() => p.evaluate(() => document.querySelector('.photo')?.naturalWidth || 0), 'prosjektbildet vises').toBeGreaterThan(100);
const openPhoto = async (p) => { await p.click('[data-do=menu]'); await p.click('[data-do=photo]'); };

test.beforeEach(async ({ p, site }) => { await p.goto(site.url); });

test('feil lenke gir beskjed og lagrer ingenting', async ({ p }) => {
  await addPattern(p, {});
  await expect(p.locator('#b-msg')).toContainText('Lim inn');
  await p.fill('#o-url', 'javascript:alert(1)');
  await p.click('#dlg .main');
  await expect(p.locator('#b-msg')).toContainText('ikke riktig');
  expect((await state(p))?.projects[0].patterns ?? []).toEqual([]);
});

test('lagret PDF er den samme når den hentes ut igjen', async ({ p }) => {
  const file = pdf(2);
  await addPattern(p, { file });
  await skip(p);
  await p.reload();
  await p.click('[data-do=menu]');
  await expect(p.locator('.recipe .thumb img')).toBeVisible();
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#dlg [data-how=ned]')]);
  expect(d.suggestedFilename()).toBe(file.name);
  expect(fs.readFileSync(await d.path()).equals(file.buffer)).toBe(true);
  await p.evaluate(() => { navigator.canShare = () => true; navigator.share = async (x) => { window.shared = `${x.files[0].name}|${x.files[0].type}`; }; });
  await expect(p.locator('#toast')).toContainText('Lastet ned');
  await p.click('[data-do=menu]');
  await p.click('#dlg [data-how=les]');
  await p.click('#dlg [data-how=del]');
  await expect.poll(() => p.evaluate(() => window.shared)).toBe('Selbu vott.pdf|application/pdf');
});

test('oppskriften leses i appen, uten delingsmenyen, og husker stedet', async ({ p, context }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await p.evaluate(() => { navigator.canShare = () => true; navigator.share = async () => { window.shared = true; }; });
  await p.click('.card .face');
  await p.click('.top >> text=Oppskrift');
  await expect(p.locator('.leaf')).toHaveCount(14);
  await expect(p.locator('.leaf[data-n="1"] canvas')).toBeVisible();
  expect(await p.locator('.leaf canvas').count(), 'bare sidene i nærheten er tegnet').toBeLessThan(6);
  await p.click('[data-read=inn]');
  await expect.poll(() => p.evaluate(() => { const r = document.querySelector('#read'); return r.scrollWidth > r.clientWidth * 1.4; })).toBe(true);
  await p.evaluate(() => document.querySelector('.leaf[data-n="7"]').scrollIntoView());
  await expect(p.locator('.leaf[data-n="7"] canvas')).toBeVisible();
  await expect.poll(() => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('maskevenn-lest') || '{}'))[0]?.at)).toBeGreaterThan(0.4);
  expect(await p.evaluate(() => window.shared)).toBeUndefined();
  await p.goBack();
  await expect(dlg(p)).toBeHidden();
  await expect(p.locator('.tap')).toBeVisible();
  // Uten nett, i en app som er startet på nytt.
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await context.setOffline(true);
  await p.reload();
  await p.click('.top >> text=Oppskrift');
  await expect(p.locator('.leaf[data-n="7"] canvas')).toBeInViewport();
});

test('bilde som oppskrift kan leses', async ({ p }) => {
  await addPattern(p, { file: FOTO });
  await skip(p);
  await p.click('.card .face');
  await p.click('.recipe [data-how=les] >> nth=0');
  await expect(p.locator('.leaf canvas')).toBeVisible();
});

test('slettet oppskrift kan angres, og filen er der fortsatt', async ({ p }) => {
  await addPattern(p, { file: pdf(1) });
  await skip(p);
  await p.click('.card .face');
  await p.click('[data-do=delpattern]');
  await expect(p.locator('[data-how=ned]')).toHaveCount(0);
  await p.click('#toast button');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('[data-how=ned]')]);
  expect(d.suggestedFilename()).toBe('Selbu vott.pdf');
});

test('spør om prosjektbilde når oppskriften legges inn, og man kan hoppe over', async ({ p }) => {
  await addPattern(p, { file: pdf() });
  await expect(dlg(p)).toContainText('Vil du ha et prosjektbilde?');
  await expect(p.locator('#pages .page')).toHaveCount(14);
  await expect(p.locator('.page[data-n="1"] canvas')).toBeVisible();
  await skip(p);
  expect(await photo(p)).toBeFalsy();
  expect((await state(p)).projects[0].patterns).toHaveLength(1);
});

test('en side i oppskriften blir prosjektbilde med valgt utsnitt', async ({ p }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await openPhoto(p);
  await expect(p.locator('.strip .page canvas').first()).toBeVisible();
  await p.click('text=Se alle sidene');
  await p.click('#pages .page[data-n="3"]');
  await expect(p.locator('#crop canvas')).toBeVisible();
  await p.evaluate(() => { const e = document.querySelector('#crop'); e.scrollTop = e.scrollHeight; });
  await save(p);
  await p.reload();
  await shown(p);
  const [r, g, b] = await p.evaluate(() => {
    const i = document.querySelector('.photo'), c = document.createElement('canvas');
    c.width = i.naturalWidth; c.height = i.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(i, 0, 0);
    return [...x.getImageData(c.width / 2, c.height - 20, 1, 1).data];
  });
  expect(b, 'det blå feltet nederst på side 3').toBeGreaterThan(200);
  expect(r + g).toBeLessThan(80);
});

test('bildet man har, byttes aldri uten at man velger et nytt', async ({ p }) => {
  await openPhoto(p);
  await p.setInputFiles('#f-file', FOTO);
  await save(p);
  await shown(p);
  const first = await photo(p);
  await addPattern(p, { file: pdf(3) });
  await expect(dlg(p)).toContainText('Vil du bytte prosjektbilde?');
  await skip(p);
  expect(await photo(p)).toBe(first);
  await addPattern(p, { file: pdf(3) });
  await p.click('#pages .page[data-n="1"]');
  await expect(p.locator('#crop canvas')).toBeVisible();
  await p.click('#dlg [data-do=close]');
  expect(await photo(p)).toBe(first);
  await openPhoto(p);
  await p.click('[data-do=delphoto]');
  await p.click('#toast button');
  await shown(p);
});

test('bilde fra lenke lagres på enheten og vises uten nett', async ({ p, context }) => {
  await addPattern(p, { url: 'https://eksempel.no/votter' });
  await expect(dlg(p)).toContainText('Appen kan hente bildet');
  await p.click('text=Hent bildet');
  await expect(dlg(p)).toBeHidden();
  await shown(p);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await context.setOffline(true);
  await p.reload();
  await shown(p);
});

test('finner ikke appen et bilde, sier den hvorfor og endrer ingenting', async ({ p, site }) => {
  site.photo = { status: 422, type: 'application/json', body: '{"feil":"ingen-bilder"}' };
  await p.route('https://eksempel.no/**', (r) => r.abort());
  await openPhoto(p);
  await p.fill('#f-url', 'https://eksempel.no/tom');
  await p.click('#dlg .main');
  await expect(p.locator('#b-msg')).toContainText('Fant ikke noe bilde');
  expect(await photo(p)).toBeFalsy();
});

test('ødelagt PDF stopper ingenting', async ({ p }) => {
  await addPattern(p, { file: { name: 'odelagt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('ikke en pdf') } });
  await expect(dlg(p)).toContainText('Fikk ikke åpnet oppskriften');
  await skip(p);
  await nav(p, 'teller');
  await expect(p.locator('.recipe')).toContainText('odelagt');
});
