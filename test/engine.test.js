import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Manager, inWindow } from '../src/manager.js';
import { safeName, parseUrls, nameFromHeaders, parseChecksum } from '../src/util.js';
import { fileServer, listen, sha, tmp, until } from './helpers.js';

const data = crypto.randomBytes(8 * 1024 * 1024);
async function setup(t, o, settings = {}) {
  const srv = await fileServer({ data, etag: '"v1"', ...o });
  const dir = tmp();
  const m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, connections: 8, retries: 4, ...settings });
  t.after(async () => { await m.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { srv, m, dir };
}
const settled = d => () => ['done', 'error'].includes(d.state);
const good = d => { assert.equal(d.state, 'done', d.error); assert.equal(sha(fs.readFileSync(d.path)), sha(data)); };

test('segmenta, verifica la suma, clasifica y olvida las cookies', async t => {
  const { srv, m } = await setup(t, { rate: () => 4e6 });
  const d = m.add({ url: srv.url + '/a.zip', checksum: sha(data), cookies: 's=1' });
  await until(settled(d));
  good(d);
  assert.ok(srv.peak >= 6, 'conexiones: ' + srv.peak);
  assert.equal(path.basename(path.dirname(d.path)), 'Comprimidos');
  assert.ok(d.verified && !d.cookies && !fs.existsSync(d.path + '.part'));
});
test('pausa y reanuda tras cerrar la aplicación, sin repetir lo descargado', async t => {
  const { srv, m, dir } = await setup(t, { rate: () => 5e5 });
  const d = m.add({ url: srv.url + '/b.bin' });
  await until(() => m.get(d.id).done > 2e6);
  await m.close();
  const before = m.get(d.id).done;
  srv.rate = null;
  const m2 = new Manager(path.join(dir, 'datos'));
  const d2 = m2.get(d.id).d;
  assert.equal(m2.get(d.id).done, before);
  try { await until(settled(d2)); good(d2); } finally { await m2.close(); }
});
test('sobrevive a conexiones cortadas a mitad', async t => {
  const { srv, m } = await setup(t, { cut: (id, sent) => id < 6 && sent > 200000 });
  const d = m.add({ url: srv.url + '/c.bin' });
  await until(settled(d));
  good(d);
});
test('se adapta a servidores que limitan conexiones', async t => {
  const { srv, m } = await setup(t, { maxConns: 2, rate: () => 1e7 });
  const d = m.add({ url: srv.url + '/d.bin' });
  await until(settled(d));
  good(d);
  assert.ok(srv.peak <= 2);
});
test('servidor sin rangos y sin tamaño', async t => {
  const { srv, m } = await setup(t, { ranges: false });
  const d = m.add({ url: srv.url + '/e.bin' });
  await until(settled(d)); good(d);
  const raw = await listen((q, s) => { s.writeHead(200); s.write(data.subarray(0, 4e6)); s.end(data.subarray(4e6)); });
  t.after(raw.close);
  const d2 = m.add({ url: raw.url + '/f.bin' });
  await until(settled(d2)); good(d2);
});
test('archivo vacío', async t => {
  const { m } = await setup(t, {});
  const e = await listen((q, s) => { s.writeHead(q.headers.range ? 416 : 200, { 'Content-Length': 0 }); s.end(); });
  t.after(e.close);
  const d = m.add({ url: e.url + '/vacio.txt' });
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
  assert.equal(fs.statSync(d.path).size, 0);
});
test('no mezcla versiones si el archivo cambia en el servidor', async t => {
  const { srv, m } = await setup(t, { rate: () => 5e5 });
  const d = m.add({ url: srv.url + '/g.bin' });
  await until(() => m.get(d.id).done > 1e6);
  await m.pause(d.id);
  srv.etag = '"v2"'; srv.rate = null;
  m.resume(d.id);
  await until(settled(d));
  assert.equal(d.errorCode, 'changed');
  await m.restart(d.id);
  await until(settled(d)); good(d);
});
test('renueva un enlace caducado y rechaza el de otro archivo', async t => {
  let expired = false;
  const { srv, m } = await setup(t, { rate: () => 5e5, hook: (q, s) => { if (expired && q.url.includes('viejo')) { s.writeHead(403); s.end(); return true; } } });
  const other = await fileServer({ data: crypto.randomBytes(data.length), etag: '"x"' });
  t.after(other.close);
  const d = m.add({ url: srv.url + '/h.bin?viejo' });
  await until(() => m.get(d.id).done > 1e6);
  await m.pause(d.id);
  expired = true; srv.rate = null;
  m.resume(d.id);
  await until(settled(d));
  assert.match(d.error, /Renovar enlace/);
  await m.update(d.id, { url: other.url + '/h.bin' });
  await until(settled(d));
  assert.equal(d.errorCode, 'changed');
  const kept = m.get(d.id).done;
  assert.ok(kept > 1e6);
  srv.etag = '"otro-cdn"';
  await m.update(d.id, { url: srv.url + '/h.bin?nuevo' });
  await until(settled(d)); good(d);
});
test('suma incorrecta: no entrega el archivo', async t => {
  const { srv, m } = await setup(t, {});
  const d = m.add({ url: srv.url + '/i.bin', checksum: '0'.repeat(64) });
  await until(settled(d));
  assert.equal(d.errorCode, 'checksum');
  assert.ok(!fs.existsSync(d.path));
});
test('límite de velocidad', async t => {
  const { srv, m } = await setup(t, {}, { limit: 4 * 1024 * 1024 });
  const t0 = Date.now();
  const d = m.add({ url: srv.url + '/j.bin' });
  await until(settled(d)); good(d);
  assert.ok(Date.now() - t0 > 1600, 'tardó ' + (Date.now() - t0));
});
test('las cookies no se envían a otro origen al redirigir', async t => {
  const { srv, m } = await setup(t, {});
  const seen = [];
  const r = await listen((q, s) => { seen.push(q.headers.cookie); s.writeHead(302, { Location: srv.url + '/k.bin' }); s.end(); });
  t.after(r.close);
  const d = m.add({ url: r.url + '/k', cookies: 'secreto=1' });
  await until(settled(d)); good(d);
  assert.equal(seen[0], 'secreto=1');
  assert.ok(srv.log.every(x => !x.headers.cookie));
});
test('usa el proxy configurado', async t => {
  let used = 0;
  const proxy = await listen((q, s) => { used++; s.writeHead(200, { 'Content-Length': 4 }); s.end('hola'); });
  t.after(proxy.close);
  const { m } = await setup(t, {}, { proxy: proxy.url });
  const d = m.add({ url: 'http://servidor.invalid/x.txt' });
  await until(settled(d));
  assert.equal(d.state, 'done', d.error);
  assert.ok(used > 0);
});
test('la cola respeta el máximo simultáneo y el horario', async t => {
  const { srv, m } = await setup(t, { rate: () => 2e6 }, { maxActive: 1 });
  const a = m.add({ url: srv.url + '/1.bin' }), b = m.add({ url: srv.url + '/2.bin' }), c = m.add({ url: srv.url + '/3.bin', queue: 'scheduled' });
  assert.deepEqual([a.state, b.state, c.state], ['active', 'queued', 'queued']);
  await until(settled(b)); good(a); good(b);
  assert.notEqual(a.path, b.path);
  assert.equal(c.state, 'queued');
  const s = { enabled: true, start: '23:00', stop: '06:00', days: [1] }; // lunes por la noche
  assert.ok(inWindow(s, new Date(2026, 11, 28, 23, 30)));
  assert.ok(inWindow(s, new Date(2026, 11, 29, 5, 0)));
  assert.ok(!inWindow(s, new Date(2026, 11, 28, 5, 0)));
});
test('nombres, enlaces y sumas', () => {
  assert.equal(safeName('../../Windows/evil.exe'), 'evil.exe');
  assert.equal(safeName('..\\..\\a:b.txt'), 'a_b.txt');
  assert.equal(safeName('CON.txt'), '_CON.txt');
  assert.equal(safeName('..'), 'descarga');
  assert.equal(nameFromHeaders({ 'content-disposition': "attachment; filename*=UTF-8''a%C3%B1o%2F..%2Fx.pdf" }, 'http://a/b'), 'x.pdf');
  assert.equal(nameFromHeaders({ 'content-disposition': `attachment; filename="${Buffer.from('año.pdf').toString('latin1')}"` }, 'http://a/b'), 'año.pdf');
  assert.deepEqual(parseUrls('<\nhttp://a/x[08-10].jpg\nreferer: x\n>'), ['http://a/x08.jpg', 'http://a/x09.jpg', 'http://a/x10.jpg']);
  assert.deepEqual(parseUrls('magnet:?xt=urn:btih:ab&dn=Serie%20[01-20]\nmagnet:roto'), ['magnet:?xt=urn:btih:ab&dn=Serie%20[01-20]']);
  assert.throws(() => parseChecksum('xyz'));
});
