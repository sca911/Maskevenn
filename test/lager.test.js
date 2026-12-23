'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../app/lager.js');

const dir = path.join(__dirname, 'data');
const samples = fs.readdirSync(dir).map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]);

// Alt som finnes i want, må finnes likt i got. got kan ha mer.
function contains(got, want, at) {
  if (want && typeof want === 'object') {
    assert.ok(got && typeof got === 'object', `${at} mangler`);
    if (Array.isArray(want)) assert.equal(got.length, want.length, `${at} har feil antall`);
    for (const k of Object.keys(want)) contains(got[k], want[k], `${at}.${k}`);
  } else assert.strictEqual(got, want, at);
}

test('det finnes et eksempel for hver versjon', () => {
  for (let v = 1; v <= L.VERSION; v++) assert.ok(samples.some(([, d]) => d.v === v), `mangler test/data/v${v}.json`);
});

for (const [name, data] of samples) {
  test(`${name}: ingenting går tapt`, () => {
    const got = L.clean(structuredClone(data));
    const { v, guide, ...want } = data;
    contains(got, want, name);
    if (guide) for (const p of got.projects) contains(p.guide, guide, 'guide');
    assert.equal(got.v, L.VERSION);
    assert.deepEqual(L.clean(structuredClone(got)), got, 'ny innlesing endrer ingenting');
  });
}

test('data fra en nyere versjon overlever en tur innom denne', () => {
  const data = structuredClone(samples.find(([, d]) => d.v === L.VERSION)[1]);
  Object.assign(data, { v: 99, garnlager: [{ navn: 'Ull' }] });
  const p = data.projects[0];
  Object.assign(p, { pinner: '4 mm' });
  p.patterns.push({ id: 'x', kind: 'video', sted: 'abc' });
  p.items.push({ id: 'y', type: 'maaling', verdi: 3 });
  const got = JSON.parse(JSON.stringify(L.clean(structuredClone(data))));
  assert.equal(got.v, 99);
  assert.deepEqual(got.garnlager, data.garnlager);
  assert.equal(got.projects[0].pinner, '4 mm');
  assert.deepEqual(got.projects[0].extra.patterns, [{ id: 'x', kind: 'video', sted: 'abc' }]);
  assert.deepEqual(L.clean(got).projects[0].extra.items, [{ id: 'y', type: 'maaling', verdi: 3 }]);
});

test('ødelagte data stopper ikke appen', () => {
  for (const raw of [null, 5, 'x', [], {}, { projects: 'x' }, { projects: [null, 3, { count: 'x', plan: { rounds: [null] }, items: [null, 5], patterns: {}, extra: 7, guide: 4 }] }]) {
    const s = L.clean(raw);
    assert.ok(s.projects.length >= 1);
    assert.ok(s.projects.some((p) => p.id === s.active));
  }
});

test('farlige lenker vises aldri', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc', 'tull']) assert.equal(L.cleanUrl(url), '');
  assert.equal(L.cleanUrl('www.garnstudio.com/a'), 'https://www.garnstudio.com/a');
});
