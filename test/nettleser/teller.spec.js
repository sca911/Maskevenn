'use strict';
const { test, expect, count, nav, save, tap, seed } = require('./hjelp');

test('teller, trekker fra og husker tallet når appen åpnes igjen', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 13);
  await expect(count(p)).toHaveText('13');
  await p.reload();
  await expect(count(p)).toHaveText('13');
  await p.click('[data-do=minus]');
  await expect(count(p)).toHaveText('12');
});

test('nullstilling kan angres', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 5);
  await p.click('[data-do=reset]');
  await expect(count(p)).toHaveText('0');
  await p.click('#toast button');
  await expect(count(p)).toHaveText('5');
  await p.reload();
  await expect(count(p)).toHaveText('5');
});

test('rapport, påminnelse og egen teller', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 12);
  await p.click('.add [data-do=item]');
  await p.fill('#i-every', '8');
  await p.fill('#i-from', '1');
  await save(p);
  await expect(p.locator('.item output')).toHaveText(/^\s*5\/8\s*$/);
  await p.click('.add [data-do=item]');
  await p.click('#dlg label >> text=Påminnelse');
  await p.fill('#i-name', 'Flett <b>3</b>');
  await p.fill('#i-every', '6');
  await p.fill('#i-from', '7');
  await save(p);
  await expect(p.locator('.now')).toContainText('Flett <b>3</b>');
  await tap(p, 1);
  await expect(p.locator('.now')).not.toContainText('Flett');
  await p.click('.add [data-do=item]');
  await p.click('#dlg >> text=Egen teller');
  await p.fill('#i-name', 'Ermer');
  await save(p);
  await p.click('[data-do=sub][data-by="1"]');
  await p.reload();
  await expect(p.locator('.item', { hasText: 'Ermer' }).locator('output')).toHaveText(/^\s*1\s*$/);
});

test('en felleplan følger telleren til den er ferdig', async ({ p, site }) => {
  await p.goto(site.url);
  await nav(p, 'felle');
  await p.click('#t-lue');
  await p.fill('#g-lue-sts', '93');
  await p.click('[data-do=follow]');
  await expect(p.locator('.now')).toContainText('Jevn ut');
  await p.reload();
  await expect(p.locator('.now')).toContainText('Luetopp');
  await tap(p, 40);
  await expect(p.locator('.now')).toContainText('er ferdig, du har 8 masker');
});

// Simen: tallet og knappene skal ikke hoppe når en omgang krever noe.
for (const [width, height] of [[412, 800], [390, 664], [320, 568]]) {
  test(`tallet og knappene står i ro gjennom felling og påminnelser, ${width} bred`, async ({ p, site }) => {
    await p.setViewportSize({ width, height });
    await p.goto(site.url);
    await nav(p, 'felle');
    await p.click('#t-lue');
    await p.fill('#g-lue-sts', '93');
    await p.click('[data-do=follow]');
    for (const [name, every] of [['Flett 3 over 3', '4'], ['Bytt farge og husk å feste tråden på baksiden før du går videre til neste diagram i oppskriften', '5']]) {
      await p.click('.add [data-do=item]');
      await p.click('#dlg label >> text=Påminnelse');
      await p.fill('#i-name', name);
      await p.fill('#i-every', every);
      await p.fill('#i-from', '3');
      await save(p);
    }
    const places = () => p.evaluate(() => Object.fromEntries(['.tap', '.press .round', '#ferdig', '.now'].map((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [s, [r.x, r.y + scrollY, r.width, r.height]];
    })));
    await p.waitForTimeout(200);
    const start = await places();
    const looks = new Set();
    for (let i = 1; i <= 26; i++) {
      await p.click('#ferdig');
      const now = await places();
      for (const [what, box] of Object.entries(start)) {
        box.forEach((v, k) => expect(Math.abs(now[what][k] - v), `${what} flyttet seg på omgang ${i}`).toBeLessThan(0.5));
      }
      looks.add(await p.locator('.now').getAttribute('class'));
    }
    expect(looks.size, 'testen skal ha vært innom omganger med og uten noe å gjøre').toBeGreaterThan(1);
  });
}

test('to faner med samme app overskriver ikke hverandre', async ({ p, site, context }) => {
  await p.goto(site.url);
  await nav(p, 'teller');
  const other = await context.newPage();
  await other.goto(site.url);
  await tap(other, 3);
  await expect(count(p)).toHaveText('3');
  await tap(p, 1);
  await expect(count(other)).toHaveText('4');
});

test('farlig tekst i lagrede data blir vist som tekst', async ({ p, site }) => {
  const evil = '<img src=x onerror="window.hacked=1">';
  await seed(p, site, { v: 3, view: 'teller', active: 'a', projects: [{ id: 'a', name: evil, note: evil, garn: evil, count: 1, items: [{ id: 'i', type: 'teller', name: evil }], patterns: [{ id: 'l', kind: 'lenke', name: evil, url: 'https://a.no/' }] }] });
  await p.goto(site.url);
  await expect(p.locator('h1')).toContainText('<img');
  await nav(p, 'prosjekter');
  await p.click('[data-do=menu]');
  await p.waitForTimeout(100);
  expect(await p.evaluate(() => window.hacked)).toBeUndefined();
});
