// Snakker med Google Disk for den frivillige sikkerhetskopien. Bruker bare appens egen, skjulte mappe (appDataFolder).
// Alle feil kommer som Error med én av disse som melding: 'nett', 'logg-inn', 'fullt' eller 'google'.
'use strict';
const Disk = (() => {
  const FILES = 'https://www.googleapis.com/drive/v3/files', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const MINUTE = 60000;
  let key = '', until = 0; // lånt nøkkel, ligger bare i minnet

  async function send(url, opt, wait = MINUTE) {
    try { return await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(wait), ...opt }); } catch { throw new Error('nett'); }
  }
  // 'status', 'nokkel' eller 'koble-fra'. Se konto.php.
  async function server(what) {
    const a = await send('konto.php', { method: 'POST', headers: { 'X-Maskevenn': '1' }, body: what });
    const out = await a.json().catch(() => ({}));
    if (!a.ok) throw new Error(out.feil === 'logg-inn' ? 'logg-inn' : 'google');
    return out;
  }
  async function call(url, opt = {}, wait = MINUTE, again = true) {
    if (Date.now() >= until) {
      const got = await server('nokkel');
      key = got.nokkel;
      until = Date.now() + got.sekunder * 1000 - 2 * MINUTE;
    }
    const a = await send(url, { ...opt, headers: { ...opt.headers, Authorization: `Bearer ${key}` } }, wait);
    if (a.ok) return a;
    if (a.status === 401 && again) { until = 0; return call(url, opt, wait, false); }
    const why = (await a.json().catch(() => null))?.error?.errors?.[0]?.reason;
    throw new Error(why === 'storageQuotaExceeded' ? 'fullt' : 'google');
  }

  async function list() {
    const all = [];
    let page = '';
    do {
      const q = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,appProperties)' });
      if (page) q.set('pageToken', page);
      const got = await (await call(`${FILES}?${q}`)).json();
      all.push(...got.files);
      page = got.nextPageToken || '';
    } while (page);
    return all;
  }
  // Lager en ny fil, eller bytter innholdet i den som har denne id-en. Filen finnes først når alt er kommet fram.
  async function put({ id = '', name, props, blob }) {
    const meta = { name, mimeType: blob.type, appProperties: props, ...(id ? {} : { parents: ['appDataFolder'] }) };
    const first = await call(`${UPLOAD}${id ? `/${id}` : ''}?uploadType=resumable&fields=id,name,mimeType,modifiedTime,appProperties,size`, {
      method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type }, body: JSON.stringify(meta),
    });
    const file = await (await call(first.headers.get('location'), { method: 'PUT', body: blob }, 15 * MINUTE)).json();
    if (Number(file.size) !== blob.size) throw new Error('google');
    return file;
  }
  const get = async (id) => { const a = await call(`${FILES}/${id}?alt=media`, {}, 15 * MINUTE); try { return await a.blob(); } catch { throw new Error('nett'); } };
  // Endrer bare merkelappene på en fil. null tar bort en merkelapp.
  const label = async (id, props) => (await call(`${FILES}/${id}?fields=appProperties`, { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ appProperties: props }) })).json();
  const remove = (id) => call(`${FILES}/${id}`, { method: 'DELETE' });
  const email = async () => (await (await call('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json()).user?.emailAddress || '';
  const forget = () => { key = ''; until = 0; };

  return { server, list, put, get, label, remove, email, forget };
})();
