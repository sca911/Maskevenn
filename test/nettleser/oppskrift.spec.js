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

/* Leseren. Fingerbevegelsene sendes gjennom Chrome selv, slik de kommer fra en berøringsskjerm. */
const at = () => {
  const box = document.querySelector('#read'), sheets = box.firstChild, first = document.querySelector('.leaf').getBoundingClientRect();
  const top = [...document.querySelectorAll('.leaf')].findLast((e) => e.offsetTop <= box.scrollTop + 1);
  return { zoom: first.width / box.clientWidth, page: Number(top.dataset.n), y: (box.scrollTop - top.offsetTop) / top.offsetHeight, x: box.scrollLeft / sheets.offsetWidth };
};
const view = async (p) => {
  // Rullingen skjer utenfor siden, så vent til den har stått i ro en stund.
  await p.evaluate(async () => {
    const box = document.querySelector('#read');
    const now = () => [box.scrollTop, box.scrollLeft, box.firstChild.offsetWidth].join();
    for (let still = 0, last = now(); still < 8;) { await new Promise(requestAnimationFrame); still = now() === last ? still + 1 : 0; last = now(); }
  });
  return p.evaluate(at);
};
const same = (a, b) => {
  expect(a.page).toBe(b.page);
  for (const k of ['zoom', 'x', 'y']) expect(Math.abs(a[k] - b[k]), `${k}: ${a[k]} mot ${b[k]}`).toBeLessThan(0.006);
};
const openReader = async (p) => {
  await p.click('.top >> text=Oppskrift');
  await expect(p.locator('.leaf canvas').first()).toBeVisible();
  await p.waitForTimeout(100);
};
async function hand(p) {
  const cdp = await p.context().newCDPSession(p);
  return {
    pinch: (scaleFactor, x = 206, y = 350) => cdp.send('Input.synthesizePinchGesture', { x, y, scaleFactor, gestureSourceType: 'touch', relativeSpeed: 2000 }),
    // Holder stille før fingeren løftes når flick er usant, så arket ikke glir videre.
    drag: async (dx, dy, { flick = false } = {}) => {
      const finger = (k) => [{ x: 206 + dx * k, y: 400 + dy * k }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(0) });
      for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: finger(i / 10) }); await p.waitForTimeout(10); }
      if (!flick) await p.waitForTimeout(100);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    doubleTap: async (x, y) => {
      for (let i = 0; i < 2; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await p.waitForTimeout(30);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await p.waitForTimeout(60);
      }
    },
  };
}

test('leseren: knip, dra i alle retninger og dobbelttrykk, uten delingsmenyen', async ({ p }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await p.evaluate(() => { navigator.canShare = () => true; navigator.share = async () => { window.shared = true; }; });
  await p.click('.card .face');
  await openReader(p);
  await expect(p.locator('.leaf')).toHaveCount(14);
  expect(await p.locator('.leaf canvas').count(), 'bare sidene i nærheten er tegnet').toBeLessThan(6);
  expect((await view(p)).zoom).toBeCloseTo(1, 1);
  const h = await hand(p);
  await h.pinch(3);
  const near = await view(p);
  expect(near.zoom).toBeGreaterThan(2);
  expect(await p.evaluate(() => visualViewport.scale), 'bare oppskriften zoomes, ikke hele appen').toBe(1);
  await h.drag(-60, -170);
  const moved = await view(p);
  expect(moved.x).toBeGreaterThan(near.x + 0.02);
  expect(moved.y).toBeGreaterThan(near.y + 0.05);
  await h.drag(100, 120);
  const back = await view(p);
  expect(back.x).toBeLessThan(moved.x);
  expect(back.y).toBeLessThan(moved.y);
  // Skarpt også innzoomet: det man ser, er tegnet med minst like mange punkter som skjermen har.
  await expect.poll(() => p.evaluate(() => { const c = document.querySelector('.leaf .sharp') || document.querySelector('.leaf .whole'); return c.width / c.getBoundingClientRect().width; })).toBeGreaterThanOrEqual(0.99);
  await h.doubleTap(206, 350);
  await expect.poll(async () => (await view(p)).zoom).toBeCloseTo(1, 1);
  await h.doubleTap(100, 300);
  await expect.poll(async () => (await view(p)).zoom).toBeCloseTo(2.5, 1);
  // Sveip: arket glir videre etter at fingeren er løftet. Prøves flere ganger, for en treg maskin kan ligne en finger som stopper.
  await expect(async () => {
    const top = () => p.evaluate(() => document.querySelector('#read').scrollTop);
    const before = await top();
    await h.drag(0, -60, { flick: true });
    await view(p);
    expect(await top() - before).toBeGreaterThan(75);
  }).toPass();
  await p.click('[data-read=ut]');
  await expect.poll(async () => (await view(p)).zoom).toBeCloseTo(2.5 / 1.5, 1);
  expect(await p.evaluate(() => window.shared)).toBeUndefined();
});

test('knip holder punktet under fingrene i ro', async ({ p }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await p.click('.card .face');
  await openReader(p);
  const under = () => p.evaluate(() => { const l = document.elementFromPoint(120, 420).closest('.leaf'), r = l.getBoundingClientRect(); return { n: l.dataset.n, x: (120 - r.left) / r.width, y: (420 - r.top) / r.height }; });
  const before = await under();
  await (await hand(p)).pinch(2.5, 120, 420);
  const after = await under();
  expect(after.n).toBe(before.n);
  expect(Math.abs(after.x - before.x)).toBeLessThan(0.05);
  expect(Math.abs(after.y - before.y)).toBeLessThan(0.05);
});

for (const [name, file] of [['PDF', () => pdf()], ['bilde', () => FOTO]]) {
  test(`${name}: samme utsnitt når man åpner igjen, uansett hvordan man gikk ut`, async ({ p, site, context }) => {
    await addPattern(p, { file: file() });
    await skip(p);
    await p.click('.card .face');
    await openReader(p);
    const h = await hand(p);
    if (name === 'PDF') { await p.evaluate(() => document.querySelector('.leaf[data-n="7"]').scrollIntoView()); await p.waitForTimeout(100); }
    await h.pinch(3);
    await h.drag(-90, -130);
    let seen = await view(p);
    expect(seen.x).toBeGreaterThan(0.05);
    if (name === 'PDF') expect(seen.page).toBeGreaterThanOrEqual(7);
    // Lukk
    await p.click('#dlg [data-do=close]');
    await expect(dlg(p)).toBeHidden();
    await openReader(p);
    same(await view(p), seen);
    // Tilbakeknappen i samme øyeblikk som man har rullet
    await p.evaluate(() => { document.querySelector('#read').scrollTop -= 40; });
    await p.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); }));
    seen = await p.evaluate(at);
    await p.goBack();
    await expect(dlg(p)).toBeHidden();
    await openReader(p);
    same(await view(p), seen);
    // Appen stenges mens leseren er åpen, og kommer opp igjen med ny versjon
    await p.evaluate(() => { document.querySelector('#read').scrollTop -= 30; });
    await p.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); }));
    seen = await p.evaluate(at);
    site.version = 'test2';
    await p.close();
    const q = await context.newPage();
    await q.goto(site.url);
    await openReader(q);
    same(await view(q), seen);
    // Skjermen snus og snus tilbake
    await q.setViewportSize({ width: 800, height: 412 });
    await q.waitForTimeout(200);
    expect((await view(q)).page).toBe(seen.page);
    await q.setViewportSize({ width: 412, height: 800 });
    await q.waitForTimeout(200);
    same(await view(q), seen);
  });
}

test('hver oppskrift husker sitt eget sted', async ({ p }) => {
  for (const n of [5, 9]) { await addPattern(p, { file: { ...pdf(n), name: `${n} sider.pdf` } }); await skip(p); }
  await p.click('.card .face');
  const open = async (i) => { await p.locator('.recipe .btn[data-how=les]').nth(i).click(); await expect(p.locator('.leaf canvas').first()).toBeVisible(); };
  for (const [i, n] of [[0, 3], [1, 8]]) {
    await open(i);
    await p.evaluate((k) => document.querySelector(`.leaf[data-n="${k}"]`).scrollIntoView(), n);
    await p.waitForTimeout(100);
    await p.click('#dlg [data-do=close]');
    await expect(dlg(p)).toBeHidden();
  }
  for (const [i, n] of [[0, 3], [1, 8]]) {
    await open(i);
    expect((await view(p)).page).toBe(n);
    await p.click('#dlg [data-do=close]');
    await expect(dlg(p)).toBeHidden();
  }
});

test('stedet lagret av den første leseren blir med', async ({ p }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await p.evaluate(() => { const id = JSON.parse(localStorage.maskevenn).projects[0].patterns[0].id; localStorage.setItem('maskevenn-lest', JSON.stringify({ [id]: { at: 0.53, zoom: 2 } })); });
  await p.click('.card .face');
  await openReader(p);
  const now = await view(p);
  expect(now.page).toBe(8);
  expect(now.zoom).toBeCloseTo(2, 1);
});

test('oppskriften kan leses uten nett', async ({ p, context }) => {
  await addPattern(p, { file: pdf() });
  await skip(p);
  await p.click('.card .face');
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await context.setOffline(true);
  await p.reload();
  await openReader(p);
  await expect(p.locator('.leaf')).toHaveCount(14);
});

test('bilde som oppskrift kan leses', async ({ p }) => {
  await addPattern(p, { file: FOTO });
  await skip(p);
  await p.click('.card .face');
  await p.click('.recipe [data-how=les] >> nth=0');
  await expect(p.locator('.leaf .whole')).toBeVisible();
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
