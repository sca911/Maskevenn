'use strict';
{
  const KEY = 'maskevenn';
  const APP = 'maskevenn-dev'; // utrullingen setter inn versjonen
  const { YARNS, TYPES, uid, int, str, newProject, cleanUrl, clean } = Lager;
  const toolsOf = (p) => [...TYPES[p.type][1], 'typer', 'oketyper'];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  // Skriver kortformen i planene helt ut: «[strikk 6, 2 r sm] × 12» blir «Strikk 6, strikk 2 sammen. Gjør dette 12 ganger.» Hver bolk får sin egen linje.
  const plain = (t) => String(t).replace(/\[([^\]]+)\] × (\d+)/g, '|$1. Gjør dette $2 ganger.|').split('|')
    .map((x) => x.replace(/^,? */, '').replace(/,? *$/, '')).filter(Boolean)
    .map((x) => (x[0].toUpperCase() + x.slice(1)).replace(/([^.:])$/, '$1.')).join('\n')
    .replace(/^2 r sm|([.:]\s)2 r sm/gi, (m, a = '') => `${a}Strikk 2 sammen`).replace(/2 r sm/g, 'strikk 2 sammen')
    .replace(/(\d) m (før|gjenstår)/g, (m, n, w) => `${n} ${n === '1' ? 'maske' : 'masker'} ${w}`).replace(/\b1 r\b/g, '1 rett').replace(/: S/g, ': s');
  // Som esc, men holder tallet sammen med ordet foran.
  const knitText = (t) => esc(t).replace(/øk 1( [HV]\b)?/g, (m) => m.replace(/ /g, '&nbsp;')).replace(/(strikk|dette) (\d+)/gi, '$1&nbsp;$2').replace(/\n/g, '<br>');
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
    diskSoon();
  }
  let S = load();
  const cur = () => S.projects.find((p) => p.id === S.active);
  const words = (p) => (p.flat ? { one: 'pinne', many: 'pinner', the: 'pinnen' } : { one: 'omgang', many: 'omganger', the: 'omgangen' });
  // Det som ble skrevet i det gamle feltet «Her er jeg i oppskriften», hører nå til notatene.
  const notes = (p) => [p.note, p.her].filter(Boolean).join('\n');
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
  async function openPdf(data) {
    pdfLib ??= import('./pdfjs/pdf.js').catch((e) => { pdfLib = null; throw e; });
    const lib = await pdfLib;
    lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.js', document.baseURI).href;
    return lib.getDocument({ data: data.slice(0), wasmUrl: new URL('pdfjs/', document.baseURI).href });
  }
  async function drawPage(doc, nr, width, maxH) {
    const page = await doc.getPage(nr);
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.min(maxH, Math.round(viewport.height));
    await page.render({ canvas, viewport, background: '#fff' }).promise;
    return canvas;
  }
  async function pdfPage(data) {
    const job = await openPdf(data);
    try { return await drawPage(await job.promise, 1, 240, 480); } finally { job.destroy(); }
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
  const savePhoto = async (file) => storePhoto(await picture(await file.arrayBuffer(), file.type, 1200, 1800));
  async function storePhoto(canvas) {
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
  // Henter bildet bak en lenke. Går lenken til en side, brukes bildet siden selv oppgir. Se bilde.php.
  const PHOTO_ERR = {
    lenke: 'Lenken ser ikke riktig ut. Kopier hele adressen fra nettleseren.',
    'ingen-bilder': 'Fant ikke noe bilde på den siden. Lagre bildet på telefonen og velg det her, eller lim inn lenken til selve bildet.',
    'svarer-ikke': 'Nettstedet slapp oss ikke til. Lagre bildet på telefonen og velg det her.',
    stort: 'Bildet er for stort. Velg et mindre.',
    nett: 'Fikk ikke kontakt. Sjekk nettet og prøv igjen, eller velg et bilde fra telefonen.',
    bilde: 'Fikk ikke brukt bildet. Prøv et JPG- eller PNG-bilde.',
  };
  async function webPhoto(url) {
    let why = 'nett';
    try {
      const a = await fetch('bilde.php', { method: 'POST', headers: { 'X-Maskevenn': '1' }, body: url });
      if (a.ok && /^image\//.test(a.headers.get('content-type'))) return await a.blob();
      why = (await a.json()).feil || why;
    } catch { /* Uten nett eller uten PHP på serveren. */ }
    // Noen nettsteder lar nettleseren hente bildet direkte.
    try {
      const a = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (a.ok && /^image\//.test(a.headers.get('content-type'))) return await a.blob();
    } catch { /* Stengt for andre nettsteder, det vanlige. */ }
    throw new Error(why);
  }
  const photoFields = (url = '', lim = 'Lim') => `<label class="f">${lim} inn lenke til et bilde eller en side<input id="f-url" name="f-url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" maxlength="2000" placeholder="https://" value="${esc(url)}"></label>
      <label class="f">Eller velg et bilde<input id="f-file" type="file" accept="image/*"></label>`;
  // Lagrer bildet fra skjemaet og gir id-en, tom tekst når ingenting er valgt. Ved feil står grunnen i skjemaet.
  async function photoFromForm() {
    const file = $('#f-file').files[0], text = $('#f-url').value.trim(), msg = $('#b-msg');
    if (!file && !text) return '';
    try {
      const url = file ? '' : cleanUrl(text);
      if (!file && !url) throw new Error('lenke');
      msg.textContent = file ? '' : 'Henter bildet …';
      const got = file || await webPhoto(url);
      return await savePhoto(got).catch(() => { throw new Error('bilde'); });
    } catch (e) {
      msg.textContent = PHOTO_ERR[e.message] || PHOTO_ERR.nett;
      return null;
    }
  }
  /* Prosjektbilde fra oppskriften: bla i sidene, velg én, og flytt utsnittet. */
  const pdfJobs = new Set();
  let crop = null;
  const closePdf = () => { pdfJobs.forEach((job) => job.destroy()); pdfJobs.clear(); };
  function setPhoto(id, photo) {
    const p = S.projects.find((x) => x.id === id); // tilstanden kan være lest inn på nytt imens
    if (p) p.photo = photo;
  }
  // Fyller boksen med små bilder av sidene. Beskjeder står i avsnittet rett foran boksen.
  async function fillPages(box, p, x, root) {
    const msg = box.previousElementSibling, here = () => box.isConnected;
    const say = (t) => { if (here()) { msg.textContent = t; box.hidden = !!t; } };
    let f = null;
    try { f = await getFile(x.id); } catch { /* meldes under */ }
    if (!here()) return 0;
    if (!f) { say('Filen ligger ikke på denne enheten. Last den opp på nytt.'); return 0; }
    try {
      let count = 1, draw = (nr, width, maxH) => picture(f.data, f.type, width, maxH);
      if (f.type === 'application/pdf') {
        const job = await openPdf(f.data);
        if (!here()) { job.destroy(); return 0; }
        pdfJobs.add(job);
        const doc = await job.promise;
        if (!here()) return 0;
        count = doc.numPages;
        draw = (nr, width, maxH) => drawPage(doc, nr, width, maxH);
      }
      box.innerHTML = Array.from({ length: count }, (_, i) => `<button type="button" class="page" data-n="${i + 1}" aria-label="Side ${i + 1}"><span class="sheet"></span>${count > 1 ? `Side ${i + 1}` : ''}</button>`).join('');
      // Sidene tegnes én om gangen, og først når de er på vei inn på skjermen.
      let queue = Promise.resolve();
      const seen = new IntersectionObserver((list) => list.filter((e) => e.isIntersecting).forEach(({ target }) => {
        seen.unobserve(target);
        queue = queue.then(async () => { if (here()) target.firstChild.append(await draw(Number(target.dataset.n), 240, 480)); }).catch(() => {});
      }), { root, rootMargin: '300px' });
      box.querySelectorAll('.page').forEach((b) => seen.observe(b));
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('.page');
        if (!b || box.dataset.busy) return;
        box.dataset.busy = '1';
        try {
          const big = await draw(Number(b.dataset.n), 1200, 6000);
          if (here()) cropDialog(p.id, big);
        } catch { delete box.dataset.busy; if (here()) msg.textContent = 'Fikk ikke tegnet siden. Prøv en annen.'; }
      });
      return count;
    } catch { say('Fikk ikke åpnet oppskriften. Sjekk nettet og prøv igjen.'); return 0; }
  }
  function pagesDialog(p, x, title = 'Velg en side', text = '', closeText = 'Lukk') {
    closePdf();
    dialog(title, `${text ? `<p>${text}</p>` : ''}<p class="pmsg" role="status"></p><div class="pages" id="pages"></div>`, null, '', '', closeText);
    fillPages($('#pages'), p, x, $('#dlg'));
  }
  // Spør rett etter at en oppskrift er lagt inn. Bildet prosjektet har fra før, byttes bare hvis man velger et nytt.
  function askPhoto(p, x) {
    if (x.kind === 'fil') {
      pagesDialog(p, x, p.photo ? 'Vil du bytte prosjektbilde?' : 'Vil du ha et prosjektbilde?',
        p.photo ? 'Trykk på siden du vil bruke. Hopper du over, beholder du bildet du har.' : 'Trykk på siden du vil bruke fra oppskriften.', 'Hopp over');
    } else if (!p.photo) {
      dialog('Vil du ha et prosjektbilde?', '<p>Appen kan hente bildet fra siden du la inn.</p><p id="b-msg" role="alert"></p>', async () => {
        const msg = $('#b-msg');
        msg.textContent = 'Henter bildet …';
        try {
          const got = await webPhoto(x.url);
          const photo = await savePhoto(got).catch(() => { throw new Error('bilde'); });
          if (!msg.isConnected) return false; // hoppet over imens
          setPhoto(p.id, photo);
        } catch (e) { msg.textContent = PHOTO_ERR[e.message] || PHOTO_ERR.nett; return false; }
      }, 'Hent bildet', '', 'Hopp over');
    }
  }
  function cropDialog(id, canvas) {
    closePdf();
    crop = canvas;
    dialog('Velg utsnitt', '<p>Dra siden opp eller ned til bildet ditt vises i rammen.</p><div class="crop" id="crop" tabindex="0" role="group" aria-label="Utsnitt av siden"></div><p id="b-msg" role="alert"></p>', async () => {
      const box = $('#crop'), scale = crop.width / box.clientWidth, part = document.createElement('canvas');
      part.width = crop.width;
      part.height = Math.min(crop.height, Math.round(box.clientHeight * scale));
      part.getContext('2d').drawImage(crop, 0, -Math.min(Math.round(box.scrollTop * scale), crop.height - part.height));
      try { setPhoto(id, await storePhoto(part)); } catch { $('#b-msg').textContent = 'Fikk ikke lagret bildet. Det kan være for lite plass på enheten.'; return false; }
    }, 'Bruk bildet');
    $('#crop').append(canvas);
  }
  function photoDialog(p) {
    closePdf();
    const files = p.patterns.filter((x) => x.kind === 'fil');
    const own = files.map((x) => `<section class="own"><h3>Velg en side fra «${esc(x.name)}»</h3><p class="pmsg" role="status"></p><div class="pages strip" data-strip="${esc(x.id)}"></div><button type="button" class="btn" data-do="pages" data-p="${esc(p.id)}" data-id="${esc(x.id)}" hidden>Se alle sidene</button></section>`).join('');
    const page = p.photo ? '' : p.patterns.find((x) => x.kind === 'lenke')?.url || '';
    dialog('Prosjektbilde', `${own}${photoFields(page, own ? 'Eller lim' : 'Lim')}<p><small>${page ? 'Lenken til oppskriften er fylt inn. ' : ''}Bildet lagres på denne enheten, så det blir værende selv om siden forsvinner.</small></p><p id="b-msg" role="alert"></p>`, async () => {
      const photo = await photoFromForm();
      if (photo === '') $('#b-msg').textContent = 'Lim inn en lenke eller velg et bilde.';
      if (!photo) return false;
      setPhoto(p.id, photo);
    }, 'Bruk bildet', p.photo ? `<button type="button" class="btn del" data-do="delphoto" data-p="${esc(p.id)}">Fjern bildet</button>` : '');
    files.forEach(async (x) => {
      const box = $(`[data-strip="${CSS.escape(x.id)}"]`);
      if (await fillPages(box, p, x, box) > 3) box.nextElementSibling.hidden = false;
    });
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
  // En nettside kan ikke be Android åpne en fil i en bestemt app. Derfor leses oppskriften her,
  // og den kan deles eller lastes ned for den som vil bruke en annen app.
  async function openFile(id, how) {
    if (how === 'les') { readDialog(id); return; }
    let f;
    try { f = await getFile(id); } catch { f = null; }
    if (!f) { close(); toast('Filen ligger ikke på denne enheten. Last den opp på nytt.'); return; }
    const file = new File([f.data], f.name, { type: f.type });
    if (how === 'del' && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    download(file, f.name);
    if (phone) { close(); toast('Lastet ned. Trykk på varselet fra nettleseren for å åpne den i en annen app.'); }
  }

  /* ---------- Leseren: oppskriften i full skjerm ---------- */

  // Utsnittet man så sist, per fil: siden øverst (n), hvor på den (x og y, som andel av siden) og zoom (z).
  // Andeler gjør at det stemmer også når skjermen snus. Ligger for seg selv, så det ikke rører prosjektene.
  const READ = `${KEY}-lest`;
  const readPlaces = () => { try { return JSON.parse(localStorage.getItem(READ)) || {}; } catch { return {}; } };
  let reading = null; // { id, place } mens leseren er åpen
  function savePlace() {
    if (!reading?.place) return;
    try { localStorage.setItem(READ, JSON.stringify({ ...readPlaces(), [reading.id]: reading.place })); } catch { /* fullt lager, stedet huskes ikke */ }
  }
  // Telefonen kan stenge appen uten varsel når man går ut av den, så stedet lagres i samme øyeblikk.
  addEventListener('pagehide', savePlace);
  document.addEventListener('visibilitychange', savePlace);

  // Gir antall sider, formen på hver side, og en funksjon som tegner et utsnitt av en side i ønsket bredde.
  async function openSheets(f, here) {
    if (f.type !== 'application/pdf') {
      const img = await createImageBitmap(new Blob([f.data], { type: f.type }));
      return {
        shapes: [img.width / img.height],
        max: img.width,
        draw: async (n, width, x, y, canvas) => {
          const k = img.width / width, c = canvas.getContext('2d');
          c.fillStyle = '#fff';
          c.fillRect(0, 0, canvas.width, canvas.height);
          c.drawImage(img, x * k, y * k, canvas.width * k, canvas.height * k, 0, 0, canvas.width, canvas.height);
        },
      };
    }
    const job = await openPdf(f.data);
    if (!here()) { job.destroy(); return null; }
    pdfJobs.add(job);
    const doc = await job.promise, shapes = [];
    for (let n = 1; n <= doc.numPages; n++) { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); shapes.push(v.width / v.height); }
    return {
      shapes,
      max: Infinity,
      draw: async (n, width, x, y, canvas) => {
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width, offsetX: -x, offsetY: -y });
        await page.render({ canvas, viewport, background: '#fff' }).promise;
      },
    };
  }

  const ZOOM_MAX = 6, PAGE_PIXELS = 9e6;
  async function readDialog(id) {
    closePdf();
    const x = S.projects.flatMap((p) => p.patterns).find((y) => y.id === id);
    if (!x) return;
    const tool = (act, name, d) => `<button type="button" class="round" data-read="${act}" aria-label="${name}">${icon(d)}</button>`;
    dialog(esc(x.name), `<p class="pmsg" role="status">Åpner oppskriften …</p><div class="read" id="read" tabindex="0"><div class="sheets"></div></div>`, null);
    $('#dlg').classList.add('full');
    $('#dlg .end').innerHTML = `<button type="button" class="btn" data-do="close">Lukk</button><output class="grow" id="read-at"></output>${tool('ut', 'Mindre', 'M5 12H19')}${tool('inn', 'Større', 'M12 5V19M5 12H19')}<button type="button" class="btn" data-do="file" data-how="del" data-id="${esc(id)}">Del</button>`;
    const box = $('#read'), sheets = box.firstChild, msg = box.previousElementSibling, here = () => box.isConnected;
    let f = null, pages = null;
    try { f = await getFile(id); } catch { /* meldes under */ }
    if (!here()) return;
    if (!f) { msg.textContent = 'Filen ligger ikke på denne enheten. Last den opp på nytt.'; return; }
    try { pages = await openSheets(f, here); } catch { if (here()) msg.textContent = 'Fikk ikke åpnet oppskriften. Prøv «Del» for å bruke en annen app.'; }
    if (!pages || !here()) return;
    msg.textContent = '';
    const total = pages.shapes.length;
    sheets.innerHTML = pages.shapes.map((v, i) => `<div class="leaf" data-n="${i + 1}" role="img" aria-label="Side ${i + 1} av ${total}" style="aspect-ratio:${v.toFixed(5)}"></div>`).join('');
    const leaves = [...sheets.children];

    /* Hvor vi er. Et punkt er en side og andeler av den, så det står fast mens størrelsen endres. */
    const limit = (z) => Math.min(ZOOM_MAX, Math.max(1, z || 1));
    const pointAt = (px, py) => {
      const y = box.scrollTop + py;
      const leaf = leaves.findLast((e) => e.offsetTop <= y) || leaves[0];
      return { leaf, x: (box.scrollLeft + px) / sheets.offsetWidth, y: (y - leaf.offsetTop) / leaf.offsetHeight };
    };
    let place, placed = [0, 0], fits = '';
    const frame = () => `${box.clientWidth}x${box.clientHeight}`;
    const move = (z, point, px, py) => {
      place.z = limit(z);
      sheets.style.width = `${place.z * 100}%`;
      box.classList.toggle('free', place.z > 1.02);
      box.scrollTop = point.leaf.offsetTop + point.y * point.leaf.offsetHeight - py;
      box.scrollLeft = point.x * sheets.offsetWidth - px;
    };
    const show = () => {
      const mid = pointAt(0, box.clientHeight / 2);
      $('#read-at').textContent = total > 1 ? `${mid.leaf.dataset.n} av ${total}` : '';
      $('[data-read=ut]').disabled = place.z <= 1;
      $('[data-read=inn]').disabled = place.z >= ZOOM_MAX;
    };
    let saveTimer, sharpTimer;
    const note = () => {
      if (!here() || !box.clientHeight || frame() !== fits) return; // skjermen snus, og restore() er på vei
      const at = pointAt(0, 0);
      Object.assign(place, { n: Number(at.leaf.dataset.n), x: at.x, y: at.y });
      show();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(savePlace, 150);
      clearTimeout(sharpTimer);
      sharpTimer = setTimeout(sharpen, 120);
    };
    // Setter utsnittet tilbake uten å skrive over det, så det tåler at skjermen snus fram og tilbake.
    const restore = () => {
      move(place.z, { leaf: leaves[Math.min(total, place.n) - 1], x: place.x, y: place.y }, 0, 0);
      placed = [box.scrollTop, box.scrollLeft];
      fits = frame();
      show();
      clearTimeout(sharpTimer);
      sharpTimer = setTimeout(sharpen, 120);
    };
    const old = readPlaces()[id] || {};
    place = { n: Math.max(1, Math.round(old.n) || 1), x: Number(old.x) || 0, y: Number(old.y) || 0, z: limit(old.z ?? [1, 1.5, 2, 3][old.zoom]) };
    if (!old.n && old.at) { // lagret av den første utgaven av leseren: andel av hele oppskriften
      sheets.style.width = `${place.z * 100}%`;
      box.scrollTop = old.at * sheets.offsetHeight;
      const at = pointAt(0, 0);
      Object.assign(place, { n: Number(at.leaf.dataset.n), x: at.x, y: at.y });
    }
    reading = { id, place };

    /* Tegning. Hele siden tegnes i passe størrelse, og det man ser på når man har zoomet inn, tegnes skarpt oppå.
       Bare sidene i nærheten er tegnet, ellers ville lange oppskrifter fylt minnet. */
    const near = new Set(), dpr = Math.min(4, devicePixelRatio || 1);
    let queue = Promise.resolve(), round = 0;
    const later = (fn) => { queue = queue.then(() => (here() ? fn() : null)).catch(() => { if (here()) msg.textContent = 'Fikk ikke tegnet alle sidene.'; }); };
    const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
    const base = (leaf) => later(async () => {
      const shape = pages.shapes[leaf.dataset.n - 1];
      const width = Math.round(Math.min(pages.max, Math.sqrt(PAGE_PIXELS * shape), box.clientWidth * dpr * Math.min(2, place.z)));
      if (!near.has(leaf) || Number(leaf.dataset.width) >= width) return;
      const canvas = sheet(width, width / shape);
      await pages.draw(Number(leaf.dataset.n), width, 0, 0, canvas);
      if (!near.has(leaf)) return;
      leaf.querySelector('.whole')?.remove();
      canvas.className = 'whole';
      leaf.prepend(canvas);
      leaf.dataset.width = width;
    });
    function sharpen() {
      const mine = ++round;
      near.forEach(base);
      later(async () => {
        if (mine !== round) return;
        const view = box.getBoundingClientRect(), fresh = new Set();
        for (const leaf of near) {
          const r = leaf.getBoundingClientRect(), width = Math.min(pages.max, r.width * dpr);
          const left = Math.max(view.left, r.left), top = Math.max(view.top, r.top), w = Math.min(view.right, r.right) - left, h = Math.min(view.bottom, r.bottom) - top;
          if (w < 1 || h < 1 || width < Number(leaf.dataset.width) * 1.1) continue;
          const k = width / r.width, canvas = sheet(w * k, h * k);
          await pages.draw(Number(leaf.dataset.n), width, (left - r.left) * k, (top - r.top) * k, canvas);
          if (mine !== round || !here()) return;
          canvas.className = 'sharp';
          Object.assign(canvas.style, { left: `${((left - r.left) / r.width) * 100}%`, top: `${((top - r.top) / r.height) * 100}%`, width: `${(w / r.width) * 100}%`, height: `${(h / r.height) * 100}%` });
          leaf.querySelector('.sharp')?.remove();
          leaf.append(canvas);
          fresh.add(leaf);
        }
        leaves.forEach((leaf) => { if (!fresh.has(leaf)) leaf.querySelector('.sharp')?.remove(); });
      });
    }
    const seen = new IntersectionObserver((list) => list.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) { near.add(target); base(target); } else { near.delete(target); target.replaceChildren(); delete target.dataset.width; }
    }), { root: box, rootMargin: '100% 0px' });

    restore();
    leaves.forEach((leaf) => seen.observe(leaf));
    new ResizeObserver(() => { if (here() && box.clientHeight) restore(); }).observe(box);
    box.addEventListener('scroll', () => {
      if (Math.abs(box.scrollTop - placed[0]) < 1 && Math.abs(box.scrollLeft - placed[1]) < 1) return;
      if (frame() === fits) placed = [NaN, NaN];
      note();
    });

    /* Fingre: to fingre kniper, og dobbelttrykk zoomer inn og ut. Én finger ruller som ellers på telefonen, men er
       det zoomet inn, flytter vi arket selv. Nettleseren låser skrå drag til én retning, og det gjør ikke en PDF-app. */
    const inBox = (px, py) => { const r = box.getBoundingClientRect(); return [px - r.left, py - r.top]; };
    let glideId = 0;
    const glide = (z, px, py) => {
      const from = place.z, to = limit(z), point = pointAt(px, py), start = performance.now(), mine = ++glideId;
      const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 200;
      const step = (now) => {
        if (mine !== glideId || !here()) return;
        const t = Math.min(1, Math.max(0, (now - start) / time)), k = 1 - (1 - t) ** 3;
        move(from * (to / from) ** k, point, px, py);
        note();
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const coast = (vx, vy) => {
      const mine = ++glideId;
      let last = performance.now();
      const step = (now) => {
        if (mine !== glideId || !here()) return;
        const dt = Math.max(0, now - last), slow = Math.exp(-dt / 325);
        last = now;
        box.scrollLeft -= vx * dt;
        box.scrollTop -= vy * dt;
        vx *= slow;
        vy *= slow;
        if (Math.hypot(vx, vy) > 0.03) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    let pinch = null, pan = null;
    const grab = (e) => { const t = e.touches[0]; pan = { x: t.clientX, y: t.clientY, t: e.timeStamp, vx: 0, vy: 0, left: box.scrollLeft, top: box.scrollTop }; };
    const spread = (t) => ({ d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1, at: inBox((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2) });
    box.addEventListener('touchstart', (e) => {
      glideId++;
      pan = null;
      if (e.touches.length === 1 && place.z > 1.02) grab(e);
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const { d, at } = spread(e.touches);
      pinch = { d, z: place.z, point: pointAt(...at) };
      box.style.overflow = 'hidden'; // ellers ville telefonen rullet samtidig
    }, { passive: false });
    box.addEventListener('touchmove', (e) => {
      if (pan && e.touches.length === 1) {
        if (e.cancelable) e.preventDefault();
        const t = e.touches[0], dt = Math.max(1, e.timeStamp - pan.t), mix = Math.min(1, dt / 40);
        pan.vx += ((t.clientX - pan.x) / dt - pan.vx) * mix;
        pan.vy += ((t.clientY - pan.y) / dt - pan.vy) * mix;
        pan.left -= t.clientX - pan.x;
        pan.top -= t.clientY - pan.y;
        Object.assign(pan, { x: t.clientX, y: t.clientY, t: e.timeStamp });
        box.scrollTo(pan.left, pan.top);
        pan.left = Math.min(Math.max(0, pan.left), box.scrollWidth - box.clientWidth);
        pan.top = Math.min(Math.max(0, pan.top), box.scrollHeight - box.clientHeight);
        return;
      }
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const { d, at } = spread(e.touches);
      move((pinch.z * d) / pinch.d, pinch.point, ...at);
      note();
    }, { passive: false });
    let pinchedAt = 0;
    const release = (e) => {
      if (pan && !e.touches.length) {
        if (e.type === 'touchend' && e.timeStamp - pan.t < 60 && Math.hypot(pan.vx, pan.vy) > 0.15) coast(pan.vx, pan.vy);
        pan = null;
      }
      if (!pinch || e.touches.length > 1) return;
      pinch = null;
      pinchedAt = e.timeStamp;
      box.style.overflow = '';
      if (e.touches.length === 1 && place.z > 1.02) grab(e); // én finger er igjen og kan dra videre
      note();
    };
    box.addEventListener('touchend', release);
    box.addEventListener('touchcancel', release);
    let tapped = null;
    box.addEventListener('click', (e) => {
      const two = tapped && e.timeStamp - tapped.t < 350 && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 40;
      tapped = two || e.timeStamp - pinchedAt < 350 ? null : { t: e.timeStamp, x: e.clientX, y: e.clientY };
      if (two) glide(place.z > 1.05 ? 1 : 2.5, ...inBox(e.clientX, e.clientY));
    });
    box.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const at = inBox(e.clientX, e.clientY);
      move(place.z * Math.exp(-e.deltaY / 200), pointAt(...at), ...at);
      note();
    }, { passive: false });
    $('#dlg .end').addEventListener('click', (e) => {
      const b = e.target.closest('[data-read]');
      if (b) glide(place.z * (b.dataset.read === 'inn' ? 1.5 : 1 / 1.5), box.clientWidth / 2, box.clientHeight / 2);
    });
  }

  /* ---------- Oversikt ---------- */

  const linkIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
  function patternRow(x) {
    const id = esc(x.id), name = esc(x.name);
    const del = `<button class="btn text del" data-do="delpattern" data-id="${id}" aria-label="Slett ${name}">Slett</button>`;
    if (x.kind === 'lenke') {
      const link = `href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"`;
      return `<div class="recipe"><a class="thumb" ${link} tabindex="-1" aria-hidden="true">${linkIcon}</a><div><strong>${name}</strong><div class="rowx"><a class="btn" ${link}>Åpne lenke</a>${del}</div></div></div>`;
    }
    const url = thumbs.get(x.id);
    return `<div class="recipe"><button class="thumb" data-do="file" data-id="${id}" data-how="les" data-thumb="${id}" tabindex="-1" aria-hidden="true">${url ? `<img src="${url}" alt="">` : 'Fil'}</button><div><strong>${name}</strong>
      <div class="rowx"><button class="btn" data-do="file" data-id="${id}" data-how="les">Les</button><button class="btn text" data-do="file" data-id="${id}" data-how="ned">Last ned</button>${del}</div></div></div>`;
  }

  // Tegningen som vises til prosjektet har fått eget bilde.
  const mitten = (t) => `<g transform="${t}"><path fill="var(--g1)" d="M22 96V46C22 18 32 4 47 4S72 18 72 46V96ZM70 74C78 66 80 52 88 46C97 41 104 50 100 60C95 74 86 86 70 92Z"/><rect x="18" y="94" width="58" height="26" rx="6" fill="var(--g2)"/><path d="M28 99V115M37.5 99V115M47 99V115M56.5 99V115M66 99V115" stroke="var(--g3)" stroke-width="2" stroke-linecap="round"/></g>`;
  const ART = {
    votter: `<g transform="translate(11 9) scale(.86)">${mitten('translate(106 10) rotate(9 47 60)')}${mitten('translate(100 6) scale(-1 1) rotate(9 47 60)')}</g>`,
    genser: '<path fill="var(--g1)" d="M72 16C84 24 116 24 128 16L158 30C166 35 169 42 171 52L184 112L160 118L148 70V122H52V70L40 118L16 112L29 52C31 42 34 35 42 30Z"/><path fill="var(--g2)" d="M72 16C84 24 116 24 128 16L134 19C124 38 76 38 66 19ZM52 114H148V126Q148 130 144 130H56Q52 130 52 126ZM17.5 105L41 111L39 121Q38 125 34 124L18 120Q14 119 15 115ZM182.5 105L159 111L161 121Q162 125 166 124L182 120Q186 119 185 115Z"/><path d="M50 52C70 68 130 68 150 52M53 64C74 80 126 80 147 64" fill="none" stroke="var(--g3)" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 10"/>',
    skjerf: '<path d="M64 118V130M72 118V130M80 118V130M88 118V130M96 118V130" stroke="var(--g2)" stroke-width="3.5" stroke-linecap="round"/><path fill="var(--g1)" d="M60 44H100V118H60Z"/><path fill="var(--g3)" d="M60 96H100V104H60ZM60 82H100V90H60Z"/><ellipse cx="100" cy="34" rx="54" ry="18" fill="var(--g2)"/><ellipse cx="100" cy="31" rx="34" ry="8" fill="var(--g3)"/><path fill="var(--g1)" d="M46 34C50 50 150 50 154 34C156 66 44 66 46 34Z"/>',
    lue: '<circle cx="100" cy="20" r="15" fill="var(--g2)"/><path fill="var(--g1)" d="M46 98C46 54 66 30 100 30S154 54 154 98Z"/><path d="M57 78C78 88 122 88 143 78" fill="none" stroke="var(--g3)" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 10"/><rect x="40" y="92" width="120" height="32" rx="10" fill="var(--g2)"/><path d="M54 99V117M68 99V117M82 99V117M96 99V117M110 99V117M124 99V117M138 99V117" stroke="var(--g3)" stroke-width="2.5" stroke-linecap="round" opacity=".7"/>',
    annet: '<path d="M138 104C156 124 168 108 184 118" fill="none" stroke="var(--g1)" stroke-width="4" stroke-linecap="round"/><circle cx="100" cy="68" r="52" fill="var(--g1)"/><path d="M58 44C82 60 106 84 118 112M72 28C98 44 124 70 136 98M92 18C116 30 138 52 148 76M52 78C72 86 90 100 98 118" fill="none" stroke="var(--g2)" stroke-width="4" stroke-linecap="round"/>',
  };
  const art = (p) => (p.photo ? `<img class="photo" data-photo="${esc(p.photo)}" src="${photos.get(p.photo) || 'data:,'}" alt="">` : `<svg viewBox="0 0 200 136" aria-hidden="true">${ART[p.type]}</svg>`);
  const dots = '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4" cy="10" r="2"/><circle cx="10" cy="10" r="2"/><circle cx="16" cy="10" r="2"/></svg>';

  // Det siste prosjektet vises stort øverst, og står i listen sammen med de andre.
  function card(p, big) {
    const w = words(p), n = nowInfo(p);
    let status = n.plan?.round ? `${p.plan.title}: ${n.plan.k + 1} av ${p.plan.rounds.length}` : p.goal ? `${Math.min(p.count, p.goal)} av ${amount(p.goal, w)}` : big ? '' : TYPES[p.type][0];
    if (p.done) status = 'Ferdig strikket';
    return `<article class="card${big ? ' big' : ''}" data-yarn="${p.yarn}"><button class="face" data-do="open" data-id="${esc(p.id)}" aria-label="Åpne ${esc(p.name)}, ${amount(p.count, w)} ferdig">
      <span class="art">${art(p)}</span><span class="who"><strong>${esc(p.name)}</strong>${status ? `<small>${esc(status)}</small>` : ''}</span><span class="n"><b>${p.count}</b><small> ${p.count === 1 ? w.one : w.many} ferdig</small></span>${big ? '<span class="go">Strikk videre</span>' : ''}</button>
      <button class="more" data-do="menu" data-p="${esc(p.id)}" aria-label="Mer om ${esc(p.name)}">${dots}</button>${big && p.count ? `<button class="btn finish" data-do="finish" data-p="${esc(p.id)}">Fullfør prosjektet</button>` : ''}</article>`;
  }
  // Alt som gjelder ett prosjekt, uten å måtte åpne telleren.
  function menuDialog(p) {
    const line = (act, name) => `<button type="button" class="line" data-do="${act}" data-p="${esc(p.id)}">${name}</button>`;
    dialog(esc(p.name), `${p.patterns.length ? `<div class="pats">${p.patterns.map(patternRow).join('')}</div>` : ''}
      <div>${line('pattern', 'Legg til oppskrift')}${line('photo', p.photo ? 'Bytt prosjektbilde' : 'Velg prosjektbilde')}${line('edit', 'Endre prosjektet')}${p.done ? line('archive', 'Strikk videre på det') : line('finish', 'Fullfør prosjektet')}</div>`, null);
    makeThumbs();
  }
  const DAY = 864e5;
  const daysSince = (t) => Math.floor((Date.now() - t) / DAY);
  const worth = (s) => s.projects.some((p) => p.count || p.patterns.length || p.photo || notes(p));
  // Minner om sikkerhetskopi hver 14. dag, men bare når det er noe å miste.
  function backupNotice() {
    const disk = diskState();
    if (disk?.feil === 'logg-inn') {
      return `<section class="err"><p><strong>Sikkerhetskopien har stoppet</strong></p><p>Google ber deg logge inn på nytt. Alt på denne enheten er som før.</p>
        <div class="rowx"><button class="btn main" data-do="diskstart">Logg inn på nytt</button></div></section>`;
    }
    if (disk?.feil === 'fullt') {
      return `<section class="err"><p><strong>Google Disk er full</strong></p><p>Nye PDF-er og bilder blir ikke kopiert før du har ryddet plass. Alt på denne enheten er som før.</p>
        <div class="rowx"><button class="btn" data-do="diskrun">Prøv igjen</button></div></section>`;
    }
    const taken = Math.max(S.backupAt, disk?.sist || 0), last = taken || S.since;
    if (!worth(S) || daysSince(last) < 14 || Date.now() < S.snooze) return '';
    return `<section class="err"><p><strong>Ta en sikkerhetskopi</strong></p><p>${taken ? `Det er ${daysSince(last)} dager siden sist.` : 'Du har ikke tatt noen ennå. Alt ligger bare på denne enheten.'}</p>
      <div class="rowx"><button class="btn main" data-do="savefile">Lagre kopi</button><button class="btn" data-do="snooze">Minn meg på det om en uke</button></div></section>`;
  }
  const byUsed = (done) => S.projects.filter((p) => p.done === done).sort((a, b) => b.used - a.used);
  function oversikt() {
    const on = byUsed(false), done = byUsed(true).length;
    return `<div class="head pad"><div class="title"><h1>Mine prosjekter</h1><div class="rowx"><button class="round" data-do="more" aria-label="Papirkurv og sikkerhetskopi">${dots}</button><button class="round" data-do="newproject" aria-label="Nytt prosjekt">${icon('M12 5V19M5 12H19')}</button></div></div></div>
      <div class="panel pad">${backupNotice()}
      ${on.length ? `<div class="cards">${card(on[0], true)}</div>` : '<p>Alt er ferdig strikket. Lag et nytt prosjekt når du legger opp igjen.</p>'}
      ${on.length > 1 ? `<h2>Alle prosjekter</h2><div class="box all">${on.map((p) => card(p)).join('')}</div>` : ''}
      ${done ? `<div class="box"><button class="line" data-do="view" data-v="arkiv"><span>Ferdige prosjekter</span><b>${done}</b></button></div>` : ''}
      ${installed ? '' : `<p><small>Legg Maskevenn på hjemskjermen før du begynner å telle. iPhone: Del, og så «Legg til på Hjem-skjerm» i Safari. Android: menyen i Chrome, og så «Installer app».</small></p>`}</div>`;
  }
  function moreDialog() {
    const link = (act, name, n = '', extra = '') => `<button type="button" class="line" data-do="${act}" ${extra}><span>${name}</span><b>${n}</b></button>`;
    dialog('Mer', `<div>${link('view', 'Ferdige prosjekter', byUsed(true).length || '', 'data-v="arkiv"')}${link('trash', 'Papirkurv', S.trash.length || '')}${link('backup', 'Sikkerhetskopi')}</div>`, null);
  }
  const icon = (d) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const back = `<button class="backto" data-do="view" data-v="prosjekter" aria-label="Til prosjektene">${icon('M15 5L8 12L15 19')}</button>`;
  function arkivView() {
    const done = byUsed(true);
    return `<div class="top pad">${back}<h1>Ferdige prosjekter</h1></div><div class="panel pad">${done.length ? `<div class="box all">${done.map((p) => card(p)).join('')}</div>` : '<p>Ingen ferdige ennå. Velg «Fullfør prosjektet» når siste maske er felt. Alt i prosjektet blir med.</p>'}</div>`;
  }

  /* ---------- Fullføre et prosjekt ---------- */

  function doneDialog(p) {
    const next = byUsed(false).slice(0, 3);
    dialog('Gratulerer!', `<div class="done" data-yarn="${p.yarn}"><span class="art">${art(p)}</span><p><strong>${esc(p.name)}</strong> er ferdig strikket.</p><p class="threads">Husk å feste trådene.</p></div>
      <h3>Hva blir det neste?</h3><div>${next.map((x) => `<button type="button" class="line" data-do="open" data-id="${esc(x.id)}"><span>Strikk videre på «${esc(x.name)}»</span></button>`).join('')}<button type="button" class="line" data-do="newproject"><span>Start et nytt prosjekt</span></button></div>`,
    null, '', `<button type="button" class="btn text" data-do="unfinish" data-p="${esc(p.id)}">Angre</button>`);
    showPhotos();
    confetti();
  }
  // Garn i farger som drysser ned i et par sekunder. Vises ikke for den som har slått av bevegelse på telefonen.
  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.createElement('canvas');
    c.className = 'confetti';
    c.setAttribute('aria-hidden', 'true');
    $('#dlg').append(c);
    const W = innerWidth, H = innerHeight, k = Math.min(2, devicePixelRatio || 1), ctx = c.getContext('2d');
    c.width = W * k;
    c.height = H * k;
    ctx.scale(k, k);
    ctx.lineCap = 'round';
    const colours = ['#d79aa0', '#9db7d3', '#8fae97', '#a99bcb', '#f0be8d', '#f6e3e3'];
    const bits = Array.from({ length: 90 }, (_, i) => ({ x: Math.random() * W, y: -20 - Math.random() * H * 0.5, v: H * (0.35 + Math.random() * 0.3), turn: Math.random() * 6, spin: 2 + Math.random() * 4, size: 5 + Math.random() * 5, yarn: i % 3 === 0, colour: colours[i % colours.length] }));
    const LAST = 3200, start = performance.now();
    const step = (now) => {
      const t = now - start;
      if (!c.isConnected || t > LAST) { c.remove(); return; }
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = Math.min(1, (LAST - t) / 700);
      for (const b of bits) {
        const a = b.turn + (b.spin * t) / 1000;
        ctx.save();
        ctx.translate(b.x + Math.sin(a) * 14, b.y + (b.v * t) / 1000);
        ctx.rotate(a);
        if (b.yarn) { ctx.strokeStyle = b.colour; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, b.size, 0, 4); ctx.stroke(); } else { ctx.fillStyle = b.colour; ctx.fillRect(-b.size / 2, -b.size / 3, b.size, b.size / 1.5); }
        ctx.restore();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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

  /* ---------- Strikkefasthet: del av guiden, men hører ikke til et prosjekt ---------- */

  // Øverst i guiden: felle, øke og strikkefasthet.
  const guideHead = (title, on) => {
    const part = (id, name, act) => `<button ${act} id="d-${id}" aria-pressed="${on === id}">${name}</button>`;
    return `<h1>${title}</h1><div class="dir">${part('felle', 'Felle', 'data-do="guide" data-v="jevn"')}${part('oke', 'Øke', 'data-do="guide" data-v="okejevn"')}${part('fasthet', 'Strikkefasthet', 'data-do="view" data-v="fasthet"')}</div>`;
  };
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
    return `<div class="head pad">${guideHead('Strikkefasthet', 'fasthet')}</div><div class="panel pad">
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
        out.text = plain(round.text);
        out.hit = round.dec > 0 || round.inc > 0;
      } else out.plan = { wait: true };
    }
    const hits = p.items.filter((i) => i.type === 'minne' && itemInfo(i, r).hit).map((i) => (i.text ? plain(i.text) : i.name));
    if (hits.length) {
      out.text = `${out.hit ? `${out.text} ` : ''}${hits.join('. ')}`;
      out.hit = true;
    }
    return out;
  }

  // Ringen rundt tallet fylles etter hvor langt planen eller målet er kommet.
  function progress(p) {
    const pl = nowInfo(p).plan;
    if (pl?.done) return 1;
    if (pl?.round) return pl.k / p.plan.rounds.length;
    return p.goal && !pl ? Math.min(1, p.count / p.goal) : 0;
  }
  function dial(p) {
    const part = progress(p), len = 2 * Math.PI * 132;
    return `<svg viewBox="0 0 300 300" aria-hidden="true"><circle cx="150" cy="150" r="132" fill="var(--card)" stroke="var(--mid)" stroke-width="12"/>
      ${part ? `<circle cx="150" cy="150" r="132" fill="none" stroke="var(--btn)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${(len * part).toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 150 150)"/>` : ''}</svg>`;
  }

  let nowHeight = { id: '', px: 0 }; // høyeste kort så langt i prosjektet
  function nowCard(p, w) {
    const n = nowInfo(p);
    const pl = n.plan;
    const turn = pl?.round && (pl.round.dec || pl.round.inc);
    const word = p.plan?.rounds.some((x) => x.inc) ? 'økning' : 'felling';
    let small = `Nå strikker du ${w.one} ${n.r}`;
    let foot = '';
    if (pl?.round) {
      small = `${w.one[0].toUpperCase() + w.one.slice(1)} ${n.r}, nr. ${pl.k + 1} av ${p.plan.rounds.length} i «${esc(p.plan.title)}»`;
      foot = turn ? `${pl.before} blir til ${pl.round.sts} masker` : `${pl.round.sts} masker`;
      if (pl.next) foot += `. Neste ${word} ${pl.next === 1 ? `på neste ${w.one}` : `om ${pl.next} ${w.many}`}.`;
      else foot += turn ? `. Siste ${word} i planen.` : '.';
    } else if (pl?.done) foot = `Planen «${esc(p.plan.title)}» er ferdig, du har ${p.plan.rounds.at(-1).sts} masker.`;
    else if (pl?.wait) foot = `Planen starter på ${w.one} ${p.plan.at - p.plan.start + 2}.`;
    const goal = p.goal ? `<small>${p.count >= p.goal ? `Målet på ${amount(p.goal, w)} er nådd` : `${p.goal - p.count} igjen til ${p.goal}`}</small>` : '';
    // Kortet står under knappene og krymper aldri, så ingenting flytter seg når en omgang krever noe.
    const steady = p.plan || p.items.some((i) => i.type === 'minne');
    return `<section class="now${n.hit ? ' hit' : ''}${steady ? ' steady' : ''}" ${steady && nowHeight.id === p.id ? `style="min-height:${nowHeight.px}px"` : ''}><small>${small}</small>
      ${n.text ? `<p class="do">${knitText(n.text)}</p>` : ''}${foot ? `<small>${foot}</small>` : ''}${goal}
      ${p.plan ? `<div class="rowx"><button class="btn text" data-do="plan">Se hele planen</button></div>` : ''}</section>`;
  }

  function itemRow(p, i, w) {
    const edit = `<button class="round" data-do="item" data-id="${esc(i.id)}" aria-label="Endre ${esc(i.name)}">${dots}</button>`;
    if (i.type === 'teller') {
      return `<div class="item"><div class="grow"><strong>${esc(i.name)}</strong><small>Egen teller</small></div>
        <button class="round" data-do="sub" data-id="${esc(i.id)}" data-by="-1" aria-label="Trekk fra 1 på ${esc(i.name)}">−</button><output>${i.count}</output>
        <button class="round" data-do="sub" data-id="${esc(i.id)}" data-by="1" aria-label="Legg til 1 på ${esc(i.name)}">+</button>${edit}</div>`;
    }
    const s = itemInfo(i, p.count + 1);
    let text;
    if (s.before) text = `Starter på ${w.one} ${i.from}`;
    else if (s.done) text = i.times === 1 ? 'Ferdig' : `Ferdig, ${i.times} ganger`;
    else if (i.type === 'rapport') text = `Rapport nr. ${s.lap}${i.times ? ` av ${i.times}` : ''}`;
    else text = s.hit ? `Gjøres på denne ${w.the}${i.times > 1 ? `, ${s.lap} av ${i.times}` : ''}` : s.next ? `Neste om ${amount(s.next, w)}` : `Ferdig, ${i.times} ganger`;
    return `<div class="item${s.hit && i.type === 'minne' ? ' hit' : ''}"><div class="grow"><strong>${esc(i.name)}</strong><small>${text}</small></div>
      ${i.type === 'rapport' && s.pos ? `<output aria-label="${w.one} ${s.pos} av ${i.every}">${s.pos}/${i.every}</output>` : ''}${edit}</div>`;
  }

  function facts(p, w) {
    const gauge = [p.fastM && `${esc(p.fastM)} masker`, p.fastO && `${esc(p.fastO)} ${w.many}`].filter(Boolean).join(' og ');
    const list = [['Garn', esc(p.garn)], ['Pinner', esc(p.pinner)], ['Strikkefasthet', gauge && `${gauge} på 10 cm`]].filter(([, v]) => v);
    return list.length ? `<dl class="box facts">${list.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>` : '';
  }
  const wakeOk = 'wakeLock' in navigator;
  // Én oppskrift åpnes rett fra toppen. Er det flere, velger man i listen.
  function patternTop(p) {
    const [x, more] = p.patterns;
    if (x && !more && x.kind === 'lenke') return `<a class="quiet" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Oppskrift</a>`;
    if (x && !more) return `<button class="quiet" data-do="file" data-id="${esc(x.id)}" data-how="les">Oppskrift</button>`;
    return `<button class="quiet" data-do="${x ? 'menu' : 'pattern'}" data-p="${esc(p.id)}">Oppskrift</button>`;
  }
  function tellerView() {
    const p = cur(), w = words(p), zero = p.count ? '' : 'disabled';
    return `<div class="top pad">${back}<h1>${esc(p.name)}</h1>${patternTop(p)}</div>
      <button class="tap${p.count > 999 ? ' long' : ''}" data-do="plus" aria-label="${amount(p.count, w)} ferdig. Trykk når ${w.the} er ferdig.">
        ${dial(p)}<b>${p.count}</b><span class="cap">${p.count === 1 ? w.one : w.many} ferdig</span></button>
      <div class="press pad"><button class="round" data-do="minus" aria-label="Én tilbake" ${zero}>${icon('M5 12H19')}</button><button class="btn main" data-do="plus" id="ferdig">${w.one[0].toUpperCase() + w.one.slice(1)} ferdig</button></div>
      ${nowCard(p, w)}
      <div class="panel pad">${p.items.length ? `<div class="box">${p.items.map((i) => itemRow(p, i, w)).join('')}</div>` : ''}
      ${p.patterns.length ? `<section class="box pats" aria-label="Oppskrift">${p.patterns.map(patternRow).join('')}</section>` : ''}
      ${facts(p, w)}${notes(p) ? `<div class="box note">${esc(notes(p))}</div>` : ''}
      <div class="add box"><button class="line" data-do="item">Legg til rapport, påminnelse eller teller</button><button class="line" data-do="pattern">Legg til oppskrift</button><button class="line" data-do="set">Sett tall</button><button class="line" data-do="reset" ${zero}>Nullstill telleren</button>
        ${wakeOk ? `<button class="line" data-do="awake" aria-pressed="${S.awake}"><span>Hold skjermen på</span><b>${S.awake ? 'På' : 'Av'}</b></button>` : ''}<button class="line" data-do="edit">Endre prosjektet</button></div>
      ${p.done ? '' : `<button class="btn wide" data-do="finish" data-p="${esc(p.id)}">Fullfør prosjektet</button>`}</div>`;
  }

  /* ---------- Felle- og økeguide ---------- */

  const field = (g, f, label, mode = 'numeric') => `<label class="f">${label}<input id="g-${g}-${f}" data-g="${g}" data-f="${f}" inputmode="${mode}" autocomplete="off" maxlength="6" value="${esc(cur().guide[g][f])}"></label>`;
  // Tallfelt med knapper for én mer og én mindre, så man slipper tastaturet for små endringer.
  const stepper = (g, f, label) => {
    const id = `g-${g}-${f}`, b = (by, name, d) => `<button type="button" class="round" data-do="nudge" data-for="${id}" data-by="${by}" aria-label="${name}, ${label}">${icon(d)}</button>`;
    return `<div class="stepf"><label for="${id}">${label}</label>${b(-1, 'Én færre', 'M5 12H19')}<input id="${id}" data-g="${g}" data-f="${f}" inputmode="numeric" autocomplete="off" maxlength="6" value="${esc(cur().guide[g][f])}">${b(1, 'Én mer', 'M12 5V19M5 12H19')}</div>`;
  };
  const radios = (g, f, legend, opts) => `<fieldset class="seg"><legend>${legend}</legend>${opts.map(([v, t]) =>
    `<label><input type="radio" name="g-${g}-${f}" id="g-${g}-${f}-${v}" data-g="${g}" data-f="${f}" value="${v}" ${String(cur().guide[g][f]) === String(v) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
  const flatPick = (g) => radios(g, 'flat', 'Hvordan strikker du?', [[false, 'Rundt'], [true, 'Fram og tilbake']]);

  function ring(e, flat, what = 'Fellingene') {
    const spots = e.marks.map((m) => m / e.sts);
    if (flat) {
      return `<svg class="sil" viewBox="0 0 330 74" role="img" aria-label="${what} fordelt på pinnen"><path d="M12 30H318" stroke="var(--yarn-hi)" stroke-width="12" stroke-linecap="round"/>
        ${spots.map((d) => `<circle cx="${(318 - d * 306).toFixed(1)}" cy="30" r="${e.count > 40 ? 3 : 6}" fill="var(--ink)"/>`).join('')}
        <text x="318" y="64" text-anchor="end" font-size="14">Start</text><text x="12" y="64" font-size="14">Slutt</text></svg>`;
    }
    const xy = (d, r) => { const a = d * 2 * Math.PI - Math.PI / 2; return [165 - r * Math.cos(a), 165 + r * Math.sin(a)].map((v) => v.toFixed(1)); };
    const label = e.count <= 20 ? e.gaps.map((g, i) => {
      const a = i ? spots[i - 1] : 0;
      const [x, y] = xy((a + spots[i]) / 2, 146);
      return `<text x="${x}" y="${Number(y) + 5}" text-anchor="middle" font-size="14">${g}</text>`;
    }).join('') : '';
    return `<svg class="ring" viewBox="0 0 330 330" role="img" aria-label="${what} fordelt rundt omgangen"><circle cx="165" cy="165" r="118" fill="none" stroke="var(--yarn-hi)" stroke-width="14"/>
      ${spots.map((d) => { const [x, y] = xy(d, 118); return `<circle cx="${x}" cy="${y}" r="${e.count > 40 ? 3 : 7}" fill="var(--ink)"/>`; }).join('')}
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
    return `<ol class="steps">${out.map(({ r, a, b }) => `<li class="${turn(r) ? 'd' : ''}" ${at >= a && at <= b ? 'aria-current="step"' : ''}><span>${w.one[0].toUpperCase() + w.one.slice(1)} ${a + 1}${b > a ? `–${b + 1}` : ''}</span><b>${knitText(plain(r.text))}${at >= a && at <= b ? ' (her er du)' : ''}</b><span>${r.sts} m</span></li>`).join('')}</ol>`;
  };

  let drawOpen = false; // om tegningen er foldet ut, huskes mens man endrer tallene
  const drawing = (svg) => `<details data-draw ${drawOpen ? 'open' : ''}><summary>Vis på tegning</summary>${svg}</details>`;
  const resBox = (big, small) => `<div class="res"><span>Slik gjør du</span><div class="big">${big}</div><small>${small}</small></div>${offer.rounds.length > 1 ? follow : later}`;
  const linesOut = (e) => e.lines.map((l) => `<p>${knitText(plain(l))}</p>`).join('');
  let offer = null; // planen «Følg i telleren» legger inn
  const follow = '<button class="btn main" data-do="follow">Følg omgang for omgang i telleren</button>';
  // Én omgang strikker man rett fra skjermen. Telleren trengs bare når omgangen kommer senere.
  const later = '<button class="btn" data-do="remind">Husk dette til en senere omgang</button>';
  function remindDialog() {
    if (!offer) return;
    const p = cur(), w = words(p), plan = offer;
    dialog('Husk til senere', `<p>Telleren viser hva du skal gjøre når du kommer til omgangen.</p>${inp('r-at', `Hvilken ${w.one}?`, p.count + 1, NUM)}`, (d) => {
      const at = int(d.get('r-at'), 1, 99999, p.count + 1);
      return () => change(`Lagt i telleren på ${w.one} ${at}`, () => {
        cur().items.push({ id: uid(), type: 'minne', name: plan.title, text: plan.rounds[0].text, every: 1, from: at, times: 1, count: 0 });
        go('teller');
      });
    }, 'Legg til');
    $('#r-at').select();
  }

  function result() {
    const g = cur().guide[cur().guide.tab], t = cur().guide.tab, n = (v) => num(v);
    offer = null;
    if (t === 'jevn') {
      const e = Felling.even(n(g.sts), g.mode === 'antall' ? n(g.dec) : n(g.sts) - n(g.dec), g.flat);
      if (g.mode === 'til' && n(g.dec) >= n(g.sts)) return `<p class="err">Masker etterpå må være færre enn masker nå.</p>`;
      if (e.error) return `<p class="err">${e.error}</p>`;
      offer = { title: `Fell ${e.count} jevnt`, flat: g.flat, rounds: [{ dec: e.count, sts: e.after, text: e.lines.join(', ') }] };
      return `${resBox(linesOut(e), `Da har du ${e.after} masker.`)}${drawing(ring(e, g.flat))}`;
    }
    if (t === 'okejevn') {
      const add = g.mode === 'antall' ? n(g.inc) : n(g.inc) - n(g.sts);
      if (g.mode === 'til' && add <= 0) return '<p class="err">Masker etterpå må være flere enn masker nå.</p>';
      const e = Felling.increase(n(g.sts), add, g.flat);
      if (e.error) return `<p class="err">${e.error}</p>`;
      offer = { title: `Øk ${e.count} jevnt`, flat: g.flat, rounds: [{ dec: 0, inc: e.count, sts: e.after, text: e.lines.join(', ') }] };
      return `${resBox(linesOut(e), `Da har du ${e.after} masker.`)}${drawing(ring(e, g.flat, 'Økningene'))}`;
    }
    if (t === 'lue') {
      const c = Felling.crown(n(g.sts), n(g.n), g.rhythm);
      if (c.error) return `<p class="err">${c.error}</p>`;
      offer = { title: topName(), flat: false, rounds: c.rounds };
      return `${resBox(`<p>${c.rounds.length} omganger, ${c.decRounds} av dem med felling</p>`, `${c.rest ? `${c.start} går ikke opp i ${c.per}, så første omgang jevner ut med ${c.rest} ekstra. ` : ''}Til slutt klipper du tråden, trekker den gjennom de ${c.end} siste maskene og strammer.`)}
        ${drawing(silhouette(c.rounds, c.start))}${planList(c.rounds, words({}))}`;
    }
    const up = t === 'okeform', verb = up ? 'Øk' : 'Fell';
    const f = Felling.shape(n(g.start), n(g.end), n(g.len), g.kind, g.flat, up);
    const w = words(g);
    if (f.error) {
      return `<div class="err"><p>${f.error}</p>${f.suggest?.length ? `<div class="rowx" style="margin-top:10px">${f.suggest.map((s) => `<button class="btn" data-do="suggest" data-v="${s}">${verb} til ${s}</button>`).join('')}</div>` : ''}</div>`;
    }
    offer = { title: g.kind === 'raglan' ? 'Raglan' : up ? 'Økning i sidene' : 'Ermefelling', flat: g.flat, rounds: f.rounds };
    const every = f.turns === 1 ? `${verb} én gang` : f.max === 1 ? `${verb} på hver ${w.one}` : `${verb} hver ${f.min === f.max ? f.min : `${f.min}. til ${f.max}`}. ${w.one}`;
    return `${resBox(`<p>${every}${f.turns > 1 ? `, ${f.turns} ganger` : ''}</p>`, `${f.per} masker hver gang, fra ${f.start} til ${f.end}. ${g.flat ? 'Alt havner på rettsiden når første pinne er fra retten.' : ''}`)}
      ${drawing(silhouette(f.rounds, f.start))}${planList(f.rounds, w)}`;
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

  let moreOpen = false;
  const topName = () => (cur().type === 'votter' ? 'Rund topp' : 'Luetopp');
  function felleView() {
    const g = cur().guide, t = g.tab, up = t.startsWith('oke');
    const all = up ? [['okejevn', 'Jevnt'], ['okeform', 'Sider, raglan'], ['oketyper', 'Typer']] : [['jevn', 'Jevnt'], ['lue', topName()], ['form', 'Erme, raglan'], ['typer', 'Typer']];
    const tabs = all.filter(([v]) => toolsOf(cur()).includes(v));
    const even = (k, f, verb) => `<div class="box">${stepper(k, 'sts', 'Masker nå')}${stepper(k, f, g[k].mode === 'antall' ? `Skal ${verb}` : 'Masker etterpå')}</div>
        <details data-more ${moreOpen || g[k].mode !== 'antall' || g[k].flat ? 'open' : ''}><summary>Flere valg</summary>${radios(k, 'mode', 'Hva vet du?', [['antall', `Hvor mange jeg skal ${verb}`], ['til', 'Hvor mange jeg skal ende på']])}${flatPick(k)}</details>`;
    const form = (k) => `${radios(k, 'kind', 'Hva former du?', [['erme', up ? 'Sider, 2 per gang' : 'Erme, 2 per gang'], ['raglan', 'Raglan, 8 per gang']])}${flatPick(k)}
        <div class="box">${stepper(k, 'start', 'Masker nå')}${stepper(k, 'end', 'Masker til slutt')}${stepper(k, 'len', `${g[k].flat ? 'Pinner' : 'Omganger'} å fordele på`)}</div>
        <details ${g[k].cm || g[k].gauge ? 'open' : ''}><summary>Regn om fra centimeter</summary><div class="grid" style="margin-top:10px">${field(k, 'cm', 'Lengde i cm', 'decimal')}${field(k, 'gauge', `${g[k].flat ? 'Pinner' : 'Omganger'} på 10 cm`, 'decimal')}</div></details>`;
    const inputs = {
      jevn: () => even('jevn', 'dec', 'felle'),
      okejevn: () => even('okejevn', 'inc', 'øke'),
      lue: () => `<div class="box">${stepper('lue', 'sts', 'Masker nå')}${stepper('lue', 'n', 'Felt rundt toppen')}</div>
        ${radios('lue', 'rhythm', 'Hvor ofte vil du felle?', [['annen', 'Annenhver omgang'], ['miks', 'Annenhver, så hver'], ['hver', 'Hver omgang']])}
        <p>Annenhver gir den høyeste toppen, hver omgang den korteste. 8 felt er vanlig.</p>`,
      form: () => form('form'),
      okeform: () => form('okeform'),
    };
    return `<div class="head pad">${guideHead(up ? 'Øke masker' : 'Felle masker', up ? 'oke' : 'felle')}
      <p class="sub">For «${esc(cur().name)}»</p>
      <div class="tabs" role="tablist">${tabs.map(([v, n]) => `<button role="tab" id="t-${v}" data-do="tab" data-v="${v}" aria-selected="${v === t}">${n}</button>`).join('')}</div></div>
      <div class="panel pad" role="tabpanel" aria-labelledby="t-${t}">${t === 'typer' ? typer() : t === 'oketyper' ? oketyper() : `${inputs[t]()}<div id="res" class="panel" style="padding:0">${result()}</div>
        <p><small>${up ? 'Øk 1 H og øk 1 V er økninger som heller mot høyre og venstre, se Typer. ' : '«Strikk 2 sammen» er 2 rett sammen, ofte skrevet 2 r sm. '}«Strikk» betyr å følge mønsteret du har. Verktøyene passer til det du har valgt under Endre prosjektet.</small></p>`}</div>`;
  }

  /* ---------- Dialoger ---------- */

  let onSubmit = null;
  function dialog(title, body, submit, okText = 'Lagre', extra = '', closeText = submit ? 'Avbryt' : 'Lukk') {
    savePlace();
    reading = null;
    onSubmit = submit;
    $('#dlg').innerHTML = `<form method="dialog"><h2 id="dlg-title">${title}</h2>${body}<div class="end">${extra}<button type="button" class="btn" data-do="close">${closeText}</button>${submit ? `<button class="btn main">${okText}</button>` : ''}</div></form>`;
    $('#dlg').classList.remove('full');
    if (!$('#dlg').open) $('#dlg').showModal();
    // Navnefeltet får fokus også når dialogen byttes ut i en åpen meny, og markøren står sist.
    $('#p-name')?.focus();
    const first = document.activeElement;
    if (first?.matches?.('#dlg input') && first.selectionStart !== null) first.setSelectionRange(first.value.length, first.value.length);
    $('#dlg').scrollTop = 0;
    settle();
  }
  const close = () => { if ($('#dlg').open) $('#dlg').close(); };
  $('#dlg').addEventListener('close', () => { savePlace(); if (!$('#dlg').open) { reading = null; $('#dlg').innerHTML = ''; closePdf(); crop = null; } settle(); });
  const inp = (id, label, value, attrs = '') => `<label class="f">${label}<input id="${id}" name="${id}" autocomplete="off" value="${esc(value)}" ${attrs}></label>`;
  const NUM = 'inputmode="numeric" maxlength="5"';

  function projectDialog(p) {
    const isNew = !p;
    p = p || newProject('', Object.keys(YARNS)[S.projects.length % 6]);
    dialog(isNew ? 'Nytt prosjekt' : 'Endre prosjekt', `${inp('p-name', 'Navn', p.name, 'maxlength="60" placeholder="For eksempel Selbuvotter"')}
      <fieldset class="seg sw"><legend>Garnfarge</legend>${Object.entries(YARNS).map(([k, n]) => `<label data-yarn="${k}"><input type="radio" name="p-yarn" value="${k}" aria-label="${n}" ${k === p.yarn ? 'checked' : ''}><span></span></label>`).join('')}</fieldset>
      <fieldset class="seg"><legend>Hva strikker du?</legend>${Object.entries(TYPES).map(([k, [n]]) => `<label><input type="radio" name="p-type" value="${k}" ${k === p.type ? 'checked' : ''}><span>${n}</span></label>`).join('')}</fieldset>
      <fieldset class="seg"><legend>Hva teller du?</legend><label><input type="radio" name="p-flat" value="" ${p.flat ? '' : 'checked'}><span>Omganger, strikker rundt</span></label><label><input type="radio" name="p-flat" value="1" ${p.flat ? 'checked' : ''}><span>Pinner, fram og tilbake</span></label></fieldset>
      ${inp('p-goal', 'Mål, hvis du har et', p.goal || '', NUM)}<label class="f">Notater<textarea id="p-note" name="p-note" maxlength="6000" placeholder="Størrelse, endringer, tips til neste gang">${esc(notes(p))}</textarea></label>
      <details ${p.garn || p.pinner || p.fastM || p.fastO ? 'open' : ''}><summary>Garn, pinner og strikkefasthet</summary><div class="grid" style="margin-top:10px">${inp('p-garn', 'Garn', p.garn, 'maxlength="120"')}${inp('p-pinner', 'Pinner', p.pinner, 'maxlength="60" placeholder="4 mm rundpinne"')}
        ${inp('p-fastM', 'Masker på 10 cm', p.fastM, 'inputmode="decimal" maxlength="6"')}${inp('p-fastO', 'Omganger på 10 cm', p.fastO, 'inputmode="decimal" maxlength="6"')}</div></details>
      ${isNew ? `<details><summary>Prosjektbilde</summary>${photoFields()}</details><p id="b-msg" role="alert"></p>` : p.photo ? '<fieldset class="seg"><legend>Prosjektbilde</legend><label><input type="radio" name="p-keep" value="1" checked><span>Behold</span></label><label><input type="radio" name="p-keep" value=""><span>Fjern</span></label></fieldset>' : ''}
      ${isNew ? '' : `<fieldset class="seg"><legend>Status</legend><label><input type="radio" name="p-done" value="" ${p.done ? '' : 'checked'}><span>På pinnene</span></label><label><input type="radio" name="p-done" value="1" ${p.done ? 'checked' : ''}><span>Ferdig</span></label></fieldset>`}`,
    async (d) => {
      if (isNew) {
        const photo = await photoFromForm();
        if (photo === null) return false;
        p.photo = photo;
      } else if (d.has('p-keep') && !d.get('p-keep')) p.photo = '';
      Object.assign(p, { name: d.get('p-name').trim() || 'Uten navn', yarn: d.get('p-yarn'), type: d.get('p-type'), done: !!d.get('p-done'), flat: !!d.get('p-flat'), goal: int(d.get('p-goal'), 0, 99999, 0), note: d.get('p-note'), her: '', garn: d.get('p-garn').trim(), pinner: d.get('p-pinner').trim(), fastM: d.get('p-fastM').trim(), fastO: d.get('p-fastO').trim() });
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
      const now = S.projects.find((x) => x.id === p.id);
      now?.patterns.push(...add);
      if (now) return () => askPhoto(now, add.at(-1)); // filen går foran lenken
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
  // Alle filer og bilder som hører til, også det som ligger i papirkurven.
  const fileIds = (s) => [...new Set([...s.projects, ...s.trash.map((t) => t.project || { patterns: t.pattern ? [t.pattern] : [] })]
    .flatMap((p) => [p.photo, ...p.patterns.filter((x) => x.kind === 'fil').map((x) => x.id)]).filter(Boolean))];
  const inSafe = (id) => id.startsWith('foto-');
  const getAny = (id) => (inSafe(id) ? getSafe(id) : getFile(id));
  async function putAny(f) {
    await (inSafe(f.id) ? putSafe : putFile)(f);
    photos.delete(f.id);
    thumbs.delete(f.id);
  }
  async function backupFile() {
    const out = [];
    const add = async (f) => {
      if (!f) return;
      const url = await new Promise((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = no; rd.readAsDataURL(new Blob([f.data])); });
      out.push({ id: f.id, name: f.name || '', type: f.type, base64: url.slice(url.indexOf(',') + 1) });
    };
    for (const id of fileIds(S)) await add(await getAny(id));
    return new Blob([JSON.stringify({ ...S, files: out })], { type: 'application/json' });
  }
  async function putBackupFiles(list) {
    for (const f of Array.isArray(list) ? list : []) {
      if (typeof f?.base64 !== 'string' || !f.id || !/^(application\/pdf|image\/[\w.+-]+)$/.test(f.type)) continue;
      const id = str(f.id, 40);
      await putAny({ id, name: str(f.name, 200) || 'oppskrift.pdf', type: f.type, data: Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)).buffer });
    }
  }
  let picked = '';
  function backupDialog() {
    picked = '';
    dialog('Sikkerhetskopi', `<div id="b-disk"></div><p>${diskState() ? 'Du kan også lagre en kopi selv.' : 'Alt ligger bare på denne enheten. Lagre en kopi hvis du skal bytte telefon.'} Filen tar med PDF-er og bilder, teksten gjør det ikke.</p><p id="b-safe"></p>
      <div class="rowx"><button type="button" class="btn main" data-do="savefile">Lagre fil</button><button type="button" class="btn" data-do="copy">Kopier som tekst</button></div>
      <label class="f">Hent inn fra fil<input id="b-file" type="file" accept="application/json,.json,.txt"></label>
      <label class="f">Eller lim inn teksten her<textarea id="b-text" name="b-text"></textarea></label><p id="b-msg" role="alert"></p><div id="b-auto"></div>`, null, '',
    '<button type="button" class="btn" data-do="restore">Hent inn</button>');
    showDisk();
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

  /* ---------- Automatisk kopi i Google Disk ---------- */

  /* Frivillig. Hver enhet skriver sine egne lister, én per dag, så en ny eller tom telefon aldri skriver over
     kopien fra en annen. PDF-er og bilder ligger som egne filer og lastes opp én gang. Se diskTidy for hva som slettes.
     Det som huskes her, hører til enheten og er ikke med i kopiene: { enhet, epost, sist, sum, feil, ryddet }. */
  const DISK = `${KEY}-disk`, DISK_KEEP = 30, WEEK = 7 * 864e5, MONTH = 30 * 864e5;
  function diskState() {
    try { const d = JSON.parse(localStorage.getItem(DISK)); return d?.enhet ? d : null; } catch { return null; }
  }
  function setDisk(d) {
    try { if (d) localStorage.setItem(DISK, JSON.stringify(d)); else localStorage.removeItem(DISK); } catch { /* fullt lager */ }
    showDisk();
    if (S.view === 'prosjekter') render();
  }
  const note = (more) => { const d = diskState(); if (d) setDisk({ ...d, ...more }); };
  const DISK_ERR = {
    nett: 'Fikk ikke kontakt. Sjekk nettet og prøv igjen.',
    'logg-inn': 'Google ber deg logge inn på nytt.',
    fullt: 'Google Disk er full. Rydd plass og prøv igjen.',
    google: 'Fikk ikke svar fra Google Disk. Prøv igjen om litt.',
  };
  const diskErr = (e) => DISK_ERR[e.message] || 'Noe gikk galt. Ingenting på denne enheten er endret.';

  let diskTimer = 0, diskJob = null, diskWait = 0, diskFiles = null, diskRead = 0; // diskFiles: det som ligger der, hentes på nytt hver time
  // Kopierer litt etter siste endring, men ikke oftere enn hvert annet minutt.
  function diskSoon(wait = 20000) {
    const d = diskState();
    if (!d || diskTimer || d.feil === 'logg-inn') return;
    diskTimer = setTimeout(() => { diskTimer = 0; diskRun(); }, Math.max(wait, diskWait - Date.now()));
  }
  function diskRun(asked = false) {
    clearTimeout(diskTimer);
    diskTimer = 0;
    diskJob ??= diskCopy().then((sent) => {
      diskWait = Date.now() + 120000;
      if (sent !== null) note({ feil: '', ...sent });
      return '';
    }, (e) => {
      diskFiles = null;
      diskWait = Date.now() + (e.message === 'nett' ? 60000 : 600000);
      if (['logg-inn', 'fullt'].includes(e.message)) note({ feil: e.message });
      return diskErr(e);
    }).finally(() => { diskJob = null; });
    if (asked) diskJob.then((err) => { toast(err || 'Sikkerhetskopien er tatt'); showDisk(); render(); });
    return diskJob;
  }
  // Avtrykk av innholdet. Det som bare gjelder visningen, skal ikke gi ny kopi.
  async function sumOf(s) {
    const { view, active, awake, snooze, backupAt, ...rest } = s;
    const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rest)));
    return [...new Uint8Array(sum)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
  }
  const lists = (all) => all.filter((f) => f.appProperties?.slag === 'liste').sort((a, b) => Date.parse(b.modifiedTime) - Date.parse(a.modifiedTime));
  // Gir null når det ikke var noe nytt å kopiere.
  async function diskCopy() {
    const d = diskState();
    if (!d) return null;
    const text = JSON.stringify(S), s = JSON.parse(text);
    if (!worth(s) && s.projects.length < 2 && !s.trash.length) return null; // tom app
    const sum = await sumOf(s);
    if (sum === d.sum && !d.feil && Date.now() - d.sist < WEEK) return null;
    if (!diskFiles || Math.abs(Date.now() - diskRead) > 36e5) { diskFiles = await Disk.list(); diskRead = Date.now(); }
    const all = diskFiles, have = new Map(all.map((f) => [f.appProperties?.id, f]));
    let full = null;
    for (const id of fileIds(s)) {
      const there = have.get(id);
      if (there?.appProperties.ubrukt) there.appProperties = (await Disk.label(there.id, { ubrukt: null })).appProperties; // i bruk igjen
      if (there) continue;
      const f = await getAny(id);
      if (!f) continue; // filen mangler på enheten også
      try {
        all.push(await Disk.put({ name: f.name || id, props: { slag: 'fil', id }, blob: new Blob([f.data], { type: f.type }) }));
      } catch (e) { if (e.message !== 'fullt') throw e; full = e; break; } // listen er liten og kan få plass likevel
    }
    const mine = lists(all).filter((f) => f.appProperties.enhet === d.enhet);
    const dag = new Date().toLocaleDateString('sv'), antall = s.projects.length;
    // Dagens liste oppdateres, men er det blitt færre prosjekter, får den gamle stå.
    const today = mine.find((f) => f.appProperties.dag === dag);
    const old = today && Number(today.appProperties.antall) <= antall ? today : null;
    const file = await Disk.put({ id: old?.id, name: `liste-${dag}.json`, props: { slag: 'liste', enhet: d.enhet, dag, antall: String(antall) }, blob: new Blob([text], { type: 'application/json' }) });
    if (old) Object.assign(old, file); else { all.push(file); mine.unshift(file); }
    const { ryddet = 0 } = d;
    if (Math.abs(Date.now() - ryddet) > WEEK) {
      note({ ryddet: Date.now() });
      // Rydding som ikke går, skal ikke stoppe kopien. Den prøves igjen neste dag.
      await diskTidy(d.enhet, Date.parse(file.modifiedTime)).catch(() => note({ ryddet: Date.now() - WEEK + DAY }));
      diskFiles = null;
    }
    if (full) throw full;
    return { sist: Date.now(), sum };
  }
  /* Rydder én gang i uken. Egne lister slettes når de er over 30 dager gamle og det finnes minst DISK_KEEP nyere.
     En PDF eller et bilde som ingen liste fra noen enhet nevner, merkes først, og slettes når merket er 30 dager
     gammelt. Kan én liste ikke leses, slettes ingenting. Tiden er Googles, så feil klokke på telefonen ikke teller. */
  async function diskTidy(enhet, now) {
    let all = await Disk.list();
    for (const f of lists(all).filter((x) => x.appProperties.enhet === enhet).slice(DISK_KEEP)) {
      if (now - Date.parse(f.modifiedTime) > MONTH) await Disk.remove(f.id);
    }
    all = await Disk.list();
    const stamp = (x) => lists(x).map((f) => f.id + f.modifiedTime).sort().join();
    const before = stamp(all), texts = [];
    if (!before || all.some((f) => !['liste', 'fil'].includes(f.appProperties?.slag))) return; // noe en nyere utgave har lagt der
    for (const f of lists(all)) {
      const text = await (await Disk.get(f.id)).text();
      if (!Array.isArray(JSON.parse(text)?.projects)) throw new Error('google');
      texts.push(text);
    }
    const used = (f) => texts.some((t) => t.includes(JSON.stringify(f.appProperties.id)));
    const old = [];
    for (const f of all.filter((x) => x.appProperties.slag === 'fil')) {
      const since = Number(f.appProperties.ubrukt) || 0;
      if (used(f)) { if (since) await Disk.label(f.id, { ubrukt: null }); } else if (!since) await Disk.label(f.id, { ubrukt: String(now) });
      else if (now - since > MONTH) old.push(f.id);
    }
    if (!old.length) return;
    // En annen enhet kan ha tatt kopi imens. Da venter slettingen til neste gang.
    all = await Disk.list();
    if (stamp(all) !== before) return;
    for (const f of all) if (old.includes(f.id) && f.appProperties.ubrukt) await Disk.remove(f.id);
  }

  // Den øverste delen av dialogen Sikkerhetskopi.
  let diskReady = false;
  function showDisk() {
    const box = $('#b-disk'), d = diskState();
    if (!box) return;
    if (d) {
      const state = d.feil ? DISK_ERR[d.feil] : d.sist ? `Sist kopi: ${when(d.sist)}.` : 'Ingen kopi er tatt ennå.';
      box.innerHTML = `<h3>Automatisk kopi er på</h3><p>${d.epost ? `Google Disk for ${esc(d.epost)}. ` : ''}${state}</p>
        <div class="rowx">${d.feil === 'logg-inn' ? '<button type="button" class="btn main" data-do="diskstart">Logg inn på nytt</button>' : '<button type="button" class="btn main" data-do="diskrun">Ta kopi nå</button>'}<button type="button" class="btn" data-do="disklist">Hent tilbake</button><button type="button" class="btn text" data-do="diskstop">Koble fra</button></div>`;
    } else if (diskReady) {
      box.innerHTML = `<h3>Automatisk kopi</h3><p>Logg inn med Google én gang, så tar appen kopi av seg selv når noe endres. Kopien ligger i din egen Google Disk.</p>
        <div class="rowx"><button type="button" class="btn main" data-do="diskstart">Koble til Google Disk</button><a class="btn text" href="personvern.html" target="_blank">Personvern</a></div>`;
    } else {
      box.innerHTML = '';
      Disk.server('status').then((x) => { if (x.klar) { diskReady = true; showDisk(); } }, () => {}); // uten nett eller oppsett vises ikke valget
    }
  }
  // Tilbake fra innloggingen hos Google.
  async function diskBack(how) {
    if (how !== 'ok') { toast(how === 'avbrutt' ? 'Google Disk ble ikke koblet til. Appen trenger tilgang til mappen sin for å ta kopi.' : 'Fikk ikke koblet til Google Disk. Prøv igjen om litt.'); return; }
    try {
      const epost = await Disk.email(); // virker bare når innloggingen er i orden
      diskFiles = await Disk.list();
      diskRead = Date.now();
      const old = diskState();
      setDisk({ enhet: uid() + uid(), sist: 0, sum: '', ...(old?.epost === epost ? old : {}), epost, feil: '' });
    } catch (e) { diskFiles = null; toast(`Google Disk ble ikke koblet til. ${diskErr(e)}`); return; }
    if (!worth(S) && lists(diskFiles).length) { diskList('Fant kopier i Google Disk'); return; }
    const err = await diskRun();
    toast(err || 'Automatisk kopi er på');
  }
  async function diskList(title = 'Hent fra Google Disk') {
    dialog(title, '<p id="b-msg" role="alert">Henter listen …</p><div id="d-list"></div>', null);
    const box = $('#d-list');
    try {
      diskFiles = await Disk.list();
      if (!box.isConnected) return;
      const found = lists(diskFiles).slice(0, 60), mine = diskState()?.enhet;
      $('#b-msg').textContent = found.length ? 'Kopien du velger, erstatter det som er i appen nå. Du kan angre.' : 'Det ligger ingen kopier der ennå.';
      box.innerHTML = found.map((f) => {
        const { antall, enhet } = f.appProperties;
        return `<div class="pat"><span>${when(Date.parse(f.modifiedTime))}<br><small>${esc(antall)} ${antall === '1' ? 'prosjekt' : 'prosjekter'}, ${enhet === mine ? 'denne enheten' : 'en annen enhet'}</small></span><button type="button" class="btn" data-do="diskget" data-id="${esc(f.id)}">Hent</button></div>`;
      }).join('');
    } catch (e) { if (box.isConnected) $('#b-msg').textContent = diskErr(e); }
  }
  // Alle filene hentes før noe byttes ut, så et brudd underveis ikke endrer noe.
  async function diskGet(id) {
    const msg = $('#b-msg'), box = $('#d-list'), say = (t) => { msg.textContent = t; };
    box.hidden = true;
    say('Henter kopien …');
    try {
      const raw = JSON.parse(await (await Disk.get(id)).text());
      if (!Array.isArray(raw?.projects) || !raw.projects.length) throw new Error('tom');
      const next = clean(raw), ids = fileIds(next);
      let missing = 0;
      for (const [i, x] of ids.entries()) {
        if (!msg.isConnected) return; // lukket imens
        say(`Henter bilder og oppskrifter, ${i + 1} av ${ids.length} …`);
        if (await getAny(x)) continue;
        const f = diskFiles.find((y) => y.appProperties?.id === x);
        if (!f) { missing++; continue; }
        await putAny({ id: x, name: f.name, type: f.mimeType, data: await (await Disk.get(f.id)).arrayBuffer() });
      }
      await takeCopy(JSON.stringify(S), true);
      if (!msg.isConnected) return;
      close();
      change(missing ? `Kopien er hentet, men ${missing} ${missing === 1 ? 'fil' : 'filer'} manglet i den` : 'Kopien er hentet', () => { S = next; });
    } catch (e) { box.hidden = false; say(DISK_ERR[e.message] || 'Fikk ikke hentet kopien. Ingenting er endret.'); }
  }
  function stopDialog() {
    dialog('Koble fra Google Disk?', '<p>Appen slutter å ta kopi. Alt på denne enheten blir som før, og kopiene som er tatt, blir liggende i Google Disk.</p><p>Bruker du samme konto på flere enheter, må du kanskje logge inn på nytt der.</p><p id="b-msg" role="alert"></p>', async () => {
      try { await Disk.server('koble-fra'); } catch (e) { $('#b-msg').textContent = diskErr(e); return false; }
      Disk.forget();
      diskFiles = null;
      setDisk(null);
      return () => toast('Google Disk er koblet fra');
    }, 'Koble fra');
  }
  addEventListener('online', () => { diskWait = 0; diskSoon(3000); });
  // Ta med det siste når man går ut av appen, og se etter når man kommer tilbake.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') diskSoon(3000);
    else if (diskTimer && Date.now() > diskWait) diskRun();
  });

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
  /* Tilbakeknappen lukker først det som ligger oppå, går så til Prosjekter, og neste trykk går ut av appen.
     Loggen i nettleseren holdes derfor like dyp som det brukeren ser: ett steg for en annen skjerm enn
     Prosjekter og ett for en åpen dialog, uansett hvor mange skjermer man har vært innom. */
  let depth = 0, moving = false;
  function settle() {
    if (moving || depth < 0) return;
    const want = (S.view === 'prosjekter' ? 0 : 1) + ($('#dlg').open ? 1 : 0);
    try {
      while (depth < want) { history.pushState({ depth: depth + 1 }, ''); depth++; }
      if (depth > want) { moving = true; history.go(want - depth); }
    } catch { depth = -1; /* ikke tillatt i forhåndsvisning */ }
  }
  addEventListener('popstate', (e) => {
    if (depth < 0) return;
    depth = e.state?.depth || 0;
    if (moving) moving = false;
    else if ($('#dlg').open) close();
    else if (S.view !== 'prosjekter') { S.view = 'prosjekter'; save(); render(); scrollTo(0, 0); }
    settle();
  });
  function go(view) {
    S.view = view;
    scrollTo(0, 0);
  }

  const actions = {
    view: (b) => { close(); go(b.dataset.v); },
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
    archive: (b) => { const p = byId(b.dataset.p); close(); change('Tilbake blant prosjektene', () => { p.done = false; p.used = Date.now(); }); return false; },
    finish: (b) => {
      const p = byId(b.dataset.p);
      dropUndo();
      p.done = true;
      const next = byUsed(false)[0];
      if (next) S.active = next.id;
      go('prosjekter');
      save();
      render();
      navigator.vibrate?.([30, 60, 30]);
      doneDialog(p);
      return false;
    },
    unfinish: (b) => { const p = byId(b.dataset.p); p.done = false; S.active = p.id; close(); },
    more: () => { moreDialog(); return false; },
    guide: (b) => { cur().guide.tab = b.dataset.v; go('felle'); },
    remind: () => { remindDialog(); return false; },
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
    photo: (b) => { photoDialog(byId(b.dataset.p)); return false; },
    pages: (b) => { const p = byId(b.dataset.p), x = p.patterns.find((y) => y.id === b.dataset.id); if (x) pagesDialog(p, x); return false; },
    delphoto: (b) => { close(); change('Prosjektbildet er fjernet', () => { byId(b.dataset.p).photo = ''; }); return false; },
    menu: (b) => { menuDialog(byId(b.dataset.p)); return false; },
    nudge: (b) => {
      const e = document.getElementById(b.dataset.for);
      e.value = String(Math.min(99999, Math.max(1, Math.round(num(e.value) || 0) + Number(b.dataset.by))));
      e.dispatchEvent(new Event('input', { bubbles: true }));
      return false;
    },
    pattern: (b) => { patternDialog(byId(b.dataset.p)); return false; },
    delpattern: (b) => { const has = (p) => p.patterns.some((x) => x.id === b.dataset.id); close(); change('Oppskriften ligger i papirkurven', () => { const p = S.projects.find(has); if (!p) return; throwAway({ kind: 'oppskrift', pattern: p.patterns.find((x) => x.id === b.dataset.id), from: p.id, fromName: p.name }); p.patterns = p.patterns.filter((x) => x.id !== b.dataset.id); }); return false; },
    file: (b) => { openFile(b.dataset.id, b.dataset.how); return false; },
    newproject: () => { projectDialog(); return false; },
    open: (b) => { S.active = b.dataset.id; cur().used = Date.now(); close(); go('teller'); },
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
    diskstart: () => { location.href = 'konto.php?start'; return false; },
    diskrun: (b) => { b.disabled = true; diskRun(true); return false; },
    disklist: () => { diskList(); return false; },
    diskget: (b) => { diskGet(b.dataset.id); return false; },
    diskstop: () => { stopDialog(); return false; },
    reload: () => { setTimeout(() => location.reload(), moving ? 200 : 0); return false; },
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
    if (typeof ok === 'function') ok(); // neste spørsmål
  });
  document.addEventListener('input', (e) => {
    const { g, f, t } = e.target.dataset;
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
  document.addEventListener('toggle', (e) => {
    if (e.target.dataset.draw !== undefined) drawOpen = e.target.open;
    if (e.target.dataset.more !== undefined) moreOpen = e.target.open;
  }, true);
  addEventListener('resize', () => { nowHeight = { id: '', px: 0 }; });
  addEventListener('storage', (e) => { if (e.key === KEY && e.newValue && !$('#dlg').open) { S = load(); render(); } });

  function render() {
    const focus = document.activeElement;
    const key = focus?.closest?.('#app') && (focus.id ? `#${CSS.escape(focus.id)}` : focus.dataset.do && `[data-do="${focus.dataset.do}"]${focus.dataset.id ? `[data-id="${CSS.escape(focus.dataset.id)}"]` : ''}${focus.dataset.p ? `[data-p="${CSS.escape(focus.dataset.p)}"]` : ''}${focus.dataset.by ? `[data-by="${focus.dataset.by}"]` : ''}`);
    $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    $('#app').innerHTML = { prosjekter: oversikt, teller: tellerView, felle: felleView, arkiv: arkivView, fasthet: fasthetView }[S.view]();
    for (const v of ['prosjekter', 'teller', 'felle']) $(`#nav-${v}`).toggleAttribute('aria-current', S.view === v || (v === 'prosjekter' && S.view === 'arkiv') || (v === 'felle' && S.view === 'fasthet'));
    const now = $('.now.steady');
    if (now) nowHeight = { id: cur().id, px: Math.max(now.offsetHeight, nowHeight.id === cur().id ? nowHeight.px : 0) };
    showPhotos();
    if (S.projects.some((p) => p.patterns.some((x) => x.kind === 'fil' && !thumbs.has(x.id)))) makeThumbs();
    if (key) $(`#app ${key}`)?.focus({ preventScroll: true });
    settle();
  }

  const fromGoogle = new URLSearchParams(location.search).get('disk'); // se konto.php
  try {
    depth = history.state?.depth || 0;
    history.scrollRestoration = 'manual'; history.replaceState({ depth }, '', location.pathname + (fromGoogle === null ? location.search : ''));
  } catch { depth = -1; }
  render();
  awake();
  protect().catch(() => {}).then(() => { emptyOldTrash(); return tidyFiles(); }).catch(() => {})
    .then(() => (fromGoogle === null ? diskSoon(3000) : diskBack(fromGoogle)));
  // Be om at nettleseren ikke rydder bort tallene, og gjør appen klar til bruk uten nett.
  try {
    navigator.storage?.persist?.().catch(() => {});
    const sw = navigator.serviceWorker;
    // Ny versjon tar over i bakgrunnen. Tilby omstart, men la brukeren velge når.
    if (sw?.controller) sw.addEventListener('controllerchange', () => toast('Ny versjon er klar.', '', '<button data-do="reload">Oppdater</button>'), { once: true });
    sw?.register('sw.js').catch(() => {});
  } catch { /* Appen virker uten, for eksempel i en forhåndsvisning. */ }
}
