import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { serve } from '../src/server.js';
import { fileServer, listen, sha, tmp, until } from './helpers.js';

const EXT = 'chrome-extension://mkeghaiggmlegoefaaloenlomfkicmma';
async function app(t) {
  const dir = tmp();
  const a = await serve({ port: 0, data: path.join(dir, 'datos') });
  a.mgr.setSettings({ dir });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + a.port;
  const post = (p, body, headers = { Cookie: `adm_${a.port}=${a.token}` }) =>
    fetch(base + '/api/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) });
  return { ...a, base, post };
}

test('la API rechaza a quien no debe', async t => {
  const a = await app(t);
  assert.equal((await fetch(a.base + '/')).status, 401);
  assert.equal((await a.post('downloads', { text: 'http://a/b' }, {})).status, 401);
  assert.equal((await a.post('downloads', {}, { Cookie: `adm_${a.port}=${a.token}`, Origin: 'https://malo.example' })).status, 403);
  assert.equal((await a.post('ext/add', { url: 'http://a/b' }, { Origin: 'https://malo.example' })).status, 403);
  const status = await new Promise(r => http.get({ host: '127.0.0.1', port: a.port, path: '/api/ping', headers: { Host: 'malo.example' } }, x => { x.resume(); r(x.statusCode); }));
  assert.equal(status, 403);
  const login = await fetch(`${a.base}/?token=${a.token}`, { redirect: 'manual' });
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
});
test('la extensión captura solo si la app obtiene el mismo archivo', async t => {
  const a = await app(t);
  const data = crypto.randomBytes(3e6);
  const srv = await fileServer({ data, etag: '"1"' });
  const page = await listen((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end('<a href="/x.zip">x</a><img src="i.png">'); });
  t.after(() => { srv.close(); page.close(); });
  const cap = async b => (await a.post('ext/capture', b, { Origin: EXT })).json();
  assert.equal((await cap({ url: page.url + '/login', mime: 'application/zip' })).accepted, false);
  assert.equal((await cap({ url: srv.url + '/a.bin', size: 5 })).accepted, false);
  const r = await cap({ url: srv.url + '/a.bin', size: data.length, cookies: 'c=1' });
  assert.ok(r.accepted);
  const { d } = a.mgr.get(r.id);
  await until(() => d.state === 'done');
  assert.equal(sha(fs.readFileSync(d.path)), sha(data));
  const { links } = await (await a.post('grab', { url: page.url + '/p/' })).json();
  assert.deepEqual(links.map(l => l.url), [page.url + '/x.zip', page.url + '/p/i.png']);
});
test('no revela contraseñas en los ajustes', async t => {
  const a = await app(t);
  await a.post('settings', { providers: { aria2: { password: 'secreta' } } });
  assert.ok(!JSON.stringify(a.mgr.publicSettings()).includes('secreta'));
  assert.equal(a.mgr.settings.providers.aria2.password, 'secreta');
});

const read = async q => { let s = ''; for await (const c of q) s += c; return s; };
test('qBittorrent: sesión, lista y órdenes', async t => {
  const a = await app(t), log = [];
  const q = await listen(async (req, res) => {
    const b = await read(req);
    if (req.url.endsWith('/auth/login')) { res.writeHead(204, { 'Set-Cookie': 'QBT_SID_8080=abc; path=/' }); return res.end(); }
    if (req.headers.cookie !== 'QBT_SID_8080=abc') { res.writeHead(403); return res.end(); }
    if (req.url.endsWith('/torrents/info')) return res.end(JSON.stringify([{ hash: 'h1', name: 'iso', size: 100, progress: 0.5, dlspeed: 7, state: 'downloading' }]));
    log.push(req.url.split('/').pop() + ' ' + b); res.end();
  });
  t.after(q.close);
  a.mgr.setSettings({ providers: { qbittorrent: { enabled: true, url: q.url, user: 'u', password: 'p' } } });
  await a.providers.refresh();
  assert.deepEqual(a.providers.state.qbittorrent.items, [{ id: 'h1', name: 'iso', total: 100, done: 50, speed: 7, state: 'active', category: 'Otros' }]);
  await a.post('providers/qbittorrent/pause', { arg: 'h1' });
  await a.post('providers/qbittorrent/remove', { arg: 'h1' });
  assert.deepEqual(log, ['stop hashes=h1', 'delete hashes=h1&deleteFiles=false']);
});
test('JDownloader: lista y órdenes', async t => {
  const a = await app(t), log = [];
  const j = await listen((req, res) => {
    const u = decodeURIComponent(req.url); log.push(u);
    res.end(JSON.stringify({ data: u.includes('queryLinks') ? [{ uuid: 1700000000001, name: 'f.rar', bytesTotal: 10, bytesLoaded: 4, running: true, speed: 2, enabled: true }, { uuid: 1700000000002, name: 'g.rar', bytesTotal: 10, bytesLoaded: 4, speed: 0 }, { uuid: 1700000000003, name: 'h.rar', enabled: true }] : true }));
  });
  t.after(j.close);
  a.mgr.setSettings({ providers: { jdownloader: { enabled: true, url: j.url } } });
  await a.providers.refresh();
  assert.deepEqual(a.providers.state.jdownloader.items.map(i => i.state), ['active', 'paused', 'queued']);
  await a.post('providers/jdownloader/pause', { arg: '1700000000001' });
  assert.ok(log.includes('/downloadsV2/setEnabled?false&[1700000000001]&[]'));
});
test('JDownloader busca lo que Raudal no encuentra, y solo se tocan los archivos de esa búsqueda', async t => {
  const a = await app(t), log = [];
  let page = '<p>nada a la vista</p>', found = [{ uuid: 1, name: 'a.zip', bytesTotal: 5, url: 'http://x/a', availability: 'ONLINE' }, { uuid: 2, name: 'b.zip', bytesTotal: -1 }, { uuid: 3, name: 'c.zip', availability: 'OFFLINE' }], busy = false;
  const web = await listen((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end(page); });
  const j = await listen((req, res) => {
    const u = decodeURIComponent(req.url); log.push(u);
    res.end(JSON.stringify({ data: u.includes('addLinks') ? { id: 9 } : u.includes('CrawlerJobs') ? [{ crawling: busy }] : u.includes('linkgrabberv2/queryLinks') ? found : [] }));
  });
  t.after(() => { j.close(); web.close(); });
  const grab = async () => (await a.post('grab', { url: web.url + '/' })).json(), sent = s => log.filter(u => u.includes(s));
  assert.deepEqual(await grab(), { links: [], by: 'off' });
  a.mgr.setSettings({ providers: { jdownloader: { enabled: true, url: j.url } } });
  const r = await grab();
  assert.equal(r.by, 'jdownloader');
  assert.deepEqual(r.links.map(l => [l.jd, l.name, l.total, l.category]), [['1', 'a.zip', 5, 'Comprimidos'], ['2', 'b.zip', null, 'Comprimidos']]);
  assert.match(sent('addLinks')[0], /"autostart":false/);
  assert.equal(sent('queryLinks?').filter(u => u.includes('linkgrabberv2')).every(u => u.includes('"jobUUIDs":[9]')), true);
  assert.deepEqual(sent('removeLinks'), ['/linkgrabberv2/removeLinks?[3]&[]'], 'lo que ya no existe no se ofrece');
  await a.post('grab/take', { ids: ['1', '777'] });
  assert.deepEqual(sent('removeLinks').slice(1), ['/linkgrabberv2/removeLinks?[2]&[]']);
  assert.deepEqual(sent('moveToDownloadlist'), ['/linkgrabberv2/moveToDownloadlist?[1]&[]'], 'nada que no se haya ofrecido');
  assert.equal(sent('downloadcontroller/start').length, 1);
  busy = true; found = [{ uuid: 4, name: 'd.zip' }];
  const cut = grab(), n = log.length;
  await until(() => log.slice(n).some(u => u.includes('CrawlerJobs')));
  await a.post('grab/stop');
  assert.deepEqual((await cut).links, []);
  assert.ok(sent('linkgrabberv2/abort').length === 1 && sent('removeLinks').at(-1).includes('[4]'), 'al cancelar no deja nada en JDownloader');
  busy = false; found = []; page = '<a href="/f.zip">f</a>';
  const before = sent('addLinks').length;
  assert.equal((await grab()).links[0].name, 'f.zip');
  assert.equal(sent('addLinks').length, before, 'si Raudal lo encuentra, no molesta a JDownloader');
});
test('aria2: lista, clave y órdenes', async t => {
  const a = await app(t), log = [];
  const r = await listen(async (req, res) => {
    const m = JSON.parse(await read(req)); log.push([m.method, ...m.params]);
    res.end(JSON.stringify({ result: m.method === 'aria2.tellActive' ? [{ gid: 'g', status: 'active', totalLength: '9', completedLength: '3', downloadSpeed: '1', files: [{ path: '/d/x.iso' }] }] : m.method.includes('tell') ? [] : 'g' }));
  });
  t.after(r.close);
  a.mgr.setSettings({ providers: { aria2: { enabled: true, url: r.url + '/jsonrpc', password: 'k' } } });
  await a.providers.refresh();
  assert.equal(a.providers.state.aria2.items[0].name, 'x.iso');
  await a.post('downloads', { text: 'http://a/b.zip', target: 'aria2' });
  assert.ok(log.some(l => JSON.stringify(l) === '["aria2.addUri","token:k",["http://a/b.zip"]]'));
});

test('aria2: lo que Motrix borra al terminar o fallar sigue en la lista', async t => {
  const a = await app(t), log = [], socks = []; let tasks = {}, keep = false;
  const T = (gid, o) => ({ gid, status: 'active', totalLength: '9', completedLength: '3', downloadSpeed: '1', dir: 'D:/x', files: [{ path: 'D:/x/' + gid + '.zip', uris: [{ uri: 'http://a/' + gid }] }], ...o });
  const r = await listen(async (req, res) => {
    const { method, params } = JSON.parse(await read(req)), m = method.slice(6); params.shift(); const gid = params[0]; log.push([m, ...params]);
    const by = f => Object.values(tasks).filter(f);
    if (['remove', 'removeDownloadResult', 'tellStatus'].includes(m) && !tasks[gid]) return res.end('{"error":{"message":"not found"}}');
    if (m === 'removeDownloadResult') delete tasks[gid];
    res.end(JSON.stringify({ result: m === 'tellActive' ? by(x => x.status === 'active') : m === 'tellStopped' ? by(x => x.status !== 'active') : m === 'tellWaiting' ? [] : 'nuevo' }));
  });
  // WebSocket mínimo: contesta a tellStatus y, como el motor de Motrix, solo avisa a quien ya ha dado la clave.
  const send = (sock, o) => { const b = Buffer.from(JSON.stringify(o)); sock.write(Buffer.concat([Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b])); };
  r.s.on('upgrade', (q, sock) => {
    socks.push(sock); sock.on('error', () => {});
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    sock.on('data', b => {
      if ((b[0] & 15) !== 1) return sock.end();
      const n = b[1] & 127, at = n === 126 ? 4 : 2, mask = b.subarray(at, at + 4), m = JSON.parse(Buffer.from(b.subarray(at + 4)).map((x, i) => x ^ mask[i % 4]).toString()), gid = m.params.at(-1);
      if (m.params[0] === 'token:k') sock.known = true;
      send(sock, tasks[gid] ? { id: m.id, result: tasks[gid] } : { id: m.id, error: { message: 'not found' } });
      if (!keep) delete tasks[gid];
    });
  });
  t.after(() => { socks.forEach(s => s.destroy()); r.close(); });
  const list = async () => { await a.providers.refresh(); return a.providers.state.aria2.items.map(i => [i.name, i.state, i.done, i.note]); };
  const end = async (method, gid) => { if (socks[0].known) send(socks[0], { method, params: [{ gid }] }); await new Promise(r => setTimeout(r, 60)); };
  tasks = { bien: T('bien'), mal: T('mal'), tarde: T('tarde') };
  a.mgr.setSettings({ providers: { aria2: { enabled: true, url: r.url + '/jsonrpc', password: 'k' } } });
  await list(); await until(() => socks[0]?.known);
  await new Promise(r => setTimeout(r, 60));

  tasks.bien = T('bien', { status: 'complete', completedLength: '9' }); await end('aria2.onDownloadComplete', 'bien');
  tasks.mal = T('mal', { status: 'error', errorMessage: 'Resource not found' }); await end('aria2.onDownloadError', 'mal');
  delete tasks.tarde; await end('aria2.onDownloadComplete', 'tarde'); // ya no estaba: vale lo último que se vio
  tasks.meta = T('meta', { status: 'complete', followedBy: ['x'] }); await end('aria2.onDownloadComplete', 'meta');
  assert.deepEqual(tasks, {});
  assert.deepEqual(await list(), [['bien.zip', 'done', 9, ''], ['mal.zip', 'error', 3, 'Resource not found'], ['tarde.zip', 'done', 9, '']]);

  assert.equal((await a.post('providers/aria2/resume', { arg: 'mal' })).status, 200); // una fallida se vuelve a pedir
  assert.deepEqual(log.filter(l => l[0] === 'addUri'), [['addUri', ['http://a/mal'], { dir: 'D:/x' }]]);
  assert.equal((await a.post('providers/aria2/remove', { arg: 'bien' })).status, 200);
  assert.deepEqual((await list()).map(i => i[0]), ['tarde.zip']);

  keep = true; // aria2 normal la conserva: no sale repetida y, si se borra allí, desaparece aquí
  tasks.fija = T('fija', { status: 'complete', completedLength: '9' }); await end('aria2.onDownloadComplete', 'fija');
  assert.deepEqual((await list()).map(i => i[0]).sort(), ['fija.zip', 'tarde.zip']);
  await new Promise(r => setTimeout(r, 1100)); await list(); tasks = {};
  assert.deepEqual((await list()).map(i => i[0]), ['tarde.zip']);
});

test('aria2: quitar espera a que un torrent se pare', async t => {
  const a = await app(t); let tries = 0, gone = false;
  const r = await listen(async (req, res) => {
    const { method: m } = JSON.parse(await read(req)), fail = { error: { message: 'no' } };
    if (m === 'aria2.removeDownloadResult') return res.end(JSON.stringify(++tries < 3 ? fail : (gone = true, { result: 'OK' })));
    res.end(JSON.stringify(m === 'aria2.tellActive' && !gone ? { result: [{ gid: 'g', status: 'active', seeder: 'true', files: [] }] } : { result: m.includes('tell') ? [] : 'g' }));
  });
  t.after(r.close);
  a.mgr.setSettings({ providers: { aria2: { enabled: true, url: r.url + '/jsonrpc' } } });
  assert.equal((await a.post('providers/aria2/remove', { arg: 'g' })).status, 200);
  assert.equal(tries, 3);
  assert.deepEqual(a.providers.state.aria2.items, []);
});
test('un magnet va al gestor de torrents conectado y nunca al motor propio', async t => {
  const a = await app(t), log = [], M = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=x', tell = (gid, o) => ({ gid, status: 'complete', totalLength: '9', completedLength: '9', downloadSpeed: '0', files: [{ path: gid }], ...o });
  const no = await a.post('downloads', { text: M });
  assert.equal(no.status, 400);
  assert.match((await no.json()).error, /magnet/);
  const r = await listen(async (req, res) => {
    const m = JSON.parse(await read(req)); if (m.method === 'aria2.addUri') log.push(m.params[0][0]);
    res.end(JSON.stringify({ result: m.method === 'aria2.tellActive' ? [tell('comparte', { status: 'active', seeder: 'true' })] : m.method === 'aria2.tellStopped' ? [tell('metadatos', { followedBy: ['comparte'] })] : m.method.includes('tell') ? [] : 'g' }));
  });
  t.after(r.close);
  a.mgr.setSettings({ providers: { aria2: { enabled: true, url: r.url + '/jsonrpc' } } });
  assert.equal((await (await a.post('downloads', { text: M + '\nhttp://127.0.0.1:9/b.zip', target: 'own' })).json()).added, 2);
  assert.deepEqual(log, [M]);
  assert.deepEqual([...a.mgr.items.values()].map(x => x.d.url), ['http://127.0.0.1:9/b.zip']);
  assert.deepEqual(a.providers.state.aria2.items.map(i => [i.id, i.state]), [['comparte', 'done']]);
});

test('La extensión consulta un vídeo con su sesión y lo añade con lo elegido', async t => {
  const seen = [], page = await listen((q, s) => {
    seen.push([q.url, q.headers.cookie, q.headers.referer]);
    s.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    s.end(q.url === '/master.m3u8'
      ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=400000,RESOLUTION=640x360\nb.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\na.m3u8\n'
      : '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nx.ts\n#EXT-X-ENDLIST\n');
  });
  const a = await app(t);
  t.after(() => page.close());
  const post = async (op, b) => (await a.post('ext/' + op, b, { Origin: EXT })).json();
  const url = page.url + '/master.m3u8', b = { url, cookies: 'k=1', referrer: 'https://sitio.example/ver' };
  const { video } = await post('look', b);
  assert.equal(video.duration, 10);
  assert.deepEqual(video.qualities.map(q => [q.height, q.size, q.most]), [[720, 2500000, true], [360, 500000, false]]);
  assert.ok(seen.length >= 3 && seen.every(x => x[1] === 'k=1' && x[2] === b.referrer));
  await post('add', { ...b, name: 'Mi vídeo', video: { quality: video.qualities[1].id, audio: '', subs: [] } });
  const [x] = a.mgr.items.values();
  assert.equal(x.d.video.quality, video.qualities[1].id);
  assert.match(x.d.name, /^Mi vídeo/);
});

test('la ventana recibe la lista entera al abrirse y después solo lo que cambia', async t => {
  const a = await app(t), ac = new AbortController();
  t.after(() => ac.abort());
  a.mgr.setSettings({ maxActive: 1 });
  await a.post('downloads', { urls: Array.from({ length: 300 }, (_, i) => `http://127.0.0.1:1/${i}.zip`), paused: true });
  const r = await fetch(a.base + '/api/events', { headers: { Cookie: `adm_${a.port}=${a.token}` }, signal: ac.signal });
  const msgs = [];
  (async () => { let s = ''; for await (const c of r.body.pipeThrough(new TextDecoderStream())) { s += c; let i; while ((i = s.indexOf('\n\n')) >= 0) { if (s.startsWith('data: ')) msgs.push(JSON.parse(s.slice(6, i))); s = s.slice(i + 2); } } })().catch(() => {});
  await until(() => msgs.length);
  assert.equal(msgs[0].downloads.length, 300);
  const list = new Map(msgs[0].downloads.map(d => [d.id, d])), ids = [...list.keys()];
  await a.post(`downloads/${ids[5]}/remove`);
  await a.post('downloads', { urls: ['http://127.0.0.1:1/nueva.zip'], paused: true });
  const rebuilt = () => {
    for (const m of msgs.splice(0)) { if (m.downloads) continue; for (const d of m.changes ?? []) list.set(d.id, d); for (const id of m.gone ?? []) list.delete(id); }
    return list.size === 300 && !list.has(ids[5]);
  };
  await until(rebuilt);
  const now = a.mgr.snapshot();
  assert.deepEqual([...list.keys()].sort(), now.map(d => d.id).sort());
  await new Promise(ok => setTimeout(ok, 1200));
  assert.ok(msgs.every(m => (m.changes ?? []).length < 5), 'reenvía lo que no ha cambiado');
});
test('las órdenes agrupadas sobre toda la lista quedan guardadas al terminar', async t => {
  const a = await app(t);
  await a.post('downloads', { urls: Array.from({ length: 200 }, (_, i) => `http://127.0.0.1:1/${i}.zip`), paused: true });
  const saved = () => JSON.parse(fs.readFileSync(path.join(a.mgr.settings.dir, 'datos', 'downloads.json'), 'utf8')).length;
  await until(() => saved() === 200);
  await a.mgr.batch(async () => {
    for (const id of [...a.mgr.items.keys()].slice(0, 150)) await a.mgr.remove(id);
    assert.equal(saved(), 200);
  });
  await until(() => saved() === 50);
});
test('una página pegada enseña sus archivos y se bajan con la página como origen', async t => {
  const a = await app(t), asked = [];
  const web = await listen((q, s) => {
    if (q.url === '/ficha') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end(`<a href="/inicio">Inicio</a><img src="/logo.png"><a href="/bajar.php?f=manual.pdf">Manual</a><script>var x={"u":"http:\\/\\/${q.headers.host}\\/d\\/curso.zip"}</script>`); }
    asked.push([q.url, q.headers.referer]);
    s.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': 4 }); s.end('zip!');
  });
  t.after(() => web.close());
  const url = web.url + '/ficha';
  assert.match((await (await a.post('probe', { url })).json()).type, /html/);
  const { links } = await (await a.post('grab', { url, depth: 0 })).json();
  assert.deepEqual(links.map(l => [l.name, l.category]), [['inicio', 'Otros'], ['logo.png', 'Imágenes'], ['manual.pdf', 'Documentos'], ['curso.zip', 'Comprimidos']]);
  await a.post('downloads', { urls: [links[3].url], referrer: url });
  await until(() => [...a.mgr.items.values()][0]?.d.state === 'done');
  assert.ok(asked.some(([u, r]) => u === '/d/curso.zip' && r === url));
});
test('lo copiado se ofrece solo si se activó, sin repetir ni ofrecer los enlaces de Raudal', async t => {
  const dir = tmp();
  let copy, stops = 0;
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), clipboard: { ready: async () => {}, watch: f => { copy = f; return () => { copy = null; stops++; }; } } });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = async (p, body = {}) => (await fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify(body) })).json();
  assert.equal(copy, undefined);
  await post('settings', { clipboard: true });
  copy('mira https://a.example/x.zip y https://a.example/x.zip'); copy('https://a.example/x.zip'); copy('sin enlaces');
  copy(a.remote.page + '#clave'); copy(`http://127.0.0.1:${a.port}/?token=x`);
  copy('magnet:?xt=urn:btih:abc&dn=Mi%20distro');
  assert.deepEqual((await post('inbox')).links.map(l => l.name), ['x.zip', 'Mi distro']);
  assert.deepEqual((await post('inbox')).links, []);
  copy('https://a.example/y.zip');
  await post('downloads', { text: 'https://a.example/y.zip', queue: 'main' }); // añadido a mano: ya no se ofrece
  assert.deepEqual((await post('inbox')).links, []);
  await post('settings', { clipboard: false });
  assert.equal(stops, 1);
});
test('si el equipo no permite leer lo copiado, la captura no se activa y se explica', async t => {
  const dir = tmp();
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), clipboard: { ready: async () => { throw new Error('Falta xclip'); }, watch: () => assert.fail('no debe leer') } });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const r = await fetch(`http://127.0.0.1:${a.port}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify({ clipboard: true }) });
  assert.match(JSON.stringify(await r.json()), /xclip/);
  assert.equal(a.mgr.settings.clipboard, false);
});
