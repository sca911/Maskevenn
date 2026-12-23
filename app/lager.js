// Formen på det brukeren har lagret, og innlesing av data fra alle tidligere versjoner.
// Rene funksjoner uten tilgang til siden, så de kan testes alene.
'use strict';
const Lager = (() => {
  const VERSION = 4;
  const YARNS = { tyttebaer: 'Tyttebær', fjord: 'Fjord', gran: 'Gran', lupin: 'Lupin', rust: 'Rust', skifer: 'Skifer' };
  // Verktøyene som passer til det man strikker. Alle har felletypene i tillegg.
  const TYPES = {
    genser: ['Genser', ['jevn', 'form', 'okejevn', 'okeform']], lue: ['Lue', ['jevn', 'lue', 'okejevn']],
    votter: ['Votter og sokker', ['jevn', 'lue', 'okejevn', 'okeform']],
    skjerf: ['Skjerf og sjal', ['jevn', 'okejevn']], annet: ['Annet', ['jevn', 'lue', 'form', 'okejevn', 'okeform']],
  };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const int = (v, min, max, or) => {
    const n = Math.round(Number(String(v ?? '').trim().replace(',', '.') || NaN));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : or;
  };
  const str = (v, max) => String(v ?? '').slice(0, max);

  const newProject = (name = 'Mitt strikketøy', yarn = 'tyttebaer') =>
    ({ id: uid(), name, yarn, type: 'annet', flat: false, count: 0, goal: 0, note: '', done: false, used: Date.now(), items: [], plan: null, patterns: [], photo: '', garn: '', pinner: '', fastM: '', fastO: '', her: '', guide: guideStart() });
  const guideStart = () => ({
    tab: 'jevn',
    jevn: { sts: '100', dec: '12', mode: 'antall', flat: false },
    lue: { sts: '96', n: '8', rhythm: 'miks' },
    form: { kind: 'erme', start: '60', end: '44', len: '80', flat: false, cm: '', gauge: '' },
    okejevn: { sts: '88', inc: '12', mode: 'antall', flat: false },
    okeform: { kind: 'erme', start: '44', end: '64', len: '80', flat: false, cm: '', gauge: '' },
  });
  const TABS = ['jevn', 'lue', 'form', 'typer', 'okejevn', 'okeform', 'oketyper'];

  const plainObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  // Beholder ukjente felter, og bytter bare ut verdier av feil slag.
  function fill(raw, start) {
    const out = { ...plainObject(raw) };
    for (const f in start) out[f] = typeof out[f] === typeof start[f] ? (typeof out[f] === 'string' ? out[f].slice(0, 12) : out[f]) : start[f];
    return out;
  }
  function cleanGuide(raw) {
    const { tab, ...start } = guideStart();
    const out = { ...plainObject(raw) };
    for (const k in start) out[k] = fill(out[k], start[k]);
    out.tab = TABS.includes(out.tab) ? out.tab : tab;
    return out;
  }
  // Bare vanlige nettadresser slipper gjennom, aldri javascript: og lignende.
  function cleanUrl(v) {
    const t = String(v ?? '').trim();
    if (!t) return '';
    try {
      const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(t) ? t : `https://${t}`);
      return ['https:', 'http:'].includes(u.protocol) && u.hostname.includes('.') ? u.href : '';
    } catch { return ''; }
  }

  // Deler en liste i det denne versjonen kjenner og resten. Resten tas vare på i «extra» i stedet for å
  // kastes, så ingenting går tapt om en eldre utgave av appen åpner data fra en nyere.
  function sift(list, saved, known) {
    const all = [...(Array.isArray(list) ? list : []), ...(Array.isArray(saved) ? saved : [])].filter((x) => x && typeof x === 'object');
    return [all.filter(known), all.filter((x) => !known(x))];
  }
  const knownPattern = (x) => (x.kind === 'fil' && !!x.id) || (x.kind === 'lenke' && !!cleanUrl(x.url));
  const knownItem = (i) => ['rapport', 'minne', 'teller'].includes(i.type);

  function cleanProject(p, oldGuide) {
    const [patterns, oddPatterns] = sift(p.patterns, p.extra?.patterns, knownPattern);
    const [items, oddItems] = sift(p.items, p.extra?.items, knownItem);
    return {
      ...p, // felter denne versjonen ikke kjenner, blir med videre urørt
      id: str(p.id, 40) || uid(),
      name: str(p.name, 60) || 'Uten navn',
      yarn: Object.hasOwn(YARNS, p.yarn) ? p.yarn : 'tyttebaer',
      type: Object.hasOwn(TYPES, p.type) ? p.type : 'annet',
      done: !!p.done,
      used: int(p.used, 0, 9e15, 0),
      photo: str(p.photo, 40),
      garn: str(p.garn, 120),
      pinner: str(p.pinner, 60),
      fastM: str(p.fastM, 8), // masker på 10 cm
      fastO: str(p.fastO, 8), // omganger på 10 cm
      her: str(p.her, 300), // felt som er tatt bort, teksten vises sammen med notatene
      guide: cleanGuide(p.guide ?? oldGuide), // versjon 1 hadde én felles guide
      patterns: patterns.map((x) => ({ ...x, id: str(x.id, 40) || uid(), name: str(x.name, 120) || 'Oppskrift', url: x.kind === 'lenke' ? cleanUrl(x.url) : '' })),
      flat: !!p.flat,
      count: int(p.count, 0, 99999, 0),
      goal: int(p.goal, 0, 99999, 0),
      note: str(p.note, 6000),
      items: items.map((i) => ({
        ...i, id: str(i.id, 40) || uid(), name: str(i.name, 80), text: str(i.text, 600), every: int(i.every, 1, 9999, 1),
        from: int(i.from, 1, 99999, 1), times: int(i.times, 0, 9999, 0), count: int(i.count, 0, 99999, 0),
      })),
      plan: Array.isArray(p.plan?.rounds) && p.plan.rounds.length ? {
        ...p.plan, title: str(p.plan.title, 80), at: int(p.plan.at, 0, 99999, 0), start: int(p.plan.start, 1, 9999, 1),
        rounds: p.plan.rounds.slice(0, 2000).map((x) => ({ ...x, dec: int(x?.dec, 0, 9999, 0), inc: int(x?.inc, 0, 9999, 0), sts: int(x?.sts, 0, 9999, 0), text: str(x?.text, 600) })),
      } : null,
      extra: { patterns: oddPatterns, items: oddItems },
    };
  }

  // Papirkurven: prosjekter og oppskrifter med tidspunktet de ble slettet.
  const cleanTrash = (list) => (Array.isArray(list) ? list : []).filter((t) => t && typeof t === 'object').map((t) => ({
    ...t, id: str(t.id, 40) || uid(), at: int(t.at, 0, 9e15, 0), ...(t.kind === 'prosjekt' && t.project ? { project: cleanProject(t.project) } : {}),
  }));
  const gaugeStart = { onskM: '22', onskO: '', minM: '24', over: '10', minO: '', mm: '4', antall: '' };

  // Alt som leses inn, også sikkerhetskopier, går gjennom her så ødelagte data ikke stopper appen.
  // Regel: legg til felter, men slett eller omdøp aldri et som har vært i bruk. Testene i test/lager.test.js
  // leser data fra alle tidligere versjoner og stopper utleggingen hvis noe mangler.
  function clean(raw) {
    const { guide, files, ...rest } = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const projects = (Array.isArray(rest.projects) ? rest.projects : []).filter((p) => p && typeof p === 'object').map((p) => cleanProject(p, guide));
    if (!projects.length) projects.push(newProject());
    return {
      ...rest,
      v: Math.max(VERSION, int(rest.v, 1, 9999, 1)),
      projects,
      trash: cleanTrash(rest.trash),
      fasthet: fill(rest.fasthet, gaugeStart),
      since: int(rest.since, 1, 9e15, Date.now()), // tatt i bruk
      backupAt: int(rest.backupAt, 0, 9e15, 0),
      snooze: int(rest.snooze, 0, 9e15, 0),
      awake: !!rest.awake,
      active: projects.some((p) => p.id === rest.active) ? rest.active : projects[0].id,
      view: ['felle', 'teller', 'arkiv', 'fasthet'].includes(rest.view) ? rest.view : 'prosjekter',
    };
  }

  return { VERSION, YARNS, TYPES, uid, int, str, newProject, cleanUrl, clean };
})();
if (typeof module !== 'undefined') module.exports = Lager;
