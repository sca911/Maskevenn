'use strict';
const test = require('node:test');
const assert = require('node:assert');
const F = require('../app/felling.js');

// Leser instruksen slik en strikker gjør, og teller masker brukt og fellinger gjort.
function knit(text) {
  let used = 0, dec = 0;
  const piece = (s, n) => {
    for (const m of s.matchAll(/strikk (\d+)|2 r sm/g)) {
      if (m[1]) used += n * Number(m[1]);
      else { used += 2 * n; dec += n; }
    }
  };
  const rest = text.replace(/\[([^\]]+)\] × (\d+)/g, (_, s, n) => (piece(s, Number(n)), ''));
  piece(rest, 1);
  return { used, dec };
}

test('jevn felling bruker alle maskene og feller riktig antall', () => {
  for (let s = 2; s <= 220; s++) for (let d = 1; d <= s / 2; d++) for (const flat of [false, true]) {
    const e = F.even(s, d, flat);
    assert.deepEqual(knit(e.lines.join(', ')), { used: s, dec: d }, `${s}-${d} ${flat}`);
    assert.equal(e.after, s - d);
    if (!flat) assert.ok(Math.max(...e.gaps) - Math.min(...e.gaps) <= 1);
    assert.equal(e.marks.length, d);
  }
});

test('kjent eksempel: 140 til 119', () => {
  const e = F.even(140, 21);
  assert.deepEqual(e.lines, ['[strikk 4, 2 r sm, strikk 5, 2 r sm, strikk 5, 2 r sm] × 7']);
});

test('sier fra når det felles for mye', () => {
  assert.ok(F.even(10, 6).error);
  assert.ok(F.even(NaN, 6).error);
});

test('luetopp går opp for alle størrelser og rytmer', () => {
  for (let s = 24; s <= 200; s++) for (const n of [5, 6, 7, 8, 9, 10]) for (const r of ['annen', 'miks', 'hver']) {
    const c = F.crown(s, n, r);
    let now = s;
    for (const x of c.rounds) {
      if (x.dec) assert.deepEqual(knit(x.text), { used: now, dec: x.dec });
      now -= x.dec;
      assert.equal(x.sts, now);
    }
    assert.equal(now, n);
    assert.ok(c.rounds.at(-1).dec);
  }
});

test('forming treffer sluttmasker, lengde og jevn avstand', () => {
  for (let k = 1; k <= 30; k++) for (let len = k; len <= 120; len++) {
    const p = F.shape(20 + 2 * k, 20, len);
    assert.equal(p.rounds.length, len);
    assert.equal(p.rounds.at(-1).sts, 20);
    assert.equal(p.rounds.filter((r) => r.dec).length, k);
    assert.ok(p.max - p.min <= 1);
  }
});

test('flat forming feller bare på rettsiden', () => {
  for (let k = 1; k <= 20; k++) for (let len = 2 * k - 1; len <= 90; len++) {
    const p = F.shape(20 + 2 * k, 20, len, 'erme', true);
    assert.equal(p.rounds.length, len);
    assert.equal(p.rounds.at(-1).sts, 20);
    p.rounds.forEach((r, i) => r.dec && assert.equal(i % 2, 0));
  }
});

test('forming foreslår nærmeste tall når det ikke går opp', () => {
  const p = F.shape(200, 95, 60, 'raglan');
  assert.deepEqual(p.suggest, [88, 96]);
  for (const t of p.suggest) assert.ok(!F.shape(200, t, 60, 'raglan').error);
});
