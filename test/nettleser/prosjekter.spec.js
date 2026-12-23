'use strict';
const { test, expect, dlg, nav, save, state, newProject, seed } = require('./hjelp');

const card = (p, name) => p.locator('.all .card', { hasText: name });

test('nytt prosjekt husker alle feltene', async ({ p, site }) => {
  await p.goto(site.url);
  await p.click('[data-do=newproject]');
  await p.fill('#p-name', 'Genser til Åse');
  await p.click('#dlg >> text="Genser"');
  await p.click('#dlg label[data-yarn=fjord]');
  await p.fill('#p-goal', '40');
  await p.fill('#p-note', 'Linje 1\nLinje 2');
  await p.click('summary:has-text("Garn, pinner")');
  await p.fill('#p-garn', 'Finull <i>');
  await p.fill('#p-pinner', '3,5 mm');
  await p.fill('#p-fastM', '24');
  await p.fill('#p-fastO', '32');
  await save(p);
  await p.reload();
  await expect(p.locator('.facts')).toContainText('Finull <i>');
  const made = (await state(p)).projects.at(-1);
  expect(made).toMatchObject({ name: 'Genser til Åse', type: 'genser', yarn: 'fjord', goal: 40, note: 'Linje 1\nLinje 2', garn: 'Finull <i>', pinner: '3,5 mm', fastM: '24', fastO: '32' });
  // Åpne og lagre uten endringer: ingenting forsvinner.
  await p.click('[data-do=edit]');
  await save(p);
  expect((await state(p)).projects.at(-1)).toMatchObject(made);
});

test('markøren står sist når man endrer navnet', async ({ p, site }) => {
  await p.goto(site.url);
  await p.click('[data-do=menu]');
  await p.click('[data-do=edit]');
  await expect(p.locator('#p-name')).toBeFocused();
  await p.keyboard.type(' 2');
  await save(p);
  await expect(p.locator('.cards')).toContainText('Mitt strikketøy 2');
});

test('slettet prosjekt kan angres og hentes fra papirkurven', async ({ p, site }) => {
  await p.goto(site.url);
  await newProject(p, 'Votter');
  const remove = async () => {
    await nav(p, 'prosjekter');
    await card(p, 'Votter').locator('[data-do=menu]').click();
    await p.click('[data-do=edit]');
    await p.click('[data-do=delproject]');
    await expect(card(p, 'Votter')).toHaveCount(0);
  };
  await remove();
  await p.click('#toast button');
  await expect(card(p, 'Votter')).toHaveCount(1);
  await remove();
  await p.reload();
  await expect(card(p, 'Votter')).toHaveCount(0);
  await p.click('[data-do=more]');
  await p.click('[data-do=trash]');
  await p.click('[data-do=untrash]');
  await expect(card(p, 'Votter')).toHaveCount(1);
});

test('papirkurven tømmes først etter 30 dager', async ({ p, site }) => {
  const item = (days) => ({ id: `t${days}`, at: Date.now() - days * 864e5, kind: 'oppskrift', pattern: { id: `z${days}`, kind: 'lenke', name: `n${days}`, url: 'https://a.no/' } });
  await seed(p, site, { v: 3, active: 'a', projects: [{ id: 'a', name: 'Lue' }], trash: [item(31), item(29)] });
  await p.goto(site.url);
  await expect.poll(async () => (await state(p)).trash.map((t) => t.id)).toEqual(['t29']);
});

test('ferdige prosjekter ligger i arkivet', async ({ p, site }) => {
  await p.goto(site.url);
  await newProject(p, 'Skjerf');
  await nav(p, 'prosjekter');
  await card(p, 'Skjerf').locator('[data-do=menu]').click();
  await p.click('[data-do=finish]');
  await p.click('#dlg [data-do=close]');
  await expect(p.locator('.card', { hasText: 'Skjerf' })).toHaveCount(0);
  await p.click('[data-v=arkiv]');
  await expect(card(p, 'Skjerf')).toHaveCount(1);
  await card(p, 'Skjerf').locator('[data-do=menu]').click();
  await p.click('[data-do=archive]');
  await nav(p, 'prosjekter');
  await expect(card(p, 'Skjerf')).toHaveCount(1);
});

test('fullføre: konfetti, påminnelse om trådene og neste prosjekt', async ({ p, site }) => {
  await p.goto(site.url);
  await newProject(p, 'Lue');
  await newProject(p, 'Votter');
  await p.click('.tap');
  await nav(p, 'prosjekter');
  await p.click('.big [data-do=finish]');
  await expect(dlg(p)).toContainText('Votter er ferdig strikket');
  await expect(dlg(p)).toContainText('Husk å feste trådene');
  await expect(p.locator('.confetti')).toHaveCount(1);
  await expect(p.locator('.confetti'), 'konfettien går over av seg selv').toHaveCount(0);
  const made = (await state(p)).projects.find((x) => x.name === 'Votter');
  expect(made).toMatchObject({ done: true, count: 1 });
  await p.click('#dlg [data-do=unfinish]');
  await expect(card(p, 'Votter')).toHaveCount(1);
  expect((await state(p)).projects.find((x) => x.name === 'Votter')).toMatchObject({ done: false, count: 1 });
  await nav(p, 'teller');
  await expect(p.locator('h1')).toHaveText('Votter');
  await p.click('[data-do=finish]');
  await p.click('#dlg [data-do=open] >> text=Lue');
  await expect(p.locator('h1')).toHaveText('Lue');
  await expect(dlg(p)).toBeHidden();
});

test('ingen konfetti når bevegelse er slått av', async ({ p, site }) => {
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.goto(site.url);
  await nav(p, 'teller');
  await p.click('[data-do=finish]');
  await expect(dlg(p)).toContainText('Husk å feste trådene');
  await expect(p.locator('.confetti')).toHaveCount(0);
});

test('prosjektet man strikker på, står også i listen', async ({ p, site }) => {
  await p.goto(site.url);
  await newProject(p, 'Votter');
  await nav(p, 'prosjekter');
  await expect(p.locator('.big')).toContainText('Votter');
  await expect(p.locator('.all .card')).toHaveCount(2);
  await expect(card(p, 'Votter')).toHaveCount(1);
});

test('alle skjermer får plass i lyst og mørkt', async ({ p, site }) => {
  const { fits } = require('./hjelp');
  await p.goto(site.url);
  await newProject(p, 'Et veldig langt prosjektnavn med Sammenhengendeordsomikkekandelesopp');
  for (const [width, colorScheme] of [[320, 'light'], [360, 'dark'], [412, 'light'], [1100, 'dark']]) {
    await p.setViewportSize({ width, height: 700 });
    await p.emulateMedia({ colorScheme });
    await nav(p, 'teller');
    await fits(p, `teller ${width}`);
    await nav(p, 'felle');
    for (const dir of ['#d-oke', '#d-felle']) {
      await p.click(dir);
      for (const id of await p.locator('.tabs button').evaluateAll((l) => l.map((b) => b.id))) {
        await p.click(`#${id}`);
        await fits(p, `guide ${id} ${width}`);
      }
    }
    await nav(p, 'prosjekter');
    await fits(p, `prosjekter ${width}`);
    for (const open of ['newproject', 'more', 'menu']) {
      await p.locator(`[data-do=${open}]`).first().click();
      expect(await dlg(p).evaluate((d) => d.scrollWidth - d.clientWidth), `${open} ${width}`).toBeLessThanOrEqual(0);
      await p.click('#dlg [data-do=close]');
      await expect(dlg(p)).toBeHidden();
    }
    await nav(p, 'felle');
    await p.click('#d-fasthet');
    await fits(p, `strikkefasthet ${width}`);
    await nav(p, 'prosjekter');
  }
});
