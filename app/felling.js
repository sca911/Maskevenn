// Regnestykkene bak felleguiden. Rene funksjoner uten tilgang til siden, så de kan testes alene.
'use strict';
const Felling = (() => {
  // Deler total på n bolker som er så like som mulig, med de store bolkene spredt utover.
  function spread(total, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(Math.floor(((i + 1) * total) / n) - Math.floor((i * total) / n));
    return out;
  }

  const dec = (plain) => (plain > 0 ? `strikk ${plain}, 2 r sm` : '2 r sm');
  const inc = (plain) => `strikk ${plain}, øk 1`;
  const times = (text, n) => (n > 1 ? `[${text}] × ${n}` : text);

  // Slår sammen like bolker etter hverandre: [4,4,5] blir [[4,2],[5,1]].
  function runs(list) {
    const out = [];
    for (const v of list) {
      const last = out[out.length - 1];
      if (last && last[0] === v) last[1]++;
      else out.push([v, 1]);
    }
    return out;
  }

  // Skriver rekken av bolker som linjer man kan strikke etter.
  function lines(gaps, say = dec) {
    const n = gaps.length;
    for (let p = 1; p <= 3 && p < n; p++) {
      if (n % p === 0 && gaps.every((g, i) => g === gaps[i % p])) {
        return [times(gaps.slice(0, p).map(say).join(', '), n / p)];
      }
    }
    return runs(gaps).map(([g, k]) => times(say(g), k));
  }

  // Fell count masker jevnt på én omgang (flat = false) eller én pinne (flat = true).
  function even(sts, count, flat = false) {
    if (!Number.isInteger(sts) || !Number.isInteger(count) || sts < 2 || count < 1) {
      return { error: 'Fyll inn hele tall for masker og fellinger.' };
    }
    if (count > Math.floor(sts / 2)) {
      return { error: `Med 2 sammen kan du felle høyst ${Math.floor(sts / 2)} av ${sts} masker på én gang. Fordel resten på flere.` };
    }
    const plain = sts - 2 * count;
    let gaps = spread(plain, count);
    let tail = 0;
    if (flat) {
      // Del én bolk i to, så det blir omtrent en halv bolk i hver kant.
      const first = Math.ceil(gaps[0] / 2);
      tail = gaps[0] - first;
      gaps = [first, ...gaps.slice(1)];
    }
    const text = flat && gaps.length > 1 ? [dec(gaps[0]), ...lines(gaps.slice(1))] : lines(gaps);
    if (tail) text.push(`strikk ${tail}`);
    const marks = [];
    let at = 0;
    for (const g of gaps) {
      at += g + 2;
      marks.push(at - 1); // midt mellom de to maskene som strikkes sammen
    }
    return { sts, count, after: sts - count, gaps, tail, lines: text, marks };
  }

  // Øk count masker jevnt. Flatt havner aldri en økning helt i kanten.
  function increase(sts, count, flat = false) {
    if (!Number.isInteger(sts) || !Number.isInteger(count) || sts < 1 || count < 1) {
      return { error: 'Fyll inn hele tall for masker og økninger.' };
    }
    const max = flat ? sts - 1 : sts;
    if (count > max) return { error: `Med én økning mellom maskene kan du øke høyst ${max} på én gang. Fordel resten på flere.` };
    let gaps = spread(sts, count);
    let tail = 0;
    if (flat) {
      const big = gaps.indexOf(Math.max(...gaps));
      gaps = [...gaps.slice(big), ...gaps.slice(0, big)];
      const first = Math.ceil(gaps[0] / 2);
      tail = gaps[0] - first;
      gaps[0] = first;
    }
    const text = flat && gaps.length > 1 ? [inc(gaps[0]), ...lines(gaps.slice(1), inc)] : lines(gaps, inc);
    if (tail) text.push(`strikk ${tail}`);
    const marks = [];
    let at = 0;
    for (const g of gaps) marks.push((at += g));
    return { sts, count, after: sts + count, gaps, tail, lines: text, marks };
  }

  const plainRound = (sts, what = 'felling') => ({ dec: 0, sts, text: `Strikk uten ${what}` });

  // Luetopp: n fellinger per felleomgang til det er n masker igjen.
  // rhythm: 'annen' | 'miks' (annenhver til halvparten er igjen, så hver) | 'hver'
  function crown(sts, n, rhythm = 'miks') {
    if (!Number.isInteger(sts) || !Number.isInteger(n) || n < 3 || n > 16) {
      return { error: 'Fyll inn masker og et antall felt mellom 3 og 16.' };
    }
    if (sts < 2 * n) return { error: `Du trenger minst ${2 * n} masker for ${n} felt.` };
    const rounds = [];
    let now = sts;
    const rest = sts % n;
    const plainAfter = () => {
      if (now > n && (rhythm === 'annen' || (rhythm === 'miks' && now > sts / 2))) rounds.push(plainRound(now));
    };
    if (rest) {
      const e = even(sts, rest);
      now -= rest;
      rounds.push({ dec: rest, sts: now, text: `Jevn ut: ${e.lines.join(', ')}` });
      plainAfter();
    }
    while (now > n) {
      const k = now / n;
      now -= n;
      rounds.push({ dec: n, sts: now, text: times(dec(k - 2), n) });
      plainAfter();
    }
    return { start: sts, end: now, rest, per: n, rounds, decRounds: rounds.filter((r) => r.dec).length };
  }

  const shapeText = {
    erme: 'Etter merket: 1 r, overtrekk. Strikk til 3 m før merket: 2 r sm, 1 r',
    ermeFlat: '1 r, overtrekk. Strikk til 3 m gjenstår: 2 r sm, 1 r',
    raglan: 'Ved hvert av de 4 merkene: strikk til 3 m før, 2 r sm, 1 r, flytt merket, 1 r, overtrekk',
    ermeOpp: 'Etter merket: 1 r, øk 1 V. Strikk til 1 m før merket: øk 1 H, 1 r',
    ermeFlatOpp: '1 r, øk 1 V. Strikk til 1 m gjenstår: øk 1 H, 1 r',
    raglanOpp: 'Ved hvert av de 4 merkene: strikk til 1 m før, øk 1 H, 1 r, flytt merket, 1 r, øk 1 V',
  };

  // Fell (eller øk, når up er sann) fra start til end masker over length omganger, jevnt fordelt i høyden.
  // Ved flat strikking havner alt på rettsiden (oddetallspinner i planen).
  function shape(start, end, length, kind = 'erme', flat = false, up = false) {
    const per = kind === 'raglan' ? 8 : 2;
    const least = kind === 'raglan' ? 8 : up ? 2 : 4;
    if (![start, end, length].every(Number.isInteger) || length < 1 || end < 1 || start < 1) {
      return { error: 'Fyll inn hele tall i alle feltene.' };
    }
    if (up ? end <= start : end >= start) return { error: `Masker til slutt må være ${up ? 'flere' : 'færre'} enn masker nå.` };
    if (Math.min(start, end) < least) return { error: `Regn med minst ${least} masker.` };
    const diff = Math.abs(start - end);
    if (diff % per) {
      const sign = up ? 1 : -1;
      const near = start + sign * (diff - (diff % per));
      return {
        error: up ? `Hver økning legger til ${per} masker, og ${diff} går ikke opp.` : `Hver felling tar bort ${per} masker, og ${diff} går ikke opp.`,
        suggest: [near, near + sign * per].filter((v) => v >= least && v !== start).sort((a, b) => a - b),
      };
    }
    const turns = diff / per;
    const slots = flat ? Math.floor((length + 1) / 2) : length;
    if (turns > slots) {
      return { error: `Du må ${up ? 'øke' : 'felle'} ${turns} ganger, og det krever minst ${flat ? 2 * turns - 1 : turns} ${flat ? 'pinner' : 'omganger'}.` };
    }
    const at = new Set();
    for (let k = 1; k <= turns; k++) {
      const slot = Math.round((k * slots) / turns);
      at.add(flat ? 2 * slot - 1 : slot);
    }
    const text = shapeText[(kind === 'erme' && flat ? 'ermeFlat' : kind) + (up ? 'Opp' : '')];
    const rounds = [];
    let now = start;
    for (let n = 1; n <= length; n++) {
      if (at.has(n)) {
        now += up ? per : -per;
        rounds.push(up ? { dec: 0, inc: per, sts: now, text } : { dec: per, sts: now, text });
      } else rounds.push(plainRound(now, up ? 'økning' : 'felling'));
    }
    const pos = [...at];
    const gaps = pos.map((p, i) => p - (i ? pos[i - 1] : 0)).slice(pos.length > 1 ? 1 : 0);
    return { start, end, per, rounds, turns, min: Math.min(...gaps), max: Math.max(...gaps) };
  }

  /* ---------- Strikkefasthet ---------- */

  const NEEDLES = [2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 9, 10, 12, 15];

  // want og got er masker på 10 cm i oppskriften og i prøvelappen, mm er pinnen som ble brukt.
  // Hvor mange størrelser man bør endre finnes det ingen fasit på. Her regnes 2 masker som en halv millimeter.
  function gauge(want, got, mm) {
    if (!(want > 0) || !(got > 0)) return { error: 'Fyll inn masker for både oppskriften og prøvelappen.' };
    const diff = got - want;
    const off = Math.abs(diff) / want;
    const out = { diff, size: want / got, dir: off < 0.02 ? 'lik' : diff > 0 ? 'større' : 'mindre', far: off > 0.2, needle: null };
    if (out.dir === 'lik' || !(mm > 0)) return out;
    const goal = mm + Math.sign(diff) * Math.min(1.5, Math.max(0.25, Math.round(Math.abs(diff)) * 0.25));
    const side = NEEDLES.filter((v) => (diff > 0 ? v > mm : v < mm));
    out.needle = side.sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal))[0] ?? null;
    return out;
  }

  return { spread, runs, lines, even, increase, crown, shape, gauge, NEEDLES };
})();
if (typeof module !== 'undefined') module.exports = Felling;
