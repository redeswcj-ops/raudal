// Fallos de la red y de los servidores: ninguna descarga puede acabar dañada ni quedarse sin explicación.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Manager } from '../src/manager.js';
import { fileServer, listen, sha, tmp, until } from './helpers.js';

const data = crypto.randomBytes(4 * 1024 * 1024);
async function manager(t, settings = {}, ctx = {}) {
  const dir = tmp(), m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, connections: 8, retries: 3, ...settings });
  Object.assign(m.ctx, { retryMs: 300, respawnMs: 300, ...ctx });
  t.after(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { m, dir };
}
async function server(t, o) { const s = await fileServer({ data, etag: '"v1"', ...o }); t.after(s.close); return s; }
const settled = d => () => ['done', 'error'].includes(d.state);
const good = (d, want = data) => { assert.equal(d.state, 'done', d.error); assert.equal(sha(fs.readFileSync(d.path)), sha(want)); };

/** Un «cable» que se puede desenchufar entre el programa y el servidor. */
async function cable(t, port) {
  const c = { on: true, all: new Set(), peak: 0 };
  const s = net.createServer(a => {
    if (!c.on) return a.resetAndDestroy();
    const b = net.connect(port, '127.0.0.1');
    c.all.add(a); c.peak = Math.max(c.peak, c.all.size);
    a.pipe(b); b.pipe(a);
    for (const x of [a, b]) { x.on('error', () => {}); x.on('close', () => { c.all.delete(a); a.destroy(); b.destroy(); }); }
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.close(); for (const a of c.all) a.destroy(); });
  return Object.assign(c, { url: `http://127.0.0.1:${s.address().port}`, cut() { c.on = false; c.peak = 0; for (const a of c.all) a.resetAndDestroy(); } });
}

test('un corte largo de red se reintenta solo y sigue donde estaba', async t => {
  const srv = await server(t, { rate: () => 2e5 }), { m } = await manager(t, { retries: 1 }), w = await cable(t, +new URL(srv.url).port);
  const d = m.add({ url: w.url + '/a.zip' });
  await until(() => m.get(d.id).done > 1e6);
  w.cut();
  await until(() => d.retryAt);
  assert.equal(d.state, 'queued');
  assert.match(d.error, /conexión/);
  assert.ok(m.get(d.id).done > 1e6);
  srv.rate = null; w.on = true;
  await until(settled(d)); good(d);
  assert.ok(!d.retryAt && !d.error);
});
test('tras un corte breve se recuperan todas las conexiones', async t => {
  const srv = await server(t, { rate: () => 1.5e5 }), { m } = await manager(t, { retries: 8 }), w = await cable(t, +new URL(srv.url).port);
  const d = m.add({ url: w.url + '/b.zip' });
  await until(() => w.all.size >= 8);
  w.cut(); await new Promise(r => setTimeout(r, 900)); w.on = true;
  await until(() => w.peak >= 6);
  srv.rate = null;
  await until(settled(d)); good(d);
});
test('una conexión que se queda muda se corta y se repite', async t => {
  let mute = 3;
  const srv = await server(t, { hook: (q, s) => { if (mute-- > 0) { s.writeHead(206, { 'Content-Range': (r => `bytes ${r[1]}-${r[2] || data.length - 1}/${data.length}`)(/(\d+)-(\d*)/.exec(q.headers.range)), ETag: '"v1"' }); s.flushHeaders(); return true; } } });
  const { m } = await manager(t, {}, { idleMs: 600 });
  const d = m.add({ url: srv.url + '/m.zip' });
  await until(settled(d)); good(d);
});
test('un servidor sin reanudación que siempre corta termina en error, no en un bucle', async t => {
  const srv = await server(t, { ranges: false, cut: (id, sent) => sent > 1e6 }), { m } = await manager(t, { retries: 2 }, { retryMs: 5 });
  const d = m.add({ url: srv.url + '/c.zip' });
  await until(() => d.state === 'error' && d.tries > 5, 90000);
  assert.equal(d.state, 'error');
  assert.ok(srv.log.length <= 20, 'peticiones: ' + srv.log.length);
  assert.ok(!fs.existsSync(d.path));
});
test('sin reanudación, cortar cada vez un poco más tarde no cuenta como avance', async t => {
  const srv = await server(t, { ranges: false, cut: (id, sent) => sent > 1e6 + id * 70000 }), { m } = await manager(t, { retries: 2 }, { retryMs: 5 });
  const d = m.add({ url: srv.url + '/c2.zip' });
  await until(() => d.state === 'error' && d.tries > 5, 90000);
  assert.equal(d.state, 'error');
  // El avance real, de vez en cuando, sí renueva los intentos; sin el margen no terminaría.
  assert.ok(srv.log.length <= 30, 'peticiones: ' + srv.log.length);
});
test('servidor sin reanudación que corta una vez: se repite entera y queda bien', async t => {
  const srv = await server(t, { ranges: false, cut: (id, sent) => id === 0 && sent > 1e6 }), { m } = await manager(t);
  const d = m.add({ url: srv.url + '/c1.zip' });
  await until(settled(d)); good(d);
});
test('el servidor anuncia más tamaño del que envía', async t => {
  const s = await listen((q, r) => { r.writeHead(200, { 'Content-Length': 3e6 }); r.write(data.subarray(0, 2e6), () => r.destroy()); });
  t.after(s.close);
  const { m } = await manager(t, { retries: 1 }, { retryMs: 5 });
  const d = m.add({ url: s.url + '/d.zip' });
  await until(settled(d));
  assert.equal(d.state, 'error');
  assert.ok(d.error.length > 20 && !fs.existsSync(d.path), d.error);
});
test('una página web en lugar del archivo no se guarda como archivo', async t => {
  const s = await listen((q, r) => { if (q.url === '/login') { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end('<h1>Entra</h1>'); } else { r.writeHead(302, { Location: '/login' }); r.end(); } });
  t.after(s.close);
  const { m } = await manager(t);
  const d = m.add({ url: s.url + '/programa.zip?token=1' });
  await until(settled(d));
  assert.equal(d.errorCode, 'page');
  assert.match(d.error, /página web/);
  const w = m.add({ url: s.url + '/login' }); // el enlace es una página y no lo parece
  await until(settled(w));
  assert.equal(w.errorCode, 'page');
  assert.match(w.error, /lleva a una página web/);
  assert.ok(!w.path && !w.retryAt);
  for (const o of [{ url: s.url + '/login', name: 'entrada.html' }, { url: s.url + '/guia.html' }]) { // pedida como tal sí
    const p = m.add(o);
    await until(settled(p));
    assert.equal(p.state, 'done', p.error);
  }
});
/** Servidor que escribe la respuesta tal cual, sin pasar por el módulo http. */
async function raw(t, reply) {
  const c = { n: 0 }, s = net.createServer(a => { a.on('error', () => {}); a.once('data', q => { c.n++; a.end(reply(q.toString('latin1'))); }); });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  return Object.assign(c, { url: `http://127.0.0.1:${s.address().port}` });
}
test('una cabecera mal terminada se lee igual que en el navegador', async t => {
  const { m } = await manager(t);
  const file = await raw(t, q => {
    const r = /Range: bytes=(\d+)-(\d*)/i.exec(q), a = +r[1], b = r[2] ? +r[2] : data.length - 1;
    return Buffer.concat([Buffer.from(`HTTP/1.1 206 Partial Content\r\nX-Rota: 1\nETag: "v1"\r\nContent-Range: bytes ${a}-${b}/${data.length}\r\nContent-Length: ${b - a + 1}\r\n\r\n`), data.subarray(a, b + 1)]);
  });
  const d = m.add({ url: file.url + '/a.zip' });
  await until(settled(d)); good(d);
  const web = await raw(t, () => 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nX-Rota: 1\nContent-Length: 2\r\n\r\nhi');
  const p = m.add({ url: web.url + '/t/5wi3' });
  await until(settled(p));
  assert.equal(p.errorCode, 'page');
  assert.equal(web.n, 2);
});
test('una respuesta ilegible no se confunde con un corte ni se reintenta', async t => {
  const { m } = await manager(t), s = await raw(t, () => 'esto no es HTTP\r\n\r\n');
  const d = m.add({ url: s.url + '/a.zip' });
  await until(settled(d));
  assert.equal(d.errorCode, 'reply');
  assert.match(d.error, /no puede leer/);
  assert.equal(s.n, 2);
});
test('reanudar con el enlace caducado avisa y conserva lo descargado', async t => {
  const srv = await server(t, { rate: () => 2e5 }), { m } = await manager(t);
  const d = m.add({ url: srv.url + '/e.zip' });
  await until(() => m.get(d.id).done > 5e5);
  await m.pause(d.id);
  const before = m.get(d.id).done;
  srv.hook = (q, s) => { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end('<p>caducado'); return true; };
  m.resume(d.id);
  await until(settled(d));
  assert.equal(d.errorCode, 'page');
  assert.ok(m.get(d.id).done >= before);
  srv.hook = null; srv.rate = null;
  m.resume(d.id);
  await until(settled(d)); good(d);
});
test('el enlace temporal al que redirige caduca a mitad: pide otro', async t => {
  let turn = 1;
  const srv = await server(t, { rate: () => 3e5, hook: (q, s) => {
    const k = /k=(\d+)/.exec(q.url)?.[1];
    if (!k) { s.writeHead(302, { Location: '/real.zip?k=' + turn }); s.end(); return true; }
    if (+k !== turn) { s.writeHead(403); s.end(); return true; }
  }, cut: (id, sent) => turn === 1 && sent > 2e5 && (turn = 2) });
  const { m } = await manager(t);
  const d = m.add({ url: srv.url + '/f.zip' });
  await until(settled(d)); good(d);
});
test('réplicas con distinta ETag y la misma fecha no se toman por otro archivo', async t => {
  const srv = await server(t, { rate: () => 5e5 });
  let n = 0;
  Object.defineProperty(srv, 'etag', { get: () => `"nodo${n++ % 7}"` });
  srv.headers = { 'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT' };
  const { m } = await manager(t);
  const d = m.add({ url: srv.url + '/g.zip' });
  await until(settled(d)); good(d);
});
test('un servidor que ignora If-Range no consigue mezclar dos versiones', async t => {
  let cur = data, tag = '"v1"';
  const s = await listen(async (q, r) => {
    const m = /(\d+)-(\d*)/.exec(q.headers.range), a = +m[1], b = m[2] ? +m[2] + 1 : cur.length, body = cur;
    r.writeHead(206, { ETag: tag, 'Content-Range': `bytes ${a}-${b - 1}/${cur.length}`, 'Content-Length': b - a });
    for (let p = a; p < b && !r.destroyed; p += 8192) { r.write(body.subarray(p, Math.min(b, p + 8192))); await new Promise(k => setTimeout(k, 20)); }
    r.end();
  });
  t.after(s.close);
  const { m } = await manager(t, { connections: 2 });
  const d = m.add({ url: s.url + '/h.zip' });
  await until(() => m.get(d.id).done > 3e5);
  await m.pause(d.id);
  cur = crypto.randomBytes(data.length); tag = '"v2"';
  m.resume(d.id);
  await until(settled(d));
  assert.equal(d.errorCode, 'changed');
});
test('sin ETag ni fecha, comprueba los bytes antes de reanudar', async t => {
  const srv = await server(t, { etag: undefined, rate: () => 3e5 }), { m } = await manager(t);
  const d = m.add({ url: srv.url + '/i.zip' });
  await until(() => m.get(d.id).done > 5e5);
  await m.pause(d.id);
  const old = srv.data;
  srv.data = crypto.randomBytes(data.length);
  m.resume(d.id);
  await until(settled(d));
  assert.equal(d.errorCode, 'changed');
  srv.data = old; srv.rate = null;
  m.resume(d.id);
  await until(settled(d)); good(d);
});
test('descomprime lo que el servidor comprime sin pedírselo, salvo los .gz', async t => {
  const text = Buffer.from('línea de texto\n'.repeat(50000)), gz = zlib.gzipSync(text);
  const s = await listen((q, r) => { r.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Length': gz.length }); r.end(gz); });
  t.after(s.close);
  const { m } = await manager(t);
  const a = m.add({ url: s.url + '/datos.csv' }), b = m.add({ url: s.url + '/datos.csv.gz' });
  await until(() => settled(a)() && settled(b)());
  good(a, text); good(b, gz);
});
test('un servidor que entrega cada petición a trozos no frena la descarga', async t => {
  const s = await listen((q, r) => {
    const m = /(\d+)-(\d*)/.exec(q.headers.range), a = +m[1], b = Math.min(a + 262144, m[2] ? +m[2] + 1 : data.length);
    r.writeHead(206, { ETag: '"v1"', 'Content-Range': `bytes ${a}-${b - 1}/${data.length}`, 'Content-Length': b - a }); r.end(data.subarray(a, b));
  });
  t.after(s.close);
  const { m } = await manager(t, { connections: 1, retries: 0 });
  const d = m.add({ url: s.url + '/j.zip' });
  await until(settled(d), 3000); good(d);
});
test('un servidor caído se reintenta, y se puede cancelar o forzar', async t => {
  let down = true;
  const srv = await server(t, { hook: (q, s) => { if (down) { s.writeHead(502); s.end(); return true; } } }), { m } = await manager(t, { retries: 1 }, { retryMs: 60000 });
  const d = m.add({ url: srv.url + '/k.zip' });
  await until(() => d.retryAt);
  assert.match(d.error, /502/);
  await m.pause(d.id);
  assert.ok(d.state === 'paused' && !d.retryAt && !d.error);
  m.resume(d.id);
  await until(() => d.retryAt);
  down = false;
  m.resume(d.id);
  await until(settled(d)); good(d);
});
test('una dirección que no existe acaba en error con un mensaje claro', async t => {
  const { m } = await manager(t, {}, { retryMs: 5 });
  const d = m.add({ url: 'http://no-existe.invalid/x.zip' });
  await until(settled(d));
  assert.equal(d.state, 'error');
  assert.match(d.error, /No se encontró el servidor/);
});
