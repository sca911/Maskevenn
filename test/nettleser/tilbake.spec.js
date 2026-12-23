'use strict';
const { test, expect, dlg, nav, tap, save } = require('./hjelp');

const back = (p) => p.evaluate(() => { setTimeout(() => history.back(), 5); }).then(() => p.waitForTimeout(120));
// Teller trykk på tilbake til man er ute av appen.
async function pressesToLeave(p) {
  for (let i = 1; i <= 9; i++) {
    await back(p);
    if (p.url().endsWith('/utenfor')) return i;
  }
  return Infinity;
}

test.beforeEach(async ({ p, site }) => {
  await p.goto(`${site.url}utenfor`);
  await p.goto(site.url);
});

test('to trykk ut fra telleren, også etter mange skjermbytter', async ({ p }) => {
  for (let i = 0; i < 6; i++) {
    for (const v of ['teller', 'felle', 'prosjekter', 'felle', 'teller']) await nav(p, v);
  }
  await p.waitForTimeout(100);
  expect(await pressesToLeave(p)).toBe(2);
});

test('ett trykk ut fra Prosjekter', async ({ p }) => {
  await nav(p, 'teller');
  await nav(p, 'prosjekter');
  await p.waitForTimeout(100);
  expect(await pressesToLeave(p)).toBe(1);
});

test('raske bytter uten pause gir ikke flere trykk', async ({ p }) => {
  await p.evaluate(() => { for (let i = 0; i < 30; i++) for (const v of ['teller', 'prosjekter', 'felle', 'prosjekter', 'teller']) document.querySelector(`#nav-${v}`).click(); });
  await p.waitForTimeout(400);
  await expect(p.locator('.tap')).toBeVisible();
  expect(await pressesToLeave(p)).toBe(2);
});

test('tilbake lukker først det som er åpent, uten å lagre', async ({ p }) => {
  await nav(p, 'teller');
  await p.click('[data-do=edit]');
  await p.fill('#p-name', 'Skal ikke lagres');
  await p.waitForTimeout(100);
  await back(p);
  await expect(dlg(p)).toBeHidden();
  await expect(p.locator('.tap')).toBeVisible();
  await expect(p.locator('h1')).not.toContainText('Skal ikke');
  await back(p);
  await expect(p.locator('.cards')).toBeVisible();
});

test('tilbake virker likt etter lagring i et skjema og etter ny start', async ({ p }) => {
  await p.click('[data-do=newproject]');
  await p.fill('#p-name', 'Ny');
  await save(p);
  await tap(p, 1);
  await p.waitForTimeout(100);
  await p.reload();
  await expect(p.locator('.tap')).toBeVisible();
  expect(await pressesToLeave(p)).toBe(2);
});
