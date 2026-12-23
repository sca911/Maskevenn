'use strict';
const { test, expect, nav, tap } = require('./hjelp');

const res = (p) => p.locator('#res');
test.beforeEach(async ({ p, site }) => { await p.goto(site.url); await nav(p, 'felle'); });

test('jevn felling: viser svaret, og sier fra når det ikke går', async ({ p }) => {
  await p.fill('#g-jevn-sts', '96');
  await p.fill('#g-jevn-dec', '12');
  await expect(res(p)).toContainText('84 masker');
  await p.click('[data-do=nudge][data-for=g-jevn-dec][data-by="1"]');
  await expect(res(p)).toContainText('83 masker');
  await p.fill('#g-jevn-dec', '60');
  await expect(p.locator('.err')).toBeVisible();
});

test('forming: foreslår tall som går opp, og regner om centimeter', async ({ p }) => {
  await p.click('#t-form');
  await p.click('text=Raglan, 8');
  await p.fill('#g-form-start', '200');
  await p.fill('#g-form-end', '95');
  await p.click('[data-do=suggest]');
  await expect(p.locator('.err')).toHaveCount(0);
  await p.click('summary:has-text("centimeter")');
  await p.fill('#g-form-cm', '20,5');
  await p.fill('#g-form-gauge', '30');
  await expect(p.locator('#g-form-len')).toHaveValue('62');
});

test('øking kan følges på telleren', async ({ p }) => {
  await p.click('#d-oke');
  await expect(p.locator('h1')).toHaveText('Øke masker');
  await p.click('#t-okeform');
  await p.click('text=Raglan, 8');
  await p.fill('#g-okeform-start', '88');
  await p.fill('#g-okeform-end', '168');
  await p.click('[data-do=follow]');
  await expect(p.locator('.now')).toContainText(/øk/i);
  await tap(p, 1);
  await expect(p.locator('.now')).toBeVisible();
});

test('strikkefasthet: riktig retning på pinnen, og tallene huskes', async ({ p }) => {
  await nav(p, 'prosjekter');
  await p.click('[data-v=fasthet]');
  await p.fill('#t-onskM', '22');
  await p.fill('#t-minM', '24');
  await expect(res(p)).toContainText('større pinne');
  await p.fill('#t-minM', '20');
  await expect(res(p)).toContainText('mindre pinne');
  await p.reload();
  await expect(p.locator('#t-minM')).toHaveValue('20');
});
