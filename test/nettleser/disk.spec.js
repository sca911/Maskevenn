'use strict';
/* Kopi til Google Disk: alt skal komme med, og en ny, tom eller gammel telefon skal aldri ødelegge kopien. */
const { drive, test, expect, FOTO, count, dlg, nav, save, tap, state, newProject, addPattern, skip, stored, pdf } = require('./hjelp');

const phone = { viewport: { width: 412, height: 800 }, hasTouch: true, isMobile: true, locale: 'nb-NO' };
const lists = (disk) => [...disk.files.values()].filter((f) => f.file.appProperties.slag === 'liste');
const files = (disk) => [...disk.files.values()].filter((f) => f.file.appProperties.slag === 'fil');
const saved = (f) => JSON.parse(f.body.toString());
const mine = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('maskevenn-disk')));
const change = (p, more) => p.evaluate((m) => localStorage.setItem('maskevenn-disk', JSON.stringify({ ...JSON.parse(localStorage.getItem('maskevenn-disk')), ...m })), more);
async function openBackup(p) {
  await nav(p, 'prosjekter');
  await p.click('[data-do=more]');
  await p.click('#dlg [data-do=backup]');
}
async function connect(p) {
  await openBackup(p);
  await p.click('#dlg [data-do=diskstart]');
  await p.waitForURL((u) => !u.search);
}
const copyNow = async (p) => {
  await openBackup(p);
  await p.click('#dlg [data-do=diskrun]');
  await expect(p.locator('#toast')).toContainText('tatt');
  await p.click('#dlg [data-do=close]');
};

test('valget vises ikke før serveren er satt opp', async ({ p, site }) => {
  await p.goto(site.url);
  await openBackup(p);
  await p.waitForTimeout(300);
  await expect(p.locator('#b-disk')).toBeEmpty();
});

test('uten Google Disk sendes ingenting ut', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  let asked = 0;
  p.on('request', (r) => { if (/konto\.php|googleapis/.test(r.url())) asked++; });
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 3);
  await p.reload();
  await p.waitForTimeout(500);
  expect(asked).toBe(0);
  expect(disk.puts).toBe(0);
});

test('alt kopieres, og hentes tilbake på en ny telefon', async ({ p, site, context, browser }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await newProject(p, 'Vott til Åse');
  await tap(p, 5);
  await nav(p, 'prosjekter');
  const file = pdf(2);
  await addPattern(p, { file });
  await skip(p);
  await p.click('[data-do=menu]');
  await p.click('[data-do=photo]');
  await p.setInputFiles('#f-file', FOTO);
  await save(p);
  await connect(p);
  await expect(p.locator('#toast')).toContainText('Automatisk kopi er på');
  expect(lists(disk)).toHaveLength(1);
  expect(files(disk)).toHaveLength(2);
  expect(files(disk).find((f) => f.file.mimeType === 'application/pdf').body.equals(file.buffer)).toBe(true);
  await openBackup(p);
  await expect(p.locator('#b-disk')).toContainText('anna@example.com');
  await p.click('#dlg [data-do=close]');

  const other = await browser.newContext(phone);
  try {
    await drive(other, disk);
    const q = await other.newPage();
    await q.goto(site.url);
    await connect(q);
    await expect(dlg(q)).toContainText('Fant kopier i Google Disk');
    await expect(dlg(q)).toContainText('en annen enhet');
    expect(lists(disk), 'den tomme telefonen skriver ingenting').toHaveLength(1);
    await q.click('[data-do=diskget]');
    await expect(q.locator('#toast')).toContainText('Kopien er hentet');
    await expect.poll(() => q.evaluate(() => document.querySelector('.photo')?.naturalWidth || 0)).toBeGreaterThan(100);
    const [a, b] = [await state(p), await state(q)];
    expect(b.projects).toEqual(a.projects);
    const id = a.projects.flatMap((x) => x.patterns)[0].id;
    expect((await stored(q, 'maskevenn')).find((f) => f.id === id).data).toBe(file.buffer.toString('base64'));
    await copyNow(q);
    expect(lists(disk), 'hver telefon har sin egen liste').toHaveLength(2);
    expect(files(disk), 'filene lastes opp én gang').toHaveLength(2);
  } finally { await other.close(); }
});

test('endringer kopieres av seg selv, og uendret innhold kopieres ikke på nytt', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.clock.install();
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 2);
  await connect(p);
  await expect.poll(() => disk.puts).toBe(1);
  await nav(p, 'teller');
  await tap(p, 3);
  await p.clock.runFor(100000);
  expect(disk.puts, 'venter litt').toBe(1);
  await p.clock.runFor(60000);
  await expect.poll(() => disk.puts).toBe(2);
  expect(lists(disk)).toHaveLength(1);
  expect(saved(lists(disk)[0]).projects[0].count).toBe(5);
  await expect.poll(async () => (await mine(p))?.sist ?? 0).toBeGreaterThan(0);
  await nav(p, 'prosjekter');
  await p.clock.runFor(300000);
  await p.waitForTimeout(200);
  expect(disk.puts, 'bytte av skjerm er ingen endring').toBe(2);
});

test('blir det færre prosjekter, står den gamle listen igjen', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await newProject(p, 'Genser');
  await tap(p, 7);
  await connect(p);
  await expect.poll(() => lists(disk).length).toBe(1);
  await p.evaluate(() => { const s = JSON.parse(localStorage.maskevenn); s.projects = s.projects.filter((x) => x.name !== 'Genser'); s.projects[0].count = 1; s.active = s.projects[0].id; localStorage.maskevenn = JSON.stringify(s); });
  await p.reload();
  await copyNow(p);
  expect(lists(disk)).toHaveLength(2);
  expect(lists(disk).some((f) => saved(f).projects.some((x) => x.name === 'Genser' && x.count === 7))).toBe(true);
});

test('bare egne lister ryddes bort, og bare de eldste', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 1);
  await connect(p);
  await expect.poll(() => lists(disk).length).toBe(1);
  await expect.poll(async () => (await mine(p))?.sum ?? '').not.toBe('');
  const { enhet } = await mine(p);
  for (const [who, n] of [[enhet, 32], ['en-annen', 40]]) {
    for (let i = 1; i <= n; i++) disk.files.set(`${who}${i}`, { file: { id: `${who}${i}`, name: 'x', appProperties: { slag: 'liste', enhet: who, dag: `gammel${i}`, antall: '1' }, modifiedTime: new Date(Date.now() - i * 864e5).toISOString() }, body: Buffer.from('{}') });
  }
  await p.reload();
  await nav(p, 'teller');
  await tap(p, 1);
  await copyNow(p);
  const left = lists(disk).map((f) => f.file);
  expect(left.filter((f) => f.appProperties.enhet === 'en-annen')).toHaveLength(40);
  const own = left.filter((f) => f.appProperties.enhet === enhet);
  expect(own).toHaveLength(30);
  expect(own.some((f) => f.id === `${enhet}1`) && !own.some((f) => f.id === `${enhet}32`)).toBe(true);
});

test('bruddet nett gir ingen halv kopi, og prøves igjen', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await addPattern(p, { file: pdf(1) });
  await skip(p);
  disk.fail = (req, url) => (url.searchParams.get('okt') ? 'nett' : null);
  await connect(p);
  await expect(p.locator('#toast')).toContainText('Fikk ikke kontakt');
  expect(disk.files.size).toBe(0);
  disk.fail = null;
  await p.reload();
  await expect.poll(() => lists(disk).length, { timeout: 8000 }).toBe(1);
  expect(files(disk)).toHaveLength(1);
});

test('full Google Disk meldes, men prosjektlisten blir med', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await addPattern(p, { file: pdf(1) });
  await skip(p);
  disk.fail = (req) => (req.postData()?.includes('"slag":"fil"') ? 'storageQuotaExceeded' : null);
  await connect(p);
  await expect(p.locator('.err')).toContainText('Google Disk er full');
  expect(lists(disk)).toHaveLength(1);
  disk.fail = null;
  await p.click('.err [data-do=diskrun]');
  await expect(p.locator('.err')).toHaveCount(0);
  expect(files(disk)).toHaveLength(1);
});

test('er innloggingen utløpt, sier appen fra, og alt på telefonen er som før', async ({ p, site, context }) => {
  site.konto.klar = true;
  await drive(context);
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 4);
  await connect(p);
  await expect.poll(async () => (await mine(p))?.sum ?? '').not.toBe('');
  const { enhet } = await mine(p);
  site.konto.inn = false;
  await change(p, { sum: 'gammel' });
  await p.reload();
  await expect(p.locator('.err')).toContainText('Sikkerhetskopien har stoppet', { timeout: 8000 });
  await nav(p, 'teller');
  await expect(count(p)).toHaveText('4');
  await nav(p, 'prosjekter');
  await p.click('.err [data-do=diskstart]');
  await expect(p.locator('#toast')).toContainText('Automatisk kopi er på');
  await expect(p.locator('.err')).toHaveCount(0);
  expect((await mine(p)).enhet, 'samme enhet etter ny innlogging').toBe(enhet);
});

test('brudd under henting endrer ingenting', async ({ p, site, context, browser }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await addPattern(p, { file: pdf(1) });
  await skip(p);
  await connect(p);
  await expect.poll(() => lists(disk).length).toBe(1);
  const other = await browser.newContext(phone);
  try {
    await drive(other, disk);
    const q = await other.newPage();
    await q.goto(site.url);
    await nav(q, 'teller');
    await tap(q, 9);
    await connect(q);
    await expect.poll(() => lists(disk).length).toBe(2);
    const before = (await state(q)).projects;
    const pdfId = files(disk)[0].file.id;
    disk.fail = (req, url) => (url.pathname.endsWith(pdfId) ? 'nett' : null);
    await openBackup(q);
    await q.click('[data-do=disklist]');
    await q.locator('.pat', { hasText: 'en annen enhet' }).locator('button').click();
    await expect(q.locator('#b-msg')).toContainText('Fikk ikke kontakt');
    expect((await state(q)).projects).toMatchObject(before);
    disk.fail = null;
    await q.locator('.pat', { hasText: 'en annen enhet' }).locator('button').click();
    await expect(q.locator('#toast')).toContainText('Kopien er hentet');
    await q.click('[data-do=undo]');
    expect((await state(q)).projects).toMatchObject(before);
  } finally { await other.close(); }
});

test('koble fra lar alt ligge', async ({ p, site, context }) => {
  site.konto.klar = true;
  const disk = await drive(context);
  await p.goto(site.url);
  await nav(p, 'teller');
  await tap(p, 4);
  await connect(p);
  await expect.poll(() => lists(disk).length).toBe(1);
  await openBackup(p);
  await p.click('[data-do=diskstop]');
  await p.click('#dlg .main');
  await expect(p.locator('#toast')).toContainText('koblet fra');
  expect(await mine(p)).toBeNull();
  expect(site.konto.inn).toBe(false);
  expect(lists(disk)).toHaveLength(1);
  await nav(p, 'teller');
  await expect(count(p)).toHaveText('4');
});
