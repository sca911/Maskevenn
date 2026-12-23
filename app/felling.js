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
  function lines(gaps) {
    const n = gaps.length;
    for (let p = 1; p <= 3 && p < n; p++) {
      if (n % p === 0 && gaps.every((g, i) => g === gaps[i % p])) {
        return [times(gaps.slice(0, p).map(dec).join(', '), n / p)];
      }
    }
    return runs(gaps).map(([g, k]) => times(dec(g), k));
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

  const plainRound = (sts) => ({ dec: 0, sts, text: 'Strikk uten felling' });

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
  };

  // Fell fra start til end masker over length omganger, jevnt fordelt i høyden.
  // Ved flat strikking havner alle fellinger på rettsiden (oddetallspinner i planen).
  function shape(start, end, length, kind = 'erme', flat = false) {
    const per = kind === 'raglan' ? 8 : 2;
    if (![start, end, length].every(Number.isInteger) || length < 1 || end < 1) {
      return { error: 'Fyll inn hele tall i alle feltene.' };
    }
    if (end >= start) return { error: 'Masker til slutt må være færre enn masker nå.' };
    if (end < (kind === 'raglan' ? 8 : 4)) {
      return { error: `Regn ned til minst ${kind === 'raglan' ? 8 : 4} masker.` };
    }
    const diff = start - end;
    if (diff % per) {
      const down = end + (diff % per);
      const up = down - per;
      return {
        error: `Hver felling tar bort ${per} masker, og ${diff} går ikke opp.`,
        suggest: [up, down].filter((v) => v >= (kind === 'raglan' ? 8 : 4) && v < start),
      };
    }
    const times_ = diff / per;
    const slots = flat ? Math.floor((length + 1) / 2) : length;
    if (times_ > slots) {
      const need = flat ? 2 * times_ - 1 : times_;
      return { error: `Du må felle ${times_} ganger, og det krever minst ${need} ${flat ? 'pinner' : 'omganger'}.` };
    }
    const at = new Set();
    for (let k = 1; k <= times_; k++) {
      const slot = Math.round((k * slots) / times_);
      at.add(flat ? 2 * slot - 1 : slot);
    }
    const text = shapeText[kind === 'erme' && flat ? 'ermeFlat' : kind];
    const rounds = [];
    let now = start;
    for (let r = 1; r <= length; r++) {
      if (at.has(r)) {
        now -= per;
        rounds.push({ dec: per, sts: now, text });
      } else rounds.push(plainRound(now));
    }
    const pos = [...at];
    const gaps = pos.map((p, i) => p - (i ? pos[i - 1] : 0)).slice(pos.length > 1 ? 1 : 0);
    return { start, end, per, rounds, decRounds: times_, min: Math.min(...gaps), max: Math.max(...gaps) };
  }

  return { spread, runs, lines, even, crown, shape };
})();
if (typeof module !== 'undefined') module.exports = Felling;
