import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Manager } from '../src/manager.js';
import { serve } from '../src/server.js';
import { Modules, unseal } from '../src/modules.js';
import { fileServer, listen, sha, tmp, until } from './helpers.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const seal = o => { const modulos = JSON.stringify(o); return JSON.stringify({ modulos, firma: crypto.sign('sha256', Buffer.from(modulos), privateKey).toString('base64') }); };
const esc = s => s.replace(/[.]/g, '\\.');
/** Un sitio de mentira: /ver/ID enseña el archivo, /carpeta/ID lo lista. */
const rules = (url, version = 1) => ({ format: 1, version, modules: [{ id: 'sitio', name: 'Sitio', rules: [
  { match: `^${esc(url)}/ver/(\\w+)(?:/([^/?#]+))?`, name: '{2}', page: '{0}', find: [{ re: 'href="([^"]+)" id="bajar"' }], hosts: ['127.0.0.1'] },
  { match: `^${esc(url)}/carpeta/(\\w+)`, page: '{0}', items: '<a href="([^"]+)">([^<]*)' },
] }] });
const data = crypto.randomBytes(6e6);
const html = (res, s, code = 200) => { res.writeHead(code, { 'Content-Type': 'text/html' }); res.end(s); return true; };

async function site(t, o = {}) {
  const files = await fileServer({ data, etag: '"1"', ...o });
  const web = await listen((q, s) => { web.seen.push(q); return web.page(q, s); });
  web.seen = [];
  web.page = (q, s) => html(s, `<a href="${files.url}/t${web.seen.length}/a.zip?x=1&amp;y=2" id="bajar">`);
  t.after(() => { files.close(); web.close(); });
  return { files, web };
}
async function engine(t, bundled, more = {}) {
  const dir = tmp(), m = new Manager(path.join(dir, 'datos'), undefined, { bundled, key, url: 'http://127.0.0.1:1/', ...more });
  m.setSettings({ dir, retries: 3, connections: 4 });
  t.after(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return m;
}
const settled = d => () => ['done', 'error'].includes(d.state);

test('un enlace de un módulo baja el archivo que hay detrás de la página', async t => {
  const { files, web } = await site(t), m = await engine(t, rules(web.url));
  const d = m.add({ url: web.url + '/ver/uno/a.zip', cookies: 's=1' });
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
  assert.equal(sha(fs.readFileSync(d.path)), sha(data));
  assert.equal(path.basename(d.path), 'a.zip');
  assert.equal(d.url, web.url + '/ver/uno/a.zip', 'se conserva el enlace que no caduca');
  assert.ok(files.log.every(x => x.url.endsWith('?x=1&y=2') && !x.headers.cookie), 'las cookies no van a otro servidor');
});
test('si la dirección directa caduca a mitad, pide otra y sigue donde iba', async t => {
  let old = 0; // peticiones hechas cuando caduca
  const { files, web } = await site(t, { rate: () => 1e6, cut: id => id < old, hook: (q, s) => old && q.url.startsWith('/t1/') && html(s, 'caducado', 403) });
  const m = await engine(t, rules(web.url)), d = m.add({ url: web.url + '/ver/uno/a.zip' });
  await until(() => m.get(d.id).done > 1e6);
  old = files.log.length; files.rate = null;
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
  assert.equal(sha(fs.readFileSync(d.path)), sha(data));
  assert.ok(web.seen.length <= 4, 'no pregunta una vez por conexión: ' + web.seen.length);
});
test('si el sitio no entrega el archivo lo dice, y no guarda la página', async t => {
  const { web } = await site(t), m = await engine(t, rules(web.url));
  for (const s of ['<p>pide contraseña</p>', '<a href="https://otro.example/a.zip" id="bajar">']) {
    web.page = (q, r) => html(r, s);
    const d = m.add({ url: web.url + '/ver/uno/a.zip' });
    await until(settled(d));
    assert.equal(d.errorCode, 'page');
    assert.match(d.error, /^Sitio no ha entregado el archivo/);
  }
  assert.equal(m.modules.fails.sitio.n, 2);
});
test('si el archivo ha superado el límite de descargas dice eso, también al consultarlo y al reanudar', async t => {
  let limit = true;
  const dir = tmp(), quota = (q, s) => limit && html(s, '<html><head><title>Google Drive - Quota exceeded</title></head>');
  const { files, web } = await site(t, { etag: undefined, rate: () => 1e6, hook: quota });
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), modules: { bundled: rules(web.url), key } });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  a.mgr.setSettings({ dir, retries: 3 });
  const d = a.mgr.add({ url: web.url + '/ver/uno/a.zip' }), is = () => {
    assert.equal(d.errorCode, 'limit');
    assert.match(d.error, /límite de descargas de Sitio .*24 horas/);
    assert.ok(!d.retryAt);
    assert.deepEqual(a.mgr.modules.fails, {}, 'la regla no ha fallado');
  };
  await until(settled(d));
  is();
  const r = await fetch(`http://127.0.0.1:${a.port}/api/probe`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify({ url: d.url }) });
  assert.equal((await r.json()).error, d.error);
  limit = false;
  a.mgr.resume(d.id);
  await until(() => a.mgr.get(d.id).done > 1e6);
  await a.mgr.pause(d.id);
  await until(() => d.state === 'paused');
  limit = true;
  a.mgr.resume(d.id);
  await until(settled(d));
  is();
  limit = false; files.rate = null;
  a.mgr.resume(d.id);
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
  assert.equal(sha(fs.readFileSync(d.path)), sha(data), 'sigue donde iba');
});
test('si el sitio pide una comprobación lo dice y no insiste', async t => {
  const dir = tmp(), robot = (q, s) => { s.setHeader('Cf-Mitigated', 'challenge'); return html(s, 'robot', 403); };
  const { files, web } = await site(t, { hook: robot });
  web.page = robot;
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), modules: { bundled: rules(web.url), key } });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  a.mgr.setSettings({ dir, retries: 3 });
  const post = async (p, b) => (await fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify(b) })).json();
  for (const url of [web.url + '/ver/uno/a.zip', files.url + '/b.zip']) {
    const d = a.mgr.add({ url });
    await until(settled(d));
    assert.equal(d.errorCode, 'check');
    assert.match(d.error, /no eres un robot/);
    assert.ok(!d.retryAt);
    for (const p of ['probe', 'grab']) {
      const r = await post(p, { url });
      assert.equal(r.code, 'check', p);
      assert.equal(r.error, d.error);
    }
  }
});
test('una carpeta se lista entera, también por la API', async t => {
  const dir = tmp(), { web } = await site(t);
  web.page = (q, s) => q.url === '/carpeta/a' ? html(s, '<a href="/ver/uno">B &amp; C.zip</a><a href="/carpeta/b">sub</a><a href="/carpeta/a">vuelta</a><a href="/otra">x</a>')
    : q.url === '/carpeta/b' ? html(s, '<a href="/ver/dos">d.mp4</a>') : html(s, 'nada');
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), modules: { bundled: rules(web.url), key } });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = async (p, b) => (await fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify(b) })).json();
  assert.equal((await post('probe', { url: web.url + '/carpeta/a' })).type, 'text/html');
  assert.deepEqual((await post('grab', { url: web.url + '/carpeta/a' })).links, [
    { url: web.url + '/ver/uno', name: 'B & C.zip', category: 'Comprimidos' }, { url: web.url + '/ver/dos', name: 'd.mp4', category: 'Video' }]);
  assert.match((await post('grab', { url: web.url + '/ver/uno' })).error, /no ha entregado/);
});
test('solo se aceptan reglas firmadas y más nuevas', async t => {
  let body;
  const web = await listen((q, s) => s.end(body)), dir = tmp();
  t.after(() => { web.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const make = () => new Modules({ dir, settings: { checkUpdates: true }, url: web.url, key, bundled: rules('http://a.example', 5) });
  const m = make();
  body = seal(rules('http://b.example', 6)).replace('Sitio', 'Sitia');
  await assert.rejects(m.update(), /firma/);
  body = seal({ ...rules('http://b.example', 6), format: 2 });
  await assert.rejects(m.update(), /Formato/);
  body = seal(rules('http://b.example', 5));
  assert.equal(await m.update(), false);
  body = seal(rules('http://b.example', 6));
  assert.equal(await m.update(), true);
  assert.ok(m.match('http://b.example/ver/x') && !m.match('http://a.example/ver/x'));
  assert.equal(make().set.version, 6, 'se conservan al volver a abrir');
  fs.writeFileSync(m.file, JSON.stringify({ sobre: body.replace('Sitio', 'Sitia') }));
  assert.equal(make().set.version, 5, 'un archivo tocado a mano no vale');
});
test('tras un fallo busca reglas nuevas y reintenta con ellas', async t => {
  const { files, web } = await site(t);
  web.page = (q, s) => html(s, `<a href="${files.url}/a.zip" id="nuevo">`);
  const pub = await listen((q, s) => s.end(seal(JSON.parse(JSON.stringify(rules(web.url, 2)).replace('bajar', 'nuevo')))));
  t.after(pub.close);
  const m = await engine(t, rules(web.url), { url: pub.url });
  const d = m.add({ url: web.url + '/ver/uno/a.zip' });
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
});
test('conserva las cookies que da el servidor al redirigir, sin llevarlas a otro', async t => {
  const { files, web } = await site(t, { hook: (q, s) => q.headers.cookie !== 'mia=1; paso=ok' && html(s, 'sin cookie', 403) });
  const other = await fileServer({ data, etag: '"1"' });
  t.after(other.close);
  const go = (to, cookie) => (q, s) => { s.writeHead(302, { Location: to, ...cookie && { 'Set-Cookie': cookie } }); s.end(); };
  const m = await engine(t, rules(web.url));
  files.hook = (q, s) => q.url === '/entrada' ? (go('/a.zip', ['paso=ok; path=/; HttpOnly'])(q, s), true) : q.headers.cookie !== 'mia=1; paso=ok' && html(s, 'sin cookie', 403);
  web.page = go(other.url + '/a.zip', ['paso=ok']);
  const d = [m.add({ url: files.url + '/entrada', cookies: 'mia=1' }), m.add({ url: web.url + '/salta', cookies: 'mia=1' })];
  await until(() => d.every(x => settled(x)()));
  for (const x of d) { assert.equal(x.state, 'done', x.error); assert.equal(sha(fs.readFileSync(x.path)), sha(data)); }
  assert.ok(files.log.length > 2 && other.log.every(x => !x.headers.cookie));
});
test('transfer.it: la API da los nombres, la lista y el archivo ya descifrado', async t => {
  const dir = tmp(), files = await fileServer({ data, etag: '"1"' }), asked = [];
  const node = (h, n, t = 0) => {
    const k = crypto.randomBytes(t ? 16 : 32), key = t ? k : Buffer.from(k.subarray(0, 16).map((x, i) => x ^ k[i + 16]));
    const s = Buffer.from('MEGA' + JSON.stringify({ n })), c = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16)).setAutoPadding(false);
    return { h, t, k: k.toString('base64url'), a: Buffer.concat([c.update(Buffer.concat([s, Buffer.alloc(-s.length & 15)])), c.final()]).toString('base64url') };
  };
  const one = [node('carpeta1', 'todo', 1), node('archivo1', '../año.zip')], many = [...one, node('archivo2', 'b.mp4')];
  let busy = 1;
  const api = await listen(async (q, s) => {
    let b = ''; for await (const c of q) b += c;
    const [a] = JSON.parse(b), id = new URL(q.url, api.url).searchParams.get('x');
    asked.push(q.headers.cookie);
    s.end(JSON.stringify(busy-- > 0 ? -3 : id === 'caducada0000' ? [-8] : [a.a === 'f' ? { f: id === 'una000000000' ? one : many } : { g: id === 'fuera0000000' ? 'https://otro.example/x' : files.url + '/dl/' + a.n + (a.pt === 1 ? '' : 'cifrado') }]));
  });
  const real = JSON.parse(fs.readFileSync('src/modulos.json', 'utf8')).modules.find(m => m.id === 'transfer-it');
  Object.assign(real.rules[0], { api: api.url + '/cs', hosts: ['127.0.0.1'] });
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), modules: { bundled: { format: 1, version: 1, modules: [real] }, key, url: 'http://127.0.0.1:1/' } });
  t.after(async () => { await a.close(); files.close(); api.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  a.mgr.setSettings({ dir });
  const post = async (p, b) => (await fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify(b) })).json();
  const T = 'https://transfer.it/t/';
  const i = await post('probe', { url: T + 'una000000000' });
  assert.deepEqual([i.total, i.resumable, i.category], [data.length, true, 'Comprimidos']);
  assert.equal((await post('probe', { url: T + 'varias000000' })).type, 'text/html');
  assert.deepEqual((await post('grab', { url: T + 'varias000000' })).links.map(l => [l.url, l.category]), [[T + 'varias000000#archivo1', 'Comprimidos'], [T + 'varias000000#archivo2', 'Video']]);
  const d = ['una000000000', 'varias000000#archivo2', 'varias000000', 'varias000000#noexiste', 'caducada0000', 'fuera0000000#archivo1'].map(x => a.mgr.add({ url: T + x, cookies: 's=1' }));
  await until(() => d.every(x => settled(x)()));
  for (const x of d.slice(0, 2)) { assert.equal(x.state, 'done', x.error); assert.equal(sha(fs.readFileSync(x.path)), sha(data)); }
  assert.deepEqual([path.basename(d[0].path).endsWith('año.zip'), path.basename(d[1].path)], [true, 'b.mp4']);
  assert.match(d[2].error, /es una carpeta/);
  for (const x of d.slice(3)) assert.match(x.error, /no ha entregado el archivo/);
  assert.ok(asked.every(c => !c) && files.log.every(x => !x.headers.cookie), 'las cookies no van a otro servidor');
});
test('las reglas de verdad', async t => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = new Modules({ dir, settings: {} });
  const on = { // enlace: [módulo, identificador, ¿carpeta?]
    'https://www.mediafire.com/file/abc123def/un+archivo.zip/file': ['mediafire', 'abc123def'],
    'https://drive.google.com/file/d/0B9P1L--7Wd2vU3VUVl/view?usp=sharing': ['google-drive', '0B9P1L--7Wd2vU3VUVl'],
    'https://drive.google.com/open?id=0B9P1L--7Wd2vU3VUVl': ['google-drive', '0B9P1L--7Wd2vU3VUVl'],
    'https://drive.google.com/uc?export=download&id=0B9P1L--7Wd2vU3VUVl': ['google-drive', '0B9P1L--7Wd2vU3VUVl'],
    'https://docs.google.com/document/d/195j9eDD3ccgjQRttHhJ/edit': ['google-drive', '195j9eDD3ccgjQRttHhJ'],
    'https://docs.google.com/spreadsheets/d/195j9eDD3ccgjQRttHhJ/edit#gid=0': ['google-drive', '195j9eDD3ccgjQRttHhJ'],
    'https://docs.google.com/presentation/d/195j9eDD3ccgjQRttHhJ/edit': ['google-drive', '195j9eDD3ccgjQRttHhJ'],
    'https://drive.google.com/drive/folders/15uNXeRBIhVvZJIhL4yT?usp=sharing': ['google-drive', '15uNXeRBIhVvZJIhL4yT', true],
    'https://drive.google.com/drive/u/1/folders/15uNXeRBIhVvZJIhL4yT': ['google-drive', '15uNXeRBIhVvZJIhL4yT', true],
    'https://www.dropbox.com/s/abc123/un%20pdf.pdf?dl=0': ['dropbox', 's/abc123/un%20pdf.pdf'],
    'https://demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1?e=ab1': ['sharepoint', 'demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1'],
    'https://transfer.it/t/aB3_-6789012': ['transfer-it', 'aB3_-6789012', true],
    'https://transfer.it/t/aB3_-6789012#aBc_-678': ['transfer-it', 'aB3_-6789012'],
  };
  for (const [u, [id, g, folder = false]] of Object.entries(on)) { const h = m.match(u); assert.deepEqual([h?.module.id, h?.g[1], h?.folder], [id, g, folder], u); }
  assert.equal(m.match(Object.keys(on)[0]).name, 'un archivo.zip');
  for (const [u, to] of [['https://www.dropbox.com/scl/fi/ab1/a.zip?rlkey=k1&st=s1&dl=0', 'https://www.dropbox.com/scl/fi/ab1/a.zip?rlkey=k1&st=s1&dl=1'],
    ['https://demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1?e=ab1', 'https://demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1?e=ab1&download=1']]) assert.equal((await m.resolve(u)).url, to);
  for (const u of ['https://www.mediafire.com/', 'https://malo.example/?https://www.mediafire.com/file/abc123def/a/file', 'https://drive.google.com.malo.example/file/d/0B9P1L--7Wd2vU3VUVl/view',
    'https://docs.google.com/document/d/195j9eDD3ccgjQRttHhJ/export?format=pdf', 'https://download22.mediafire.com/x/abc123def/a.zip',
    'https://www.dropbox.com/login', 'https://dl.dropboxusercontent.com/s/abc123/a.zip', 'https://demo.sharepoint.com/sites/x/a.docx', 'https://demo-my.sharepoint.com/:f:/g/personal/ana_demo/EXyz', 'https://malo.example/demo.sharepoint.com/:u:/g/x/y', 'https://transfer.it/start', 'https://transfer.it/t/aB3_-67890123']) assert.equal(m.match(u), null, u);
});
test('las reglas publicadas en la web están firmadas y son las del programa', () => {
  const sealed = fs.readFileSync('web/public/modulos.json', 'utf8');
  unseal(sealed);
  assert.deepEqual(JSON.parse(JSON.parse(sealed).modulos), JSON.parse(fs.readFileSync('src/modulos.json', 'utf8')));
});
