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

test('jevn økning bruker alle maskene og øker riktig antall', () => {
  for (let s = 1; s <= 150; s++) for (let n = 1; n <= s; n++) for (const flat of [false, true]) {
    const e = F.increase(s, n, flat);
    if (flat && n === s) { assert.ok(e.error); continue; }
    let used = 0, made = 0;
    const piece = (t, k) => { for (const m of t.matchAll(/strikk (\d+)|øk 1/g)) m[1] ? (used += k * m[1]) : (made += k); };
    piece(e.lines.join(', ').replace(/\[([^\]]+)\] × (\d+)/g, (_, t, k) => (piece(t, Number(k)), '')), 1);
    assert.deepEqual([used, made, e.after], [s, n, s + n], `${s}+${n} ${flat}`);
    if (flat) assert.ok(e.tail >= 1);
    else assert.ok(Math.max(...e.gaps) - Math.min(...e.gaps) <= 1);
  }
});

test('økning i høyden treffer sluttmasker og lengde', () => {
  for (const [kind, per] of [['erme', 2], ['raglan', 8]]) for (let k = 1; k <= 20; k++) for (let len = 2 * k; len <= 80; len += 3) for (const flat of [false, true]) {
    const p = F.shape(40, 40 + per * k, len, kind, flat, true);
    assert.equal(p.rounds.length, len);
    assert.equal(p.rounds.at(-1).sts, 40 + per * k);
    assert.equal(p.rounds.filter((r) => r.inc).length, k);
  }
  const s = F.shape(88, 170, 40, 'raglan', false, true);
  assert.deepEqual(s.suggest, [168, 176]);
});

test('strikkefasthet: riktig retning på pinnen', () => {
  for (let want = 10; want <= 34; want++) for (let got = 8; got <= 40; got++) for (const mm of [2.5, 3, 4, 5.5, 8]) {
    const g = F.gauge(want, got, mm);
    if (got === want) assert.equal(g.dir, 'lik');
    if (g.dir === 'større') assert.ok(got > want && g.needle > mm && g.size < 1);
    if (g.dir === 'mindre') assert.ok(got < want && g.needle < mm && g.size > 1);
  }
  assert.equal(F.gauge(22, 24, 4).needle, 4.5);
  assert.equal(F.gauge(22, 20, 4).needle, 3.5);
  assert.ok(F.gauge(NaN, 20, 4).error);
});

test('forming foreslår nærmeste tall når det ikke går opp', () => {
  const p = F.shape(200, 95, 60, 'raglan');
  assert.deepEqual(p.suggest, [88, 96]);
  for (const t of p.suggest) assert.ok(!F.shape(200, t, 60, 'raglan').error);
});
