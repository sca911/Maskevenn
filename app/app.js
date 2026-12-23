'use strict';
{
  const KEY = 'maskevenn';
  const APP = 'maskevenn-dev'; // utrullingen setter inn versjonen
  const { YARNS, TYPES, uid, int, str, newProject, cleanUrl, clean } = Lager;
  const toolsOf = (p) => [...TYPES[p.type][1], 'typer', 'oketyper'];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  // Som esc, men holder «2 r sm» og «strikk 7» samlet på én linje.
  const knitText = (s) => esc(s).replace(/2 r sm/g, '2&nbsp;r&nbsp;sm').replace(/øk 1( [HV]\b)?/g, (m) => m.replace(/ /g, '&nbsp;')).replace(/strikk (\d)/g, 'strikk&nbsp;$1');
  const num = (v) => (/^\s*\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(',', '.')) : NaN);

  /* ---------- Tilstand ---------- */

  let saveOk = true;
  let stored = null; // teksten slik den lå lagret da appen startet
  let problem = ''; // 'tomt' eller 'skadet' når det ikke lå lesbare data her
  function load() {
    try {
      stored = localStorage.getItem(KEY);
    } catch { stored = null; }
    problem = stored === null ? 'tomt' : '';
    if (stored !== null) {
      try {
        const raw = JSON.parse(stored);
        if (!Array.isArray(raw?.projects)) throw new Error('mangler prosjekter');
        return clean(raw);
      } catch {
        problem = 'skadet';
        // Ta vare på det uleselige før noe nytt lagres over det.
        try { localStorage.setItem(`${KEY}-skadet-${Date.now()}`, stored); } catch { /* fullt lager */ }
      }
    }
    return clean(null);
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
      saveOk = true;
    } catch {
      if (saveOk) toast('Får ikke lagret på denne enheten. Tallene forsvinner når du lukker siden.');
      saveOk = false;
    }
  }
  let S = load();
  const cur = () => S.projects.find((p) => p.id === S.active);
  const words = (p) => (p.flat ? { one: 'pinne', many: 'pinner', the: 'pinnen' } : { one: 'omgang', many: 'omganger', the: 'omgangen' });
  const amount = (n, w) => `${n} ${n === 1 ? w.one : w.many}`;

  let undoState = null;
  let toastTimer;
  function toast(text, undo, button = '') {
    undoState = undo || null;
    $('#toast').innerHTML = `<span>${esc(text)}</span>${undo ? '<button data-do="undo">Angre</button>' : button}`;
    $('#toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('#toast').classList.remove('on'); undoState = null; }, undo ? 9000 : button ? 30000 : 5000);
  }
  // En ny endring gjør den forrige angremuligheten ugyldig, ellers ville Angre tatt med seg mer enn den lover.
  function dropUndo() {
    if (!undoState) return;
    undoState = null;
    $('#toast').classList.remove('on');
  }
  // Gjør en endring som kan angres fra meldingen nederst.
  function change(text, fn) {
    const before = JSON.stringify(S);
    fn();
    save();
    render();
    toast(text, before);
  }

  /* ---------- Filer: ligger i IndexedDB på enheten ---------- */

  // Én database per navn, alle med ett lager som heter «filer».
  function database(name) {
    let open = null;
    return async (mode, fn) => {
      open ??= new Promise((ok, no) => {
        const q = indexedDB.open(name, 1);
        q.onupgradeneeded = () => q.result.createObjectStore('filer', { keyPath: 'id' });
        q.onsuccess = () => ok(q.result);
        q.onerror = () => no(q.error);
      }).catch((e) => { open = null; throw e; });
      const t = (await open).transaction('filer', mode);
      const q = fn(t.objectStore('filer'));
      return new Promise((ok, no) => {
        t.oncomplete = () => ok(q.result);
        t.onabort = t.onerror = () => no(t.error || q.error);
      });
    };
  }
  const files = database('maskevenn'); // oppskriftsfiler og miniatyrbilder
  const safe = database('maskevenn-trygt'); // prosjektbilder, automatiske kopier og papirkurv
  const putFile = (f) => files('readwrite', (st) => st.put(f));
  const getFile = (id) => files('readonly', (st) => st.get(id));
  const putSafe = (f) => safe('readwrite', (st) => st.put(f));
  const getSafe = (id) => safe('readonly', (st) => st.get(id));

  /* Automatiske kopier av prosjektlisten: én når appen har fått ny versjon, og ellers én per dag. */
  const KEEP = 20;
  const copies = async () => (await safe('readonly', (st) => st.getAll(IDBKeyRange.bound('kopi:', 'kopi;')))).sort((a, b) => b.at - a.at);
  async function takeCopy(text, force) {
    const old = await copies();
    const last = old[0];
    if (last && (last.text === text || (!force && last.app === APP && new Date(last.at).toDateString() === new Date().toDateString()))) return;
    const at = Date.now();
    await putSafe({ id: `kopi:${at}`, at, app: APP, text });
    for (const c of old.slice(KEEP - 1)) await safe('readwrite', (st) => st.delete(c.id));
  }
  async function protect() {
    if (!problem) return takeCopy(stored);
    const last = (await copies())[0];
    if (!last || S.projects.length > 1 || S.projects[0].count || S.projects[0].patterns.length) return;
    S = clean(JSON.parse(last.text));
    save();
    render();
    toast(`Prosjektene er hentet tilbake fra kopien ${when(last.at)}.`);
  }
  const when = (t) => new Date(t).toLocaleString('nb-NO', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  // Papirkurv: en fil slettes først når den har vært ute av bruk i 30 dager og ingen automatisk kopi nevner den.
  const TRASH_DAYS = 30;
  async function tidyFiles() {
    if (problem) return;
    const known = [JSON.stringify(S), undoState || '', ...(await copies()).map((c) => c.text)];
    const bin = (await getSafe('papirkurv')) || { id: 'papirkurv', since: {} };
    const since = {};
    for (const [db, keys] of [[files, await files('readonly', (st) => st.getAllKeys())], [safe, await safe('readonly', (st) => st.getAllKeys())]]) {
      for (const key of keys) {
        if (db === safe && !key.startsWith('foto-')) continue;
        const id = key.replace(/^bilde:/, '');
        if (known.some((t) => t.includes(JSON.stringify(id)))) continue;
        since[key] = bin.since[key] || Date.now();
        if (Date.now() - since[key] > TRASH_DAYS * 864e5) {
          await db('readwrite', (st) => st.delete(key));
          delete since[key];
        }
      }
    }
    await putSafe({ id: 'papirkurv', since });
  }

  /* Miniatyrbilder: lages én gang på enheten og ligger ved siden av filen. */
  const thumbId = (id) => `bilde:${id}`;
  const thumbs = new Map(); // id til bildedata, tom tekst når det ikke lot seg lage
  let pdfLib = null;
  async function pdfPage(data) {
    pdfLib ??= import('./pdfjs/pdf.js').catch((e) => { pdfLib = null; throw e; });
    const lib = await pdfLib;
    lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.js', document.baseURI).href;
    const job = lib.getDocument({ data: data.slice(0), wasmUrl: new URL('pdfjs/', document.baseURI).href });
    try {
      const page = await (await job.promise).getPage(1);
      const box = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 240 / box.width });
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = Math.min(480, Math.round(viewport.height));
      await page.render({ canvas, viewport, background: '#fff' }).promise;
      return canvas;
    } finally { job.destroy(); }
  }
  // Skalerer et bilde til gitt bredde. Høyden kappes nederst hvis den går over maxH.
  async function picture(data, type, width = 240, maxH = 480) {
    const img = await createImageBitmap(new Blob([data], { type }));
    const w = Math.min(width, img.width), h = (w * img.height) / img.width;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = Math.max(1, Math.min(maxH, Math.round(h)));
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.drawImage(img, 0, 0, w, h);
    img.close();
    return canvas;
  }

  /* Prosjektbilder */
  const photos = new Map(); // id til adresse som kan vises, tom tekst når bildet mangler
  async function savePhoto(file) {
    const canvas = await picture(await file.arrayBuffer(), file.type, 1200, 1800);
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
    const id = `foto-${uid()}`;
    await putSafe({ id, type: 'image/jpeg', data: await blob.arrayBuffer() });
    return id;
  }
  async function showPhotos() {
    for (const { photo } of S.projects) {
      if (!photo || photos.has(photo)) continue;
      photos.set(photo, '');
      try {
        const f = await getSafe(photo);
        if (f) photos.set(photo, URL.createObjectURL(new Blob([f.data], { type: f.type })));
      } catch { photos.delete(photo); continue; }
      document.querySelectorAll(`[data-photo="${CSS.escape(photo)}"]`).forEach((e) => { e.src = photos.get(photo); });
    }
  }
  // Velg bilde rett fra oversikten, uten å gå veien om «Endre».
  function pickPhoto(id) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', async () => {
      if (!input.files[0]) return;
      try {
        const photo = await savePhoto(input.files[0]);
        change('Prosjektbildet er lagret', () => { const p = S.projects.find((x) => x.id === id); if (p) p.photo = photo; });
      } catch { toast('Fikk ikke brukt bildet. Prøv et JPG- eller PNG-bilde.'); }
    });
    input.click();
  }

  let thumbsBusy = false, thumbsAgain = false;
  async function makeThumbs() {
    if (thumbsBusy) { thumbsAgain = true; return; }
    thumbsBusy = true;
    for (const { id, kind } of S.projects.flatMap((p) => p.patterns)) {
      if (kind !== 'fil' || thumbs.has(id)) continue;
      let url = '';
      try {
        url = (await getFile(thumbId(id)))?.url || '';
        if (!url) {
          const f = await getFile(id);
          url = (await (f.type === 'application/pdf' ? pdfPage(f.data) : picture(f.data, f.type))).toDataURL('image/jpeg', 0.8);
          await putFile({ id: thumbId(id), url });
        }
      } catch { /* Uten nett, passordbeskyttet eller ødelagt fil: vis et enkelt merke. Prøves igjen ved neste oppstart. */ }
      thumbs.set(id, url);
      if (url) document.querySelectorAll(`[data-thumb="${CSS.escape(id)}"]`).forEach((e) => { e.innerHTML = `<img src="${url}" alt="">`; });
    }
    thumbsBusy = false;
    if (thumbsAgain) { thumbsAgain = false; makeThumbs(); }
  }

  const phone = matchMedia('(pointer: coarse)').matches;
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  // Mobil: delingsmenyen lar deg velge PDF-appen. Ellers lastes filen ned, og telefonen åpner den i standardappen.
  async function openFile(id, how) {
    let f;
    try { f = await getFile(id); } catch { f = null; }
    if (!f) { toast('Filen ligger ikke på denne enheten. Last den opp på nytt.'); return; }
    const file = new File([f.data], f.name, { type: f.type });
    if (how === 'app' && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    if (how === 'vis') {
      const url = URL.createObjectURL(file);
      if (window.open(url)) { setTimeout(() => URL.revokeObjectURL(url), 600000); return; }
      URL.revokeObjectURL(url);
    }
    download(file, f.name);
  }

  /* ---------- Oversikt ---------- */

  const linkIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
  function patternRow(x) {
    const id = esc(x.id), name = esc(x.name), how = phone ? 'app' : 'vis';
    const del = `<button class="btn text del" data-do="delpattern" data-id="${id}" aria-label="Slett ${name}">Slett</button>`;
    if (x.kind === 'lenke') {
      const link = `href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"`;
      return `<div class="recipe"><a class="thumb" ${link} tabindex="-1" aria-hidden="true">${linkIcon}</a><div><strong>${name}</strong><div class="rowx"><a class="btn" ${link}>Åpne lenke</a>${del}</div></div></div>`;
    }
    const url = thumbs.get(x.id);
    return `<div class="recipe"><button class="thumb" data-do="file" data-id="${id}" data-how="${how}" data-thumb="${id}" tabindex="-1" aria-hidden="true">${url ? `<img src="${url}" alt="">` : 'Fil'}</button><div><strong>${name}</strong>
      <div class="rowx"><button class="btn" data-do="file" data-id="${id}" data-how="${how}">${phone ? 'Åpne i app' : 'Åpne'}</button>${phone ? `<button class="btn text" data-do="file" data-id="${id}" data-how="ned">Last ned</button>` : ''}${del}</div></div></div>`;
  }

  function card(p) {
    const w = words(p), n = nowInfo(p);
    let status = n.plan?.round ? `${p.plan.title}: ${n.plan.k + 1} av ${p.plan.rounds.length}` : p.goal ? `${Math.min(p.count, p.goal)} av ${amount(p.goal, w)}` : TYPES[p.type][0];
    if (p.done) status = 'Ferdig strikket';
    else if (p.her) status = p.her;
    return `<article class="card" data-yarn="${p.yarn}"><button class="face${p.photo ? ' pic' : ''}" data-do="open" data-id="${esc(p.id)}" aria-label="Åpne ${esc(p.name)}, ${amount(p.count, w)} ferdig">
      ${p.photo ? `<img class="photo" data-photo="${esc(p.photo)}" src="${photos.get(p.photo) || 'data:,'}" alt="">` : ''}<span class="who"><strong>${esc(p.name)}</strong><small>${esc(status)}</small></span><span class="n"><b>${p.count}</b><small>${p.count === 1 ? w.one : w.many}</small></span>
      ${p.photo ? '' : `<span class="strip">${fabric(p)}</span>`}</button>
      ${p.patterns.map(patternRow).join('')}
      <div class="pat"><button class="btn text" data-do="pattern" data-p="${esc(p.id)}">Ny oppskrift</button><button class="btn text" data-do="photo" data-p="${esc(p.id)}">${p.photo ? 'Bytt bilde' : 'Velg bilde'}</button><button class="btn text" data-do="edit" data-p="${esc(p.id)}">Endre</button><button class="btn text" data-do="archive" data-p="${esc(p.id)}">${p.done ? 'Ta ut av arkivet' : 'Arkiver'}</button></div></article>`;
  }
  const DAY = 864e5;
  const daysSince = (t) => Math.floor((Date.now() - t) / DAY);
  // Minner om sikkerhetskopi hver 14. dag, men bare når det er noe å miste.
  function backupNotice() {
    const last = S.backupAt || S.since;
    const worth = S.projects.some((p) => p.count || p.patterns.length || p.photo || p.note);
    if (!worth || daysSince(last) < 14 || Date.now() < S.snooze) return '';
    return `<section class="err"><p><strong>Ta en sikkerhetskopi</strong></p><p>${S.backupAt ? `Det er ${daysSince(last)} dager siden sist.` : 'Du har ikke tatt noen ennå.'} Alt ligger bare på denne enheten.</p>
      <div class="rowx"><button class="btn main" data-do="savefile">Lagre kopi</button><button class="btn" data-do="snooze">Minn meg på det om en uke</button></div></section>`;
  }
  const byUsed = (done) => S.projects.filter((p) => p.done === done).sort((a, b) => b.used - a.used);
  function oversikt() {
    const on = byUsed(false), done = byUsed(true).length;
    const link = (act, name, n = '', extra = '') => `<button class="line" data-do="${act}" ${extra}><span>${name}</span><b>${n}</b></button>`;
    return `<div class="head pad"><h1>Strikkeprosjekter</h1></div>
      <div class="panel pad"><div class="rowx"><button class="btn main" data-do="newproject">Nytt prosjekt</button><button class="btn" data-do="view" data-v="fasthet">Strikkefasthet</button></div>${backupNotice()}
      ${on.length ? `<div class="cards">${on.map(card).join('')}</div>` : '<p>Alt er ferdig strikket. Lag et nytt prosjekt når du legger opp igjen.</p>'}
      <div>${link('view', 'Arkiv med ferdige prosjekter', done, 'data-v="arkiv"')}${link('trash', 'Papirkurv', S.trash.length)}${link('backup', 'Sikkerhetskopi')}</div>
      ${installed ? '' : `<p><small>Legg Maskevenn på hjemskjermen før du begynner å telle. iPhone: Del, og så «Legg til på Hjem-skjerm» i Safari. Android: menyen i Chrome, og så «Installer app».</small></p>`}</div>`;
  }
  const back = '<button class="backto" data-do="view" data-v="prosjekter">Til prosjektene</button>';
  function arkivView() {
    const done = byUsed(true);
    return `<div class="head pad">${back}<h1>Arkiv</h1></div><div class="panel pad">${done.length ? `<div class="cards">${done.map(card).join('')}</div>` : '<p>Arkivet er tomt. Trykk «Arkiver» på et prosjekt når det er ferdig strikket. Alt i prosjektet blir med.</p>'}</div>`;
  }

  /* ---------- Papirkurv ---------- */

  const TRASH_KEEP = 30;
  const throwAway = (t) => { S.trash.unshift({ id: uid(), at: Date.now(), ...t }); };
  function emptyOldTrash() {
    const keep = S.trash.filter((t) => daysSince(t.at) < TRASH_KEEP);
    if (keep.length !== S.trash.length) { S.trash = keep; save(); render(); }
  }
  function trashDialog() {
    dialog('Papirkurv', S.trash.length ? `<p>Slettes for godt etter ${TRASH_KEEP} dager.</p><div>${S.trash.map((t) => {
      const left = Math.max(1, TRASH_KEEP - daysSince(t.at));
      const name = t.kind === 'prosjekt' ? t.project?.name : t.pattern?.name;
      return `<div class="pat"><span>${esc(name || 'Ukjent')}<br><small>${t.kind === 'prosjekt' ? 'Prosjekt' : `Oppskrift fra ${esc(t.fromName || 'et prosjekt')}`}, ${left} ${left === 1 ? 'dag' : 'dager'} igjen</small></span>${['prosjekt', 'oppskrift'].includes(t.kind) ? `<button type="button" class="btn" data-do="untrash" data-id="${esc(t.id)}">Hent tilbake</button>` : ''}</div>`;
    }).join('')}</div>` : '<p>Papirkurven er tom. Slettede prosjekter og oppskrifter havner her i 30 dager.</p>', null);
  }

  /* ---------- Strikkefasthet: verktøy utenfor prosjektene ---------- */

  const no = (v, d = 1) => v.toLocaleString('nb-NO', { maximumFractionDigits: d });
  function gaugeResult() {
    const f = S.fasthet, over = num(f.over) || 10;
    const want = num(f.onskM), got = (num(f.minM) * 10) / over;
    const g = Felling.gauge(want, got, num(f.mm));
    if (g.error) return `<p class="err">${g.error}</p>`;
    const head = { lik: 'Pinnen passer', større: 'Bytt til større pinne', mindre: 'Bytt til mindre pinne' }[g.dir];
    const why = { lik: 'Strikkefastheten stemmer med oppskriften.', større: `Du har ${no(got)} masker på 10 cm, og oppskriften vil ha ${no(want)}. Maskene dine er for små.`, mindre: `Du har ${no(got)} masker på 10 cm, og oppskriften vil ha ${no(want)}. Maskene dine er for store.` }[g.dir];
    const wantO = num(f.onskO), gotO = (num(f.minO) * 10) / over, n = num(f.antall);
    const rows = [];
    if (g.dir !== 'lik') rows.push(['Hvis du ikke bytter', `Et plagg på 100 cm blir ${no(100 * g.size, 0)} cm.`]);
    if (n > 0 && g.dir !== 'lik') rows.push(['Behold pinnen, endre maskene', `Der oppskriften sier ${no(n, 0)} masker, bruker du ${Math.round((n * got) / want)}. Rund av til et tall som går opp i mønsteret.`]);
    if (wantO > 0 && gotO > 0) rows.push(['Høyden', Math.abs(gotO - wantO) / wantO < 0.02 ? 'Omgangene stemmer.' : `Strikk ${no((10 * gotO) / wantO)} omganger for hver 10 i oppskriften, eller følg målene i cm.`]);
    return `<div class="res"><div class="big"><p>${head}</p></div><small>${why}</small>${g.needle ? `<p class="needle"><b>${no(g.needle, 2)} mm</b> er et godt sted å begynne.</p>` : ''}${g.dir === 'lik' ? '' : '<small>Strikk en ny prøvelapp. Hvor mye én pinnestørrelse gjør, varierer med garnet og hånden din.</small>'}</div>
      ${g.far ? '<p class="err">Forskjellen er stor. Garnet kan ha en annen tykkelse enn oppskriften er laget for, og stoffet kan bli for stivt eller for løst selv om målene stemmer.</p>' : ''}
      ${rows.length ? `<div>${rows.map(([a, b]) => `<div class="fact"><strong>${a}</strong><p>${b}</p></div>`).join('')}</div>` : ''}`;
  }
  function fasthetView() {
    const f = (k, label) => `<label class="f">${label}<input id="t-${k}" data-t="${k}" inputmode="decimal" autocomplete="off" maxlength="6" value="${esc(S.fasthet[k])}"></label>`;
    return `<div class="head pad">${back}<h1>Strikkefasthet</h1></div><div class="panel pad">
      <h2>Oppskriften, på 10 cm</h2><div class="grid">${f('onskM', 'Masker')}${f('onskO', 'Omganger, hvis oppgitt')}</div>
      <h2>Prøvelappen din</h2><div class="grid">${f('minM', 'Masker')}${f('minO', 'Omganger')}${f('over', 'Målt over (cm)')}${f('mm', 'Pinne (mm)')}</div>
      <div class="grid">${f('antall', 'Masker å legge opp, hvis du vil regne om')}</div>
      <div id="res" class="panel" style="padding:0">${gaugeResult()}</div>
      <h2>Slik måler du</h2><ul class="tips"><li>Legg opp flere masker enn du skal telle, og strikk litt mer enn 10 cm.</li>
        <li>Vask og tørk prøvelappen slik du skal vaske plagget.</li><li>Legg den flatt uten å strekke, og tell midt på, ikke i kantene.</li>
        <li>Skal plagget strikkes rundt, bør prøvelappen også strikkes rundt.</li><li>Få maskene til å stemme først. Høyden kan du oftest rette ved å strikke flere eller færre omganger.</li></ul></div>`;
  }

  /* ---------- Teller ---------- */

  function count(by) {
    const p = cur();
    const before = p.count;
    p.count = Math.min(99999, Math.max(0, p.count + by));
    if (p.count === before) return;
    dropUndo();
    save();
    render();
    if (by > 0) $('.tap').classList.add('step');
    const n = nowInfo(p);
    if (by > 0) navigator.vibrate?.(n.hit ? [40, 60, 40] : 15);
    $('#live').textContent = `${amount(p.count, words(p))} ferdig. ${n.hit ? n.text : ''}`;
  }

  // Hvor vi er i en rapport eller påminnelse på omgangen som strikkes nå.
  function itemInfo(i, r) {
    const d = r - i.from;
    if (d < 0) return { before: true };
    const lap = Math.floor(d / i.every);
    if (i.times && lap >= i.times) return { done: true };
    return { lap: lap + 1, pos: (d % i.every) + 1, hit: d % i.every === 0, next: i.times && lap + 1 >= i.times ? 0 : i.every - (d % i.every) };
  }

  function nowInfo(p) {
    const r = p.count + 1;
    const out = { r, text: '', hit: false, plan: null };
    if (p.plan) {
      const k = p.count - p.plan.at + p.plan.start - 1;
      const round = p.plan.rounds[k];
      if (k >= p.plan.rounds.length) out.plan = { done: true };
      else if (k >= 0) {
        const next = p.plan.rounds.findIndex((x, j) => j > k && (x.dec || x.inc));
        out.plan = { k, round, next: next < 0 ? 0 : next - k, before: round.sts + round.dec - (round.inc || 0) };
        out.text = round.text;
        out.hit = round.dec > 0 || round.inc > 0;
      } else out.plan = { wait: true };
    }
    const hits = p.items.filter((i) => i.type === 'minne' && itemInfo(i, r).hit).map((i) => i.name);
    if (hits.length) {
      out.text = [...(out.hit ? [out.text] : []), ...hits].join('. ');
      out.hit = true;
    }
    return out;
  }

  // Strikketøyet: én rad masker per omgang, nyeste øverst mot pinnen. Hver tiende rad er lys.
  function fabric(p) {
    const W = 760, w = 24, h = 18, n = Math.min(p.count, 18);
    const row = (y, cls) => `<use href="#r" y="${y}" stroke="var(${cls})"/>`;
    let rows = '';
    for (let i = 0; i < n; i++) rows += row(24 + i * h, (p.count - i) % 10 === 0 ? '--contrast' : '--yarn-hi');
    let vs = '', loops = '';
    for (let x = 0; x < W; x += w) {
      vs += `M${x + 4} 0l8 15M${x + 20} 0l-8 15`;
      loops += `M${x + 6} 24V11a6 6 0 0 1 12 0v13`;
    }
    return `<svg viewBox="0 0 ${W} 300" preserveAspectRatio="xMidYMin slice" aria-hidden="true"><defs><path id="r" d="${vs}" stroke-width="7" stroke-linecap="round"/></defs>
      <g class="rows">${rows}</g><rect width="${W}" height="24" fill="var(--yarn)"/>
      <path d="M0 13H${W}" stroke="#fff" stroke-width="8"/><path d="${loops}" fill="none" stroke="var(--${p.count && p.count % 10 === 0 ? 'contrast' : 'yarn-hi'})" stroke-width="5"/></svg>`;
  }

  function nowCard(p, w) {
    const n = nowInfo(p);
    const pl = n.plan;
    const turn = pl?.round && (pl.round.dec || pl.round.inc);
    const word = p.plan?.rounds.some((x) => x.inc) ? 'økning' : 'felling';
    let small = `Nå strikker du ${w.one} ${n.r}`;
    let foot = '';
    if (pl?.round) {
      small += `, nr. ${pl.k + 1} av ${p.plan.rounds.length} i «${esc(p.plan.title)}»`;
      foot = turn ? `${pl.before} blir til ${pl.round.sts} masker` : `${pl.round.sts} masker`;
      if (pl.next) foot += `. Neste ${word} ${pl.next === 1 ? `på neste ${w.one}` : `om ${pl.next} ${w.many}`}.`;
      else foot += turn ? `. Siste ${word} i planen.` : '.';
    } else if (pl?.done) foot = `Planen «${esc(p.plan.title)}» er ferdig, du har ${p.plan.rounds.at(-1).sts} masker.`;
    else if (pl?.wait) foot = `Planen starter på ${w.one} ${p.plan.at - p.plan.start + 2}.`;
    const goal = p.goal ? `<div class="bar"><i style="width:${Math.min(100, (100 * p.count) / p.goal)}%"></i></div>
      <small>${p.count >= p.goal ? `Målet på ${amount(p.goal, w)} er nådd` : `${p.goal - p.count} igjen til ${p.goal}`}</small>` : '';
    return `<section class="now pad${n.hit ? ' hit' : ''}"><small>${small}</small>
      ${n.text ? `<p class="do">${knitText(n.text)}</p>` : ''}${foot ? `<small>${foot}</small>` : ''}${goal}
      ${p.plan ? `<div class="rowx"><button class="btn text" data-do="plan">Se hele planen</button></div>` : ''}</section>`;
  }

  function itemRow(p, i, w) {
    const edit = `<button class="round" data-do="item" data-id="${esc(i.id)}" aria-label="Endre ${esc(i.name)}"><svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4" cy="10" r="2"/><circle cx="10" cy="10" r="2"/><circle cx="16" cy="10" r="2"/></svg></button>`;
    if (i.type === 'teller') {
      return `<div class="item pad"><div class="grow"><strong>${esc(i.name)}</strong><small>Egen teller</small></div>
        <button class="round" data-do="sub" data-id="${esc(i.id)}" data-by="-1" aria-label="Trekk fra 1 på ${esc(i.name)}">−</button><output>${i.count}</output>
        <button class="round" data-do="sub" data-id="${esc(i.id)}" data-by="1" aria-label="Legg til 1 på ${esc(i.name)}">+</button>${edit}</div>`;
    }
    const s = itemInfo(i, p.count + 1);
    let text;
    if (s.before) text = `Starter på ${w.one} ${i.from}`;
    else if (s.done) text = `Ferdig, ${i.times} ganger`;
    else if (i.type === 'rapport') text = `Rapport nr. ${s.lap}${i.times ? ` av ${i.times}` : ''}`;
    else text = s.hit ? `Gjøres på denne ${w.the}${i.times ? `, ${s.lap} av ${i.times}` : ''}` : s.next ? `Neste om ${amount(s.next, w)}` : `Ferdig, ${i.times} ganger`;
    return `<div class="item pad${s.hit && i.type === 'minne' ? ' hit' : ''}"><div class="grow"><strong>${esc(i.name)}</strong><small>${text}</small></div>
      ${i.type === 'rapport' && s.pos ? `<output aria-label="${w.one} ${s.pos} av ${i.every}">${s.pos}/${i.every}</output>` : ''}${edit}</div>`;
  }

  function facts(p, w) {
    const gauge = [p.fastM && `${esc(p.fastM)} masker`, p.fastO && `${esc(p.fastO)} ${w.many}`].filter(Boolean).join(' og ');
    const list = [['Garn', esc(p.garn)], ['Pinner', esc(p.pinner)], ['Strikkefasthet', gauge && `${gauge} på 10 cm`]].filter(([, v]) => v);
    return list.length ? `<dl class="facts pad">${list.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>` : '';
  }
  const wakeOk = 'wakeLock' in navigator;
  function tellerView() {
    const p = cur(), w = words(p);
    return `<div class="top pad"><h1 class="name"><span>${esc(p.name)}</span></h1>
        ${wakeOk ? `<button class="quiet" data-do="awake" aria-pressed="${S.awake}">Skjerm på</button>` : ''}
        <button class="quiet" data-do="edit">Endre</button></div>
      <button class="tap${p.count > 999 ? ' long' : ''}" data-do="plus" aria-label="${amount(p.count, w)} ferdig. Trykk når ${w.the} er ferdig.">
        <b>${p.count}</b><span class="cap">${p.count ? `${p.count === 1 ? w.one : w.many} ferdig` : `Trykk når første ${w.one} er ferdig`}</span><span class="knit">${fabric(p)}</span></button>
      <div class="step3 pad"><button class="btn" data-do="minus" ${p.count ? '' : 'disabled'}>Én tilbake</button>
        <button class="btn" data-do="set">Sett tall</button><button class="btn" data-do="reset" ${p.count ? '' : 'disabled'}>Nullstill</button></div>
      ${nowCard(p, w)}<div class="here pad"><label class="f">Her er jeg i oppskriften<input id="here" data-here maxlength="300" autocomplete="off" placeholder="For eksempel side 3, nederste diagram" value="${esc(p.her)}"></label></div>${facts(p, w)}<section class="pats pad" aria-label="Oppskrift">${p.patterns.map(patternRow).join('')}<div class="pat"><button class="btn text" data-do="pattern">${p.patterns.length ? 'Legg til mer' : 'Legg til oppskrift'}</button></div></section>${p.items.map((i) => itemRow(p, i, w)).join('')}
      <div class="add pad"><button class="btn" data-do="item">Legg til rapport, påminnelse eller teller</button></div>
      ${p.note ? `<div class="note pad">${esc(p.note)}</div>` : ''}`;
  }

  /* ---------- Felle- og økeguide ---------- */

  const field = (g, f, label, mode = 'numeric') => `<label class="f">${label}<input id="g-${g}-${f}" data-g="${g}" data-f="${f}" inputmode="${mode}" autocomplete="off" maxlength="6" value="${esc(cur().guide[g][f])}"></label>`;
  const radios = (g, f, legend, opts) => `<fieldset class="seg"><legend>${legend}</legend>${opts.map(([v, t]) =>
    `<label><input type="radio" name="g-${g}-${f}" id="g-${g}-${f}-${v}" data-g="${g}" data-f="${f}" value="${v}" ${String(cur().guide[g][f]) === String(v) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
  const flatPick = (g) => radios(g, 'flat', 'Hvordan strikker du?', [[false, 'Rundt'], [true, 'Fram og tilbake']]);

  function ring(e, flat, what = 'Fellingene') {
    const dots = e.marks.map((m) => m / e.sts);
    if (flat) {
      return `<svg class="sil" viewBox="0 0 330 74" role="img" aria-label="${what} fordelt på pinnen"><path d="M12 30H318" stroke="var(--yarn-hi)" stroke-width="12" stroke-linecap="round"/>
        ${dots.map((d) => `<circle cx="${(318 - d * 306).toFixed(1)}" cy="30" r="${e.count > 40 ? 3 : 6}" fill="var(--ink)"/>`).join('')}
        <text x="318" y="64" text-anchor="end" font-size="14">Start</text><text x="12" y="64" font-size="14">Slutt</text></svg>`;
    }
    const xy = (d, r) => { const a = d * 2 * Math.PI - Math.PI / 2; return [165 - r * Math.cos(a), 165 + r * Math.sin(a)].map((v) => v.toFixed(1)); };
    const label = e.count <= 20 ? e.gaps.map((g, i) => {
      const a = i ? dots[i - 1] : 0;
      const [x, y] = xy((a + dots[i]) / 2, 146);
      return `<text x="${x}" y="${Number(y) + 5}" text-anchor="middle" font-size="14">${g}</text>`;
    }).join('') : '';
    return `<svg class="ring" viewBox="0 0 330 330" role="img" aria-label="${what} fordelt rundt omgangen"><circle cx="165" cy="165" r="118" fill="none" stroke="var(--yarn-hi)" stroke-width="14"/>
      ${dots.map((d) => { const [x, y] = xy(d, 118); return `<circle cx="${x}" cy="${y}" r="${e.count > 40 ? 3 : 7}" fill="var(--ink)"/>`; }).join('')}
      <path d="M165 34V62" stroke="var(--ink)" stroke-width="3"/><text x="165" y="82" text-anchor="middle" font-size="14">Start</text>
      <text x="165" y="172" text-anchor="middle" font-size="42" font-weight="700">${e.after}</text><text x="165" y="196" text-anchor="middle" font-size="15">masker etterpå</text></svg>`;
  }

  // Omrisset av arbeidet: bredden er maskene, mørke striper er felleomganger.
  function silhouette(rounds, start) {
    const widest = Math.max(start, rounds.at(-1).sts);
    const n = rounds.length, h = Math.min(9, Math.max(1.6, 210 / n)), H = h * n;
    return `<svg class="sil" viewBox="0 0 330 ${(H + 44).toFixed(1)}" role="img" aria-label="Omriss av fellingen, fra ${start} til ${rounds.at(-1).sts} masker">
      ${rounds.map((r, i) => { const wd = (300 * (r.sts + r.dec - (r.inc || 0))) / widest; return `<rect x="${(165 - wd / 2).toFixed(1)}" y="${(20 + H - (i + 1) * h).toFixed(1)}" width="${wd.toFixed(1)}" height="${(h * (h > 3 ? 0.82 : 1)).toFixed(2)}" fill="var(--${r.dec || r.inc ? 'ink' : 'yarn-hi'})"/>`; }).join('')}
      <text x="165" y="14" text-anchor="middle" font-size="14">${rounds.at(-1).sts} masker</text><text x="165" y="${(H + 38).toFixed(1)}" text-anchor="middle" font-size="14">${start} masker</text></svg>`;
  }

  const turn = (r) => r.dec || r.inc;
  const planList = (rounds, w, at = -1) => {
    const out = [];
    rounds.forEach((r, i) => {
      const last = out.at(-1);
      if (!turn(r) && last && !turn(last.r)) last.b = i;
      else out.push({ r, a: i, b: i });
    });
    return `<ol class="steps">${out.map(({ r, a, b }) => `<li class="${turn(r) ? 'd' : ''}" ${at >= a && at <= b ? 'aria-current="step"' : ''}><span>${w.one[0].toUpperCase() + w.one.slice(1)} ${a + 1}${b > a ? `–${b + 1}` : ''}</span><b>${knitText(r.text)}${at >= a && at <= b ? ' (her er du)' : ''}</b><span>${r.sts} m</span></li>`).join('')}</ol>`;
  };

  let offer = null; // planen «Følg i telleren» legger inn
  const follow = () => `<button class="btn" data-do="follow">Følg i telleren til «${esc(cur().name)}»</button>`;

  function result() {
    const g = cur().guide[cur().guide.tab], t = cur().guide.tab, n = (v) => num(v);
    offer = null;
    if (t === 'jevn') {
      const e = Felling.even(n(g.sts), g.mode === 'antall' ? n(g.dec) : n(g.sts) - n(g.dec), g.flat);
      if (g.mode === 'til' && n(g.dec) >= n(g.sts)) return `<p class="err">Masker etterpå må være færre enn masker nå.</p>`;
      if (e.error) return `<p class="err">${e.error}</p>`;
      offer = { title: `Fell ${e.count} jevnt`, flat: g.flat, rounds: [{ dec: e.count, sts: e.after, text: e.lines.join(', ') }] };
      return `<div class="res"><div class="big">${e.lines.map((l) => `<p>${knitText(l)}</p>`).join('')}</div><small>${e.sts} masker blir til ${e.after}.</small><br>${follow()}</div>${ring(e, g.flat)}`;
    }
    if (t === 'okejevn') {
      const add = g.mode === 'antall' ? n(g.inc) : n(g.inc) - n(g.sts);
      if (g.mode === 'til' && add <= 0) return '<p class="err">Masker etterpå må være flere enn masker nå.</p>';
      const e = Felling.increase(n(g.sts), add, g.flat);
      if (e.error) return `<p class="err">${e.error}</p>`;
      offer = { title: `Øk ${e.count} jevnt`, flat: g.flat, rounds: [{ dec: 0, inc: e.count, sts: e.after, text: e.lines.join(', ') }] };
      return `<div class="res"><div class="big">${e.lines.map((l) => `<p>${knitText(l)}</p>`).join('')}</div><small>${e.sts} masker blir til ${e.after}.</small><br>${follow()}</div>${ring(e, g.flat, 'Økningene')}`;
    }
    if (t === 'lue') {
      const c = Felling.crown(n(g.sts), n(g.n), g.rhythm);
      if (c.error) return `<p class="err">${c.error}</p>`;
      offer = { title: topName(), flat: false, rounds: c.rounds };
      return `<div class="res"><div class="big"><p>${c.rounds.length} omganger, ${c.decRounds} av dem med felling</p></div>
        <small>${c.rest ? `${c.start} går ikke opp i ${c.per}, så første omgang jevner ut med ${c.rest} ekstra. ` : ''}Til slutt klipper du tråden, trekker den gjennom de ${c.end} siste maskene og strammer.</small><br>${follow()}</div>
        ${silhouette(c.rounds, c.start)}${planList(c.rounds, words({}))}`;
    }
    const up = t === 'okeform', verb = up ? 'Øk' : 'Fell';
    const f = Felling.shape(n(g.start), n(g.end), n(g.len), g.kind, g.flat, up);
    const w = words(g);
    if (f.error) {
      return `<div class="err"><p>${f.error}</p>${f.suggest?.length ? `<div class="rowx" style="margin-top:10px">${f.suggest.map((s) => `<button class="btn" data-do="suggest" data-v="${s}">${verb} til ${s}</button>`).join('')}</div>` : ''}</div>`;
    }
    offer = { title: g.kind === 'raglan' ? 'Raglan' : up ? 'Økning i sidene' : 'Ermefelling', flat: g.flat, rounds: f.rounds };
    const every = f.turns === 1 ? `${verb} én gang` : f.max === 1 ? `${verb} på hver ${w.one}` : `${verb} hver ${f.min === f.max ? f.min : `${f.min}. til ${f.max}`}. ${w.one}`;
    return `<div class="res"><div class="big"><p>${every}${f.turns > 1 ? `, ${f.turns} ganger` : ''}</p></div>
      <small>${f.per} masker hver gang, fra ${f.start} til ${f.end}. ${g.flat ? 'Alt havner på rettsiden når første pinne er fra retten.' : ''}</small><br>${follow()}</div>
      ${silhouette(f.rounds, f.start)}${planList(f.rounds, w)}`;
  }

  // Tegning av fellingene: masken som ligger øverst viser hvilken vei den heller.
  function lean(kind) {
    const v = (x, y, c = '--yarn-hi') => `<path d="M${x} ${y}l10 20M${x + 20} ${y}l-10 20" stroke="var(${c})"/>`;
    const top = {
      h: '<path d="M43 40l13 24" stroke="var(--yarn-hi)"/><path d="M71 40L44 90" stroke="#fff"/>',
      v: '<path d="M69 40L56 64" stroke="var(--yarn-hi)"/><path d="M41 40l27 50" stroke="#fff"/>',
      m: '<path d="M30 90L50 52M82 90L62 52" stroke="var(--yarn-hi)"/><path d="M46 36l10 20 10-20M56 56v34" stroke="#fff"/>',
    }[kind];
    const side = kind === 'm' ? [2, 90] : [10, 82];
    return `<svg viewBox="0 0 112 128" aria-hidden="true"><g fill="none" stroke-width="8" stroke-linecap="round">${[10, 34, 58, 82].map((x) => (kind === 'm' ? '' : v(x, 100))).join('')}${kind === 'm' ? [2, 24, 46, 68, 90].map((x) => v(x, 100)).join('') : ''}
      ${side.map((x) => v(x, 70) + v(x, 40)).join('')}${top}${(kind === 'm' ? [2, 46, 90] : [10, 46, 82]).map((x) => v(x, 10)).join('')}</g></svg>`;
  }
  const TECH = [
    ['h', '2 rett sammen (2 r sm)', 'Heller mot høyre.', 'Stikk pinnen rett gjennom de to neste maskene samtidig, og strikk dem som én.'],
    ['v', 'Overtrekk', 'Heller mot venstre.', 'Ta 1 maske løs av som om du skulle strikke den rett. Strikk 1 rett, og trekk den løse masken over.'],
    ['v', 'Ssk (slip, slip, knit)', 'Heller mot venstre, ofte litt glattere enn overtrekk.', 'Ta to masker løs av som til rett, én om gangen. Sett venstre pinne inn foran i begge og strikk dem sammen.'],
    ['m', 'Dobbel felling på midten', 'Står rett opp og tar bort 2 masker.', 'Ta to masker løs av samtidig som om du skulle strikke dem rett sammen. Strikk 1 rett, og trekk de to løse over.'],
  ];
  const typer = () => `${TECH.map(([k, name, way, how]) => `<div class="tech">${lean(k)}<div><h3>${name}</h3><p>${way}</p><p>${how}</p></div></div>`).join('')}
    <h2>Slik blir linjen pen</h2><ul class="tips">
      <li>Bruk et par som speiler hverandre: 2 rett sammen før merket og overtrekk etter merket.</li>
      <li>La én eller to rette masker stå mellom fellingen og merket. Da får du en ren stripe å følge.</li>
      <li>Hold deg til samme felletype i samme linje hele veien.</li>
      <li>Stram tråden lett på masken etter fellingen, så blir det ikke hull eller slark.</li></ul>`;

  // Den nye masken er lys. Den heller den veien økningen gjør.
  const grow = (kind) => {
    const v = (x, y, c = '--yarn-hi') => `<path d="M${x} ${y}l10 20M${x + 20} ${y}l-10 20" stroke="var(${c})"/>`;
    const mid = { h: '<path d="M64 40L48 88" stroke="#fff"/>', v: '<path d="M48 40L64 88" stroke="#fff"/>', o: '<circle cx="56" cy="64" r="11" stroke="#fff"/>', k: '<path d="M46 40l10 20 10-20M46 76H66" stroke="#fff"/>' }[kind];
    return `<svg viewBox="0 0 112 128" aria-hidden="true"><g fill="none" stroke-width="8" stroke-linecap="round">${[10, 34, 58, 82].map((x) => v(x, 100)).join('')}${[10, 82].map((x) => v(x, 70) + v(x, 40)).join('')}${mid}${[2, 24, 46, 68, 90].map((x) => v(x, 10)).join('')}</g></svg>`;
  };
  const GROW = [
    ['h', 'Løftet økning mot høyre (øk 1 H)', 'Heller mot høyre. Nesten usynlig.', 'Løft tråden mellom to masker opp på venstre pinne bakfra. Strikk den rett i den fremste løkken.'],
    ['v', 'Løftet økning mot venstre (øk 1 V)', 'Heller mot venstre. Nesten usynlig.', 'Løft tråden mellom to masker opp på venstre pinne forfra. Strikk den vridd rett, i den bakerste løkken.'],
    ['o', 'Kast', 'Lager et pyntehull.', 'Legg tråden over høyre pinne mellom to masker. Strikk kastet vridd på neste omgang hvis du ikke vil ha hull.'],
    ['k', 'Foran og bak i samme maske', 'Lager en liten strek som ligner en vrangmaske.', 'Strikk masken rett uten å slippe den av pinnen. Strikk den så en gang til i den bakerste løkken.'],
  ];
  const oketyper = () => `${GROW.map(([k, name, way, how]) => `<div class="tech">${grow(k)}<div><h3>${name}</h3><p>${way}</p><p>${how}</p></div></div>`).join('')}
    <h2>Slik blir linjen pen</h2><ul class="tips">
      <li>Bruk et par som speiler hverandre: øk mot høyre før merket og mot venstre etter merket.</li>
      <li>La én rett maske stå mellom økningen og merket.</li>
      <li>Blir det hull ved en løftet økning, har du trolig strikket i feil løkke. Den skal vris.</li></ul>`;

  const topName = () => (cur().type === 'votter' ? 'Rund topp' : 'Luetopp');
  function felleView() {
    const g = cur().guide, t = g.tab, up = t.startsWith('oke');
    const all = up ? [['okejevn', 'Jevnt'], ['okeform', 'Sider, raglan'], ['oketyper', 'Typer']] : [['jevn', 'Jevnt'], ['lue', topName()], ['form', 'Erme, raglan'], ['typer', 'Typer']];
    const tabs = all.filter(([v]) => toolsOf(cur()).includes(v));
    const even = (k, f, verb) => `${radios(k, 'mode', 'Hva vet du?', [['antall', `Hvor mange jeg skal ${verb}`], ['til', 'Hvor mange jeg skal ende på']])}
        <div class="grid">${field(k, 'sts', 'Masker nå')}${field(k, f, g[k].mode === 'antall' ? `Masker å ${verb}` : 'Masker etterpå')}</div>${flatPick(k)}`;
    const form = (k) => `${radios(k, 'kind', 'Hva former du?', [['erme', up ? 'Sider, 2 per gang' : 'Erme, 2 per gang'], ['raglan', 'Raglan, 8 per gang']])}${flatPick(k)}
        <div class="grid">${field(k, 'start', 'Masker nå')}${field(k, 'end', 'Masker til slutt')}${field(k, 'len', `${g[k].flat ? 'Pinner' : 'Omganger'} å fordele på`)}</div>
        <details ${g[k].cm || g[k].gauge ? 'open' : ''}><summary>Regn om fra centimeter</summary><div class="grid" style="margin-top:10px">${field(k, 'cm', 'Lengde i cm', 'decimal')}${field(k, 'gauge', `${g[k].flat ? 'Pinner' : 'Omganger'} på 10 cm`, 'decimal')}</div></details>`;
    const inputs = {
      jevn: () => even('jevn', 'dec', 'felle'),
      okejevn: () => even('okejevn', 'inc', 'øke'),
      lue: () => `<div class="grid">${field('lue', 'sts', 'Masker nå')}${field('lue', 'n', 'Felt rundt toppen')}</div>
        ${radios('lue', 'rhythm', 'Hvor ofte vil du felle?', [['annen', 'Annenhver omgang'], ['miks', 'Annenhver, så hver'], ['hver', 'Hver omgang']])}
        <p>Annenhver gir den høyeste toppen, hver omgang den korteste. 8 felt er vanlig.</p>`,
      form: () => form('form'),
      okeform: () => form('okeform'),
    };
    return `<div class="head pad"><h1>${up ? 'Økeguide' : 'Felleguide'}</h1><p class="sub">${esc(cur().name)}, ${TYPES[cur().type][0].toLowerCase()} <button data-do="edit">Endre type</button></p>
      <div class="rowx dir"><button class="quiet" data-do="tab" data-v="jevn" id="d-felle" aria-pressed="${!up}">Felle</button><button class="quiet" data-do="tab" data-v="okejevn" id="d-oke" aria-pressed="${up}">Øke</button></div>
      <div class="tabs" role="tablist">${tabs.map(([v, n]) => `<button role="tab" id="t-${v}" data-do="tab" data-v="${v}" aria-selected="${v === t}">${n}</button>`).join('')}</div></div>
      <div class="panel pad" role="tabpanel" aria-labelledby="t-${t}">${t === 'typer' ? typer() : t === 'oketyper' ? oketyper() : `${inputs[t]()}<div id="res" class="panel" style="padding:0">${result()}</div>
        <p><small>m = maske, ${up ? 'øk 1 H og øk 1 V = økning som heller mot høyre og venstre, se Typer' : '2 r sm = 2 rett sammen'}. «Strikk» betyr å følge mønsteret du har.</small></p>`}</div>`;
  }

  /* ---------- Dialoger ---------- */

  let onSubmit = null;
  function dialog(title, body, submit, okText = 'Lagre', extra = '') {
    onSubmit = submit;
    $('#dlg').innerHTML = `<form method="dialog"><h2 id="dlg-title">${title}</h2>${body}<div class="end">${extra}<button type="button" class="btn" data-do="close">${submit ? 'Avbryt' : 'Lukk'}</button>${submit ? `<button class="btn main">${okText}</button>` : ''}</div></form>`;
    if (!$('#dlg').open) $('#dlg').showModal();
    $('#dlg').scrollTop = 0;
  }
  const close = () => $('#dlg').close();
  const inp = (id, label, value, attrs = '') => `<label class="f">${label}<input id="${id}" name="${id}" autocomplete="off" value="${esc(value)}" ${attrs}></label>`;
  const NUM = 'inputmode="numeric" maxlength="5"';

  function projectDialog(p) {
    const isNew = !p;
    p = p || newProject('', Object.keys(YARNS)[S.projects.length % 6]);
    dialog(isNew ? 'Nytt prosjekt' : 'Endre prosjekt', `${inp('p-name', 'Navn', p.name, 'maxlength="60" placeholder="For eksempel Selbuvotter"')}
      <fieldset class="seg sw"><legend>Garnfarge</legend>${Object.entries(YARNS).map(([k, n]) => `<label data-yarn="${k}"><input type="radio" name="p-yarn" value="${k}" aria-label="${n}" ${k === p.yarn ? 'checked' : ''}><span></span></label>`).join('')}</fieldset>
      <fieldset class="seg"><legend>Hva strikker du?</legend>${Object.entries(TYPES).map(([k, [n]]) => `<label><input type="radio" name="p-type" value="${k}" ${k === p.type ? 'checked' : ''}><span>${n}</span></label>`).join('')}</fieldset>
      <fieldset class="seg"><legend>Hva teller du?</legend><label><input type="radio" name="p-flat" value="" ${p.flat ? '' : 'checked'}><span>Omganger, strikker rundt</span></label><label><input type="radio" name="p-flat" value="1" ${p.flat ? 'checked' : ''}><span>Pinner, fram og tilbake</span></label></fieldset>
      ${inp('p-goal', 'Mål, hvis du har et', p.goal || '', NUM)}<label class="f">Notater<textarea id="p-note" name="p-note" maxlength="5000" placeholder="Størrelse, endringer, tips til neste gang">${esc(p.note)}</textarea></label>
      <details ${p.garn || p.pinner || p.fastM || p.fastO ? 'open' : ''}><summary>Garn, pinner og strikkefasthet</summary><div class="grid" style="margin-top:10px">${inp('p-garn', 'Garn', p.garn, 'maxlength="120"')}${inp('p-pinner', 'Pinner', p.pinner, 'maxlength="60" placeholder="4 mm rundpinne"')}
        ${inp('p-fastM', 'Masker på 10 cm', p.fastM, 'inputmode="decimal" maxlength="6"')}${inp('p-fastO', 'Omganger på 10 cm', p.fastO, 'inputmode="decimal" maxlength="6"')}</div></details>
      ${isNew ? '<label class="f">Prosjektbilde, hvis du vil<input id="p-photo" type="file" accept="image/*"></label><p id="b-msg" role="alert"></p>' : p.photo ? '<fieldset class="seg"><legend>Prosjektbilde</legend><label><input type="radio" name="p-keep" value="1" checked><span>Behold</span></label><label><input type="radio" name="p-keep" value=""><span>Fjern</span></label></fieldset>' : ''}
      ${isNew ? '' : `<fieldset class="seg"><legend>Status</legend><label><input type="radio" name="p-done" value="" ${p.done ? '' : 'checked'}><span>På pinnene</span></label><label><input type="radio" name="p-done" value="1" ${p.done ? 'checked' : ''}><span>Ferdig, i arkivet</span></label></fieldset>`}`,
    async (d) => {
      const file = $('#p-photo')?.files[0];
      if (file) {
        try { p.photo = await savePhoto(file); } catch { $('#b-msg').textContent = 'Fikk ikke brukt bildet. Prøv et JPG- eller PNG-bilde.'; return false; }
      } else if (d.has('p-keep') && !d.get('p-keep')) p.photo = '';
      Object.assign(p, { name: d.get('p-name').trim() || 'Uten navn', yarn: d.get('p-yarn'), type: d.get('p-type'), done: !!d.get('p-done'), flat: !!d.get('p-flat'), goal: int(d.get('p-goal'), 0, 99999, 0), note: d.get('p-note'), garn: d.get('p-garn').trim(), pinner: d.get('p-pinner').trim(), fastM: d.get('p-fastM').trim(), fastO: d.get('p-fastO').trim() });
      for (const k of ['form', 'okeform']) if (!p.guide[k].gauge) p.guide[k].gauge = p.fastO;
      if (!toolsOf(p).includes(p.guide.tab)) p.guide.tab = 'jevn';
      if (isNew) { S.projects.push(p); S.active = p.id; go('teller'); }
    }, isNew ? 'Lag prosjekt' : 'Lagre', isNew ? '' : `<button type="button" class="btn del" data-do="delproject" data-id="${esc(p.id)}">Slett</button>`);
  }

  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const PAT_MAX = 80e6;
  function patternDialog(p) {
    dialog('Legg til oppskrift', `<label class="f">Lim inn lenke<input id="o-url" name="o-url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" maxlength="2000" placeholder="https://"></label>
      <label class="f">Eller velg PDF eller bilde<input id="o-file" type="file" accept="application/pdf,.pdf,image/*"></label>
      ${inp('o-name', 'Navn, hvis du vil', '', 'maxlength="120"')}<p><small>Filer lagres bare på denne enheten.</small></p><p id="b-msg" role="alert"></p>`,
    async (d) => {
      const say = (t) => { $('#b-msg').textContent = t; return false; };
      const file = $('#o-file').files[0], name = d.get('o-name').trim();
      if (!file && !d.get('o-url').trim()) return say('Lim inn en lenke eller velg en fil.');
      const url = cleanUrl(d.get('o-url'));
      if (d.get('o-url').trim() && !url) return say('Lenken ser ikke riktig ut. Kopier hele adressen fra nettleseren.');
      const add = [];
      if (url) add.push({ id: uid(), kind: 'lenke', name: (!file && name) || new URL(url).hostname.replace(/^www\./, ''), url });
      if (file) {
        const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        if (!pdf && !file.type.startsWith('image/')) return say('Velg en PDF eller et bilde.');
        if (file.size > PAT_MAX) return say('Filen er over 80 MB. Bruk heller en lenke.');
        const id = uid();
        try {
          await putFile({ id, name: file.name, type: pdf ? 'application/pdf' : file.type, data: await file.arrayBuffer() });
        } catch { return say('Fikk ikke lagret filen. Det kan være for lite plass på enheten.'); }
        add.push({ id, kind: 'fil', name: name || file.name.replace(/\.pdf$/i, ''), url: '' });
      }
      // Tilstanden kan være lest inn på nytt mens filen ble lagret, så finn prosjektet igjen.
      S.projects.find((x) => x.id === p.id)?.patterns.push(...add);
    }, 'Legg til');
  }

  function itemDialog(i) {
    const p = cur(), w = words(p), isNew = !i;
    i = i || { id: uid(), type: 'rapport', name: '', every: 8, from: p.count + 1, times: 0, count: 0 };
    const types = [['rapport', 'Rapport'], ['minne', 'Påminnelse'], ['teller', 'Egen teller']];
    dialog(isNew ? 'Legg til' : 'Endre', `${isNew ? `<fieldset class="seg"><legend>Hva trenger du?</legend>${types.map(([v, t]) => `<label><input type="radio" name="i-type" value="${v}" ${v === i.type ? 'checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>` : ''}
      <p id="i-help"></p>${inp('i-name', 'Navn', i.name, 'maxlength="80"')}
      <div class="grid" id="i-rep">${inp('i-every', `Hver (${w.many})`, i.every, NUM)}${inp('i-from', `Første ${w.one}`, i.from, NUM)}${inp('i-times', 'Antall ganger, tomt for alltid', i.times || '', NUM)}</div>`,
    (d) => {
      const type = isNew ? d.get('i-type') : i.type;
      Object.assign(i, {
        type, name: d.get('i-name').trim() || types.find((t) => t[0] === type)[1],
        every: int(d.get('i-every'), 1, 9999, 1), from: int(d.get('i-from'), 1, 99999, 1), times: int(d.get('i-times'), 0, 9999, 0),
      });
      if (isNew) p.items.push(i);
    }, isNew ? 'Legg til' : 'Lagre', isNew ? '' : `<button type="button" class="btn del" data-do="delitem" data-id="${esc(i.id)}">Slett</button>`);
    const sync = () => {
      const t = isNew ? $('[name=i-type]:checked').value : i.type;
      $('#i-rep').hidden = t === 'teller';
      $('#i-rep').style.display = t === 'teller' ? 'none' : '';
      $('#i-help').textContent = { rapport: `Viser hvor du er i mønsteret, for eksempel ${w.one} 3 av 8. Følger hovedtelleren.`, minne: `Sier fra når noe skal gjøres, for eksempel flette hver 6. ${w.one}. Følger hovedtelleren.`, teller: 'Telles for hånd, for eksempel ermer eller fletter.' }[t];
      $('#i-name').placeholder = { rapport: 'Mønsterrapport', minne: 'Flett 3 over 3', teller: 'Fletter' }[t];
    };
    $('#dlg').querySelectorAll('[name=i-type]').forEach((e) => e.addEventListener('change', sync));
    sync();
  }

  const backupText = () => JSON.stringify(S);
  async function backupFile() {
    const out = [];
    const add = async (f) => {
      if (!f) return;
      const url = await new Promise((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = no; rd.readAsDataURL(new Blob([f.data])); });
      out.push({ id: f.id, name: f.name || '', type: f.type, base64: url.slice(url.indexOf(',') + 1) });
    };
    for (const p of [...S.projects, ...S.trash.map((t) => t.project || { patterns: t.pattern ? [t.pattern] : [] })]) {
      if (p.photo) await add(await getSafe(p.photo));
      for (const x of p.patterns) if (x.kind === 'fil') await add(await getFile(x.id));
    }
    return new Blob([JSON.stringify({ ...S, files: out })], { type: 'application/json' });
  }
  async function putBackupFiles(list) {
    for (const f of Array.isArray(list) ? list : []) {
      if (typeof f?.base64 !== 'string' || !f.id || !/^(application\/pdf|image\/[\w.+-]+)$/.test(f.type)) continue;
      const id = str(f.id, 40);
      const put = id.startsWith('foto-') ? putSafe : putFile;
      await put({ id, name: str(f.name, 200) || 'oppskrift.pdf', type: f.type, data: Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)).buffer });
      photos.delete(id);
      thumbs.delete(id);
    }
  }
  let picked = '';
  function backupDialog() {
    picked = '';
    dialog('Sikkerhetskopi', `<p>Alt ligger bare på denne enheten. Lagre en kopi hvis du skal bytte telefon. Filen tar med PDF-er og bilder, teksten gjør det ikke.</p><p id="b-safe"></p>
      <div class="rowx"><button type="button" class="btn main" data-do="savefile">Lagre fil</button><button type="button" class="btn" data-do="copy">Kopier som tekst</button></div>
      <label class="f">Hent inn fra fil<input id="b-file" type="file" accept="application/json,.json,.txt"></label>
      <label class="f">Eller lim inn teksten her<textarea id="b-text" name="b-text"></textarea></label><p id="b-msg" role="alert"></p><div id="b-auto"></div>`, null, '',
    '<button type="button" class="btn" data-do="restore">Hent inn</button>');
    $('#b-file').addEventListener('change', async (e) => { picked = (await e.target.files[0]?.text()) ?? ''; });
    navigator.storage?.persisted?.().then((on) => {
      if ($('#b-safe')) $('#b-safe').textContent = on ? 'Telefonen har lovet å ikke rydde bort dataene.' : 'Nettleseren kan rydde bort dataene hvis telefonen blir full. Installer appen for bedre beskyttelse.';
    }).catch(() => {});
    copies().then((list) => {
      if (!list.length || !$('#b-auto')) return;
      $('#b-auto').innerHTML = `<h2>Automatiske kopier</h2><p>Lages når appen får ny versjon, og ellers hver dag du bruker den.</p>${list.map((c) => {
        const n = clean(JSON.parse(c.text)).projects.length;
        return `<div class="pat"><span>${when(c.at)}<br><small>${n} ${n === 1 ? 'prosjekt' : 'prosjekter'}</small></span><button type="button" class="btn" data-do="recover" data-id="${esc(c.id)}">Hent</button></div>`;
      }).join('')}`;
    }).catch(() => {});
  }

  /* ---------- Skjermlås ---------- */

  let lock = null;
  async function awake() {
    if (!wakeOk) return;
    if (!S.awake) { await lock?.release().catch(() => {}); lock = null; return; }
    if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      if (!S.awake) { await lock.release(); lock = null; }
    } catch {
      lock = null;
      return false;
    }
  }
  document.addEventListener('visibilitychange', awake);

  /* ---------- Hendelser ---------- */

  const byId = (id) => S.projects.find((p) => p.id === id) || cur();
  // Bytter skjermbilde slik at tilbakeknappen på telefonen går til forrige.
  function go(view) {
    if (view !== S.view) try { history.pushState({ view }, '', `#${view}`); } catch { /* ikke tillatt i forhåndsvisning */ }
    S.view = view;
    scrollTo(0, 0);
  }
  addEventListener('popstate', (e) => {
    if ($('#dlg').open) close();
    if (e.state?.view) { S.view = e.state.view; save(); render(); }
  });

  const actions = {
    view: (b) => { go(b.dataset.v); },
    tab: (b) => { cur().guide.tab = b.dataset.v; },
    plus: () => { count(1); return false; },
    minus: () => { count(-1); return false; },
    sub: (b) => { const i = cur().items.find((x) => x.id === b.dataset.id); i.count = Math.max(0, i.count + Number(b.dataset.by)); },
    reset: () => { change('Telleren er nullstilt', () => { const p = cur(); if (p.plan) p.plan = null; p.count = 0; }); return false; },
    set: () => {
      const p = cur();
      dialog('Sett tall', inp('s-n', `${words(p).many[0].toUpperCase() + words(p).many.slice(1)} ferdig`, p.count, NUM), (d) => { p.count = int(d.get('s-n'), 0, 99999, p.count); });
      $('#s-n').select();
      return false;
    },
    undo: () => {
      if (!undoState) return false;
      S = clean(JSON.parse(undoState));
      dropUndo();
    },
    awake: () => {
      S.awake = !S.awake;
      awake().then((ok) => { if (ok === false) { S.awake = false; save(); render(); toast('Enheten lot oss ikke holde skjermen på. Strømsparing kan være grunnen.'); } });
    },
    edit: (b) => { projectDialog(byId(b.dataset.p)); return false; },
    archive: (b) => { const p = byId(b.dataset.p); change(p.done ? 'Tilbake i oversikten' : 'Flyttet til arkivet', () => { p.done = !p.done; }); return false; },
    trash: () => { trashDialog(); return false; },
    untrash: (b) => {
      const t = S.trash.find((x) => x.id === b.dataset.id);
      if (!t) return false;
      close();
      const home = t.kind === 'oppskrift' && (S.projects.find((p) => p.id === t.from) || cur());
      change(home ? `Oppskriften er tilbake i «${home.name}»` : `«${t.project.name}» er hentet tilbake`, () => {
        S.trash = S.trash.filter((x) => x !== t);
        if (home) home.patterns.push(t.pattern); else S.projects.push(t.project);
      });
      return false;
    },
    snooze: () => { S.snooze = Date.now() + 7 * DAY; },
    photo: (b) => { pickPhoto(b.dataset.p); return false; },
    pattern: (b) => { patternDialog(byId(b.dataset.p)); return false; },
    delpattern: (b) => { const has = (p) => p.patterns.some((x) => x.id === b.dataset.id); change('Oppskriften ligger i papirkurven', () => { const p = S.projects.find(has); if (!p) return; throwAway({ kind: 'oppskrift', pattern: p.patterns.find((x) => x.id === b.dataset.id), from: p.id, fromName: p.name }); p.patterns = p.patterns.filter((x) => x.id !== b.dataset.id); }); return false; },
    file: (b) => { openFile(b.dataset.id, b.dataset.how); return false; },
    newproject: () => { projectDialog(); return false; },
    open: (b) => { S.active = b.dataset.id; cur().used = Date.now(); go('teller'); },
    delproject: (b) => {
      const p = byId(b.dataset.id);
      close();
      change(`«${p.name}» ligger i papirkurven`, () => { throwAway({ kind: 'prosjekt', project: p }); S = clean({ ...S, projects: S.projects.filter((x) => x !== p) }); });
      return false;
    },
    item: (b) => { itemDialog(cur().items.find((i) => i.id === b.dataset.id)); return false; },
    delitem: (b) => { const p = cur(); close(); change('Slettet', () => { p.items = p.items.filter((i) => i.id !== b.dataset.id); }); return false; },
    suggest: (b) => { cur().guide[cur().guide.tab].end = b.dataset.v; },
    follow: () => {
      if (!offer) return false;
      const plan = offer;
      change('Planen er lagt i telleren', () => {
        const p = cur();
        p.plan = { title: plan.title, at: p.count, start: 1, rounds: plan.rounds };
        go('teller');
      });
      return false;
    },
    plan: () => {
      const p = cur();
      const k = p.count - p.plan.at + p.plan.start - 1;
      dialog(esc(p.plan.title), `<p>Startet etter ${words(p).one} ${p.plan.at}.</p>${planList(p.plan.rounds, words(p), k)}`, null, '', '<button type="button" class="btn del" data-do="delplan">Fjern planen</button>');
      $('#dlg [aria-current]')?.scrollIntoView({ block: 'center' });
      return false;
    },
    delplan: () => { close(); change('Planen er fjernet', () => { cur().plan = null; }); return false; },
    backup: () => { backupDialog(); return false; },
    savefile: () => {
      backupFile().then((f) => { download(f, 'maskevenn-kopi.json'); S.backupAt = Date.now(); save(); render(); }, () => toast('Fikk ikke lest PDF-ene og bildene, så kopien ble ikke laget.'));
      return false;
    },
    copy: () => {
      const done = (t) => { $('#b-msg').textContent = t; };
      Promise.resolve().then(() => navigator.clipboard.writeText(backupText())).then(() => done('Kopiert. Lim den inn et trygt sted.'), () => { $('#b-text').value = backupText(); $('#b-text').select(); done('Marker og kopier teksten i feltet.'); });
      return false;
    },
    recover: (b) => {
      Promise.all([getSafe(b.dataset.id), takeCopy(JSON.stringify(S), true)]).then(([c]) => {
        close();
        change(`Hentet kopien fra ${when(c.at)}`, () => { S = clean(JSON.parse(c.text)); });
      }).catch(() => { $('#b-msg').textContent = 'Fikk ikke hentet kopien. Ingenting er endret.'; });
      return false;
    },
    restore: () => {
      let raw;
      try { raw = JSON.parse(picked || $('#b-text').value); } catch { raw = null; }
      if (!Array.isArray(raw?.projects) || !raw.projects.length) { $('#b-msg').textContent = 'Dette ser ikke ut som en kopi fra Maskevenn. Ingenting er endret.'; return false; }
      takeCopy(JSON.stringify(S), true).then(() => putBackupFiles(raw.files)).then(() => {
        close();
        change('Kopien er hentet inn og erstatter det du hadde', () => { S = clean(raw); });
      }, () => { $('#b-msg').textContent = 'Fikk ikke lagret PDF-ene. Ingenting er endret.'; });
      return false;
    },
    reload: () => { location.reload(); return false; },
    close: () => { close(); return false; },
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]');
    if (!b || actions[b.dataset.do](b) === false) return;
    if (b.dataset.do !== 'undo') dropUndo();
    save();
    render();
  });
  let busy = false;
  $('#dlg').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit || busy) return;
    busy = true;
    const ok = await Promise.resolve(onSubmit(new FormData(e.target))).finally(() => { busy = false; });
    if (ok === false) return;
    dropUndo();
    close();
    save();
    render();
  });
  document.addEventListener('input', (e) => {
    const { g, f, t, here } = e.target.dataset;
    if (here !== undefined) { cur().her = e.target.value; dropUndo(); save(); return; }
    if (t) { S.fasthet[t] = e.target.value; dropUndo(); save(); $('#res').innerHTML = gaugeResult(); return; }
    if (!g) return;
    dropUndo();
    const radio = e.target.type === 'radio';
    const old = cur().guide[g][f];
    cur().guide[g][f] = typeof old === 'boolean' ? e.target.value === 'true' : e.target.value;
    const form = cur().guide[g];
    if (f === 'cm' || f === 'gauge') {
      const r = Math.round((num(form.cm) * num(form.gauge)) / 10);
      if (r > 0) { form.len = String(r); $(`#g-${g}-len`).value = form.len; }
    }
    if (g === 'okejevn' && f === 'mode' && old !== form.mode) {
      const v = form.mode === 'til' ? num(form.sts) + num(form.inc) : num(form.inc) - num(form.sts);
      if (v > 0) form.inc = String(v);
    }
    if (g === 'jevn' && f === 'mode' && old !== cur().guide.jevn.mode) {
      const v = num(cur().guide.jevn.sts) - num(cur().guide.jevn.dec);
      if (v > 0) cur().guide.jevn.dec = String(v);
    }
    save();
    if (radio) render();
    else $('#res').innerHTML = result();
  });
  // Samme app åpen i to faner: ta inn det den andre fanen lagret.
  addEventListener('storage', (e) => { if (e.key === KEY && e.newValue && !$('#dlg').open) { S = load(); render(); } });

  function render() {
    const focus = document.activeElement;
    const key = focus?.closest?.('#app') && (focus.id ? `#${CSS.escape(focus.id)}` : focus.dataset.do && `[data-do="${focus.dataset.do}"]${focus.dataset.id ? `[data-id="${CSS.escape(focus.dataset.id)}"]` : ''}${focus.dataset.p ? `[data-p="${CSS.escape(focus.dataset.p)}"]` : ''}${focus.dataset.by ? `[data-by="${focus.dataset.by}"]` : ''}`);
    document.documentElement.dataset.yarn = cur().yarn;
    $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--yarn').trim();
    $('#app').innerHTML = { prosjekter: oversikt, teller: tellerView, felle: felleView, arkiv: arkivView, fasthet: fasthetView }[S.view]();
    for (const v of ['prosjekter', 'teller', 'felle']) $(`#nav-${v}`).toggleAttribute('aria-current', S.view === v || (v === 'prosjekter' && ['arkiv', 'fasthet'].includes(S.view)));
    showPhotos();
    if (S.projects.some((p) => p.patterns.some((x) => x.kind === 'fil' && !thumbs.has(x.id)))) makeThumbs();
    if (key) $(`#app ${key}`)?.focus({ preventScroll: true });
  }

  render();
  try { history.replaceState({ view: S.view }, '', `#${S.view}`); } catch { /* ikke tillatt i forhåndsvisning */ }
  awake();
  protect().catch(() => {}).then(() => { emptyOldTrash(); return tidyFiles(); }).catch(() => {});
  // Be om at nettleseren ikke rydder bort tallene, og gjør appen klar til bruk uten nett.
  try {
    navigator.storage?.persist?.().catch(() => {});
    const sw = navigator.serviceWorker;
    // Ny versjon tar over i bakgrunnen. Tilby omstart, men la brukeren velge når.
    if (sw?.controller) sw.addEventListener('controllerchange', () => toast('Ny versjon er klar.', '', '<button data-do="reload">Oppdater</button>'), { once: true });
    sw?.register('sw.js').catch(() => {});
  } catch { /* Appen virker uten, for eksempel i en forhåndsvisning. */ }
}
