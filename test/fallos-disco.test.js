// Fallos del disco, cierres bruscos y archivos parciales dañados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Manager } from '../src/manager.js';
import { fileServer, sha, tmp, until } from './helpers.js';

const data = crypto.randomBytes(4 * 1024 * 1024);
async function setup(t, o = {}, settings = {}) {
  const srv = await fileServer({ data, etag: '"v1"', rate: () => 3e5, ...o }), dir = tmp(), m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, connections: 8, retries: 3, ...settings });
  t.after(async () => { await m.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { srv, m, dir };
}
const settled = d => () => ['done', 'error'].includes(d.state);
const good = d => { assert.equal(d.state, 'done', d.error); assert.equal(sha(fs.readFileSync(d.path)), sha(data)); };
const full = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };

test('un parcial recortado se completa sin dejar huecos', async t => {
  const { srv, m } = await setup(t);
  const d = m.add({ url: srv.url + '/a.zip' });
  await until(() => m.get(d.id).done > 2e6);
  await m.pause(d.id);
  fs.truncateSync(d.path + '.part', 1e6);
  srv.rate = null;
  m.resume(d.id);
  await until(settled(d)); good(d);
});
test('el disco se llena a mitad: lo dice y sigue al liberar espacio', async t => {
  const { srv, m } = await setup(t);
  const d = m.add({ url: srv.url + '/b.zip' }), x = m.get(d.id);
  await until(() => x.done > 1e6);
  x.fh.write = async () => full();
  await until(settled(d));
  assert.equal(d.errorCode, 'ENOSPC');
  assert.match(d.error, /Libera espacio/);
  assert.ok(x.done > 1e6 && !d.retryAt);
  srv.rate = null;
  m.resume(d.id);
  await until(settled(d)); good(d);
});
test('el disco lleno no tira el servicio: avisa y guarda la lista cuando puede', async t => {
  const { srv, m, dir } = await setup(t);
  const real = fs.writeFileSync, d = m.add({ url: srv.url + '/c.zip' });
  await until(() => m.get(d.id).done > 1e5);
  t.after(() => { fs.writeFileSync = real; });
  fs.writeFileSync = full;
  await m.checkpoint(); await m.checkpoint();
  assert.match(m.warning, /espacio/);
  fs.writeFileSync = real;
  await m.checkpoint();
  assert.equal(m.warning, null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'datos', 'downloads.json'))).length, 1);
});
test('no anota como guardados bytes que aún no están confirmados en el disco', async t => {
  const { srv, m, dir } = await setup(t);
  const d = m.add({ url: srv.url + '/d.zip' }), x = m.get(d.id);
  await until(() => x.fh && x.done > 1e6);
  x.fh.datasync = async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
  await m.checkpoint();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'datos', 'downloads.json')))[0];
  assert.equal(saved.segments.reduce((n, s) => n + s.pos - s.start, 0), 0);
});
test('un disco lento no retrasa el guardado de una lista normal, ni el de un archivo nuevo en una enorme', async t => {
  const { srv, m, dir } = await setup(t, { rate: () => 1e5 });
  const real = fs.writeFileSync, slow = (...a) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80); return real(...a); };
  const saved = d => JSON.parse(fs.readFileSync(path.join(dir, 'datos', 'downloads.json'))).find(x => x.id === d.id);
  t.after(() => { fs.writeFileSync = real; });
  fs.writeFileSync = slow;
  const a = m.add({ url: srv.url + '/lento.zip' });
  await until(() => m.get(a.id).fh && m.get(a.id).done > 1e5);
  await m.checkpoint();
  const before = saved(a).segments.reduce((n, s) => n + s.pos - s.start, 0);
  assert.ok(before > 0);
  await until(() => m.get(a.id).done > before + 1e5);
  await m.checkpoint();
  assert.ok(saved(a).segments.reduce((n, s) => n + s.pos - s.start, 0) > before);

  await m.batch(() => { for (let i = 0; i < 600; i++) m.add({ url: srv.url + '/n' + i }).state = 'paused'; });
  await until(() => saved({ id: a.id }) && m.items.size === 601);
  const b = m.add({ url: srv.url + '/nuevo.zip' });
  await until(() => m.get(b.id).fh);
  await m.checkpoint();
  assert.equal(saved(b).path, b.path);
});
test('la carpeta de un disco desconectado se explica', { skip: process.platform !== 'win32' }, async t => {
  const { srv, m } = await setup(t);
  const letter = [...'QRSTUVWXYZ'].find(l => !fs.existsSync(l + ':\\'));
  const d = m.add({ url: srv.url + '/e.zip', dir: letter + ':\\Descargas' });
  await until(settled(d));
  assert.match(d.error, /carpeta de destino no está disponible/);
});
test('al terminar espera a que un antivirus suelte el archivo', async t => {
  const { srv, m } = await setup(t, { rate: null });
  const real = fs.promises.rename; let n = 0;
  t.after(() => { fs.promises.rename = real; });
  fs.promises.rename = async (a, b) => { if (n++ < 3) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(a, b); };
  const d = m.add({ url: srv.url + '/f.zip' });
  await until(settled(d)); good(d);
});
test('matar el programa a media descarga, varias veces, no daña el archivo', async t => {
  const srv = await fileServer({ data, etag: '"v1"', rate: () => 1.2e5 }), dir = tmp(), code = `
    import { Manager } from ${JSON.stringify(new URL('../src/manager.js', import.meta.url).href)};
    const m = new Manager(process.argv[1]);
    if (!m.items.size) { m.setSettings({ dir: process.argv[2], connections: 6 }); m.add({ url: process.argv[3] }); }
    setInterval(() => m.checkpoint(), 60);
    setInterval(() => { const [x] = m.items.values(); process.stdout.write(x.d.state + ' ' + x.done + ' ' + (x.d.error ?? '').replaceAll(' ', '_') + ' ' + (x.d.retryAt ?? '') + '\\n'); }, 30);`;
  t.after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
  let last = 0;
  for (let i = 0; i < 6; i++) {
    if (i === 5) srv.rate = null;
    const p = spawn(process.execPath, ['--input-type=module', '-e', code, path.join(dir, 'datos'), dir, srv.url + '/g.zip'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; p.stdout.on('data', b => { out += b; });
    const now = () => out.trim().split('\n').at(-1).split(' ');
    await until(() => i === 5 ? now()[0] === 'done' : +now()[1] > last + 2e5).catch(e => { throw new Error(`${e.message} en la vuelta ${i}: ${now().join(' ')}`); });
    last = +now()[1];
    const gone = new Promise(r => p.on('exit', r));
    p.kill('SIGKILL'); await gone;
  }
  assert.equal(sha(fs.readFileSync(path.join(dir, 'Comprimidos', 'g.zip'))), sha(data));
});
