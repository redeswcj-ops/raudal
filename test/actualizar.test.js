import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { newer, Updater } from '../src/update.js';
import { listen, sha, tmp } from './helpers.js';

async function setup(t, { latest = '0.5.0', sum, installed = true, run } = {}) {
  const exe = crypto.randomBytes(2e6), dir = tmp(), ran = [];
  const srv = await listen((q, s) => {
    if (q.url === '/releases/latest') { s.writeHead(302, { Location: '/releases/tag/v' + latest }); return s.end(); }
    if (q.url.startsWith('/releases/tag/')) return s.end('página');
    if (q.url.endsWith('/v' + latest + '/Instalar-Raudal.exe')) { s.writeHead(200, { 'Content-Length': exe.length }); return s.end(exe); }
    if (q.url.endsWith('.sha256')) return s.end(sum ?? sha(exe) + '  Instalar-Raudal.exe\n');
    s.writeHead(404); s.end();
  });
  const u = new Updater({ version: '0.4.0', dir, settings: { proxy: '' }, repo: srv.url, name: 'Instalar-Raudal.exe', installed, run: run ?? (f => ran.push(sha(fs.readFileSync(f)))) });
  t.after(() => { u.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { u, exe, ran, dir };
}

test('compara versiones por número', () => {
  assert.ok(newer('0.10.0', '0.9.9')); assert.ok(newer('1.0.0', '0.99.0'));
  assert.ok(!newer('0.4.0', '0.4.0')); assert.ok(!newer('0.3.9', '0.4.0'));
});
test('avisa e instala solo un instalador íntegro', async t => {
  const { u, exe, ran } = await setup(t);
  assert.equal((await u.check()).version, '0.5.0');
  await u.install();
  assert.deepEqual(ran, [sha(exe)]);
  assert.equal(u.state.error, '');
});
test('no ejecuta un instalador que no coincide con su suma, y lo borra', async t => {
  for (const sum of ['0'.repeat(64), 'no es una suma']) {
    const { u, ran, dir } = await setup(t, { sum });
    await u.check(); await u.install();
    assert.deepEqual(ran, []);
    assert.match(u.state.error, /suma de verificación/);
    assert.ok(!fs.existsSync(path.join(dir, 'actualizacion')));
  }
});
test('no avisa de la misma versión ni de una anterior, y desde el código solo informa', async t => {
  for (const latest of ['0.4.0', '0.3.0']) assert.equal(await (await setup(t, { latest })).u.check(), null);
  const { u, ran } = await setup(t, { installed: false });
  assert.equal((await u.check()).installable, false);
  await assert.rejects(u.install());
  assert.deepEqual(ran, []);
});
test('si el instalador falla, lo dice y se puede reintentar', async t => {
  let n = 0;
  const { u } = await setup(t, { run: () => { if (!n++) throw new Error('El instalador no pudo terminar'); } });
  await u.check(); await u.install();
  assert.equal(u.state.error, 'El instalador no pudo terminar');
  await u.install();
  assert.equal(u.state.error, ''); assert.equal(n, 2);
});
