import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { canExtract, extract, partOf } from '../src/extract.js';
import { Manager } from '../src/manager.js';
import { zip } from '../scripts/extension.js';
import { fileServer, tmp, until } from './helpers.js';

const dir = t => { const d = tmp(); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const put = (d, name, data) => { const f = path.join(d, name); fs.writeFileSync(f, data); return f; };
const tree = d => fs.readdirSync(d, { recursive: true }).filter(f => fs.statSync(path.join(d, f)).isFile()).map(f => f.replaceAll('\\', '/')).sort();
const none = d => assert.deepEqual(fs.readdirSync(d).filter(f => f.startsWith('.raudal-')), [], 'no deja la carpeta provisional');
const big = crypto.randomBytes(700000);

/** TAR mínimo: [nombre, datos, tipo, enlace]. */
function tar(list) {
  const out = [];
  for (const [name, data = '', type = '0', link = ''] of list) {
    const b = Buffer.from(data), h = Buffer.alloc(512);
    h.write(name, 0); h.write('0000644\0', 100); h.write(b.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148);
    h.write(type, 156); h.write(link, 157); h.write('ustar\x0000', 257, 'latin1');
    h.write(h.reduce((n, c) => n + c, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h, b, Buffer.alloc((512 - b.length % 512) % 512));
  }
  return Buffer.concat([...out, Buffer.alloc(1024)]);
}

test('sabe qué archivos se pueden descomprimir', () => {
  for (const n of ['a.zip', 'A.ZIP', 'a.rar', 'a.7z', 'a.tar', 'a.tar.gz', 'a.tgz', 'a.txt.gz', 'x.part1.rar', 'x.part01.rar']) assert.ok(canExtract(n), n);
  for (const n of ['a.iso', 'a.exe', 'x.part2.rar', 'zip', '', undefined]) assert.ok(!canExtract(n), n);
  assert.deepEqual(partOf('Mi.part03.rar'), { base: 'mi', n: 3 });
});

test('descomprime un ZIP con acentos, carpetas y archivos vacíos', async t => {
  const d = dir(t), seen = [];
  const f = put(d, 'cosas.zip', zip({ 'uno.bin': big, 'carpeta ñ/日本/añó.txt': Buffer.from('hola'), 'vacío.txt': Buffer.alloc(0) }));
  const r = await extract(f, { progress: n => seen.push(n) });
  assert.equal(r.path, path.join(d, 'cosas'));
  assert.equal(r.files, 3);
  assert.deepEqual(tree(r.path), ['carpeta ñ/日本/añó.txt', 'uno.bin', 'vacío.txt'].sort());
  assert.ok(big.equals(fs.readFileSync(path.join(r.path, 'uno.bin'))));
  assert.equal(seen.at(-1), 1);
  assert.equal((await extract(f)).path, path.join(d, 'cosas (1)'), 'no pisa lo que ya había');
  if (process.platform === 'win32') assert.match(fs.readFileSync(path.join(r.path, 'uno.bin') + ':Zone.Identifier', 'utf8'), /ZoneId=3/);
  none(d);
});

test('una sola carpeta o un solo archivo no se envuelven en otra carpeta', async t => {
  const d = dir(t);
  assert.equal((await extract(put(d, 'a.zip', zip({ 'juego/x.txt': Buffer.from('1'), 'juego/y.txt': Buffer.from('2') })))).path, path.join(d, 'juego'));
  assert.equal((await extract(put(d, 'b.zip', zip({ 'foto.jpg': Buffer.from('1') })))).path, path.join(d, 'foto.jpg'));
  assert.equal((await extract(put(d, 'c.zip', zip({ 'foto.jpg': Buffer.from('2') })))).path, path.join(d, 'foto (1).jpg'));
});

test('un ZIP no puede escribir fuera de su carpeta', async t => {
  const d = dir(t);
  for (const n of ['../fuera.txt', 'a/../../fuera.txt', '..\\fuera.txt']) {
    await assert.rejects(extract(put(d, 'malo.zip', zip({ 'bien.txt': Buffer.from('x'), [n]: Buffer.from('x') }))), { code: 'unsafe' });
  }
  const r = await extract(put(d, 'raro.zip', zip({ '/abs.txt': Buffer.from('1'), 'C:\\win.txt': Buffer.from('2'), 'con.txt': Buffer.from('3') })));
  assert.deepEqual(tree(r.path), ['C_/win.txt', '_con.txt', 'abs.txt'].sort());
  assert.ok(!fs.existsSync(path.join(d, 'fuera.txt')) && !fs.existsSync(path.join(d, '..', 'fuera.txt')));
  none(d);
});

test('avisa de un ZIP dañado, con contraseña o que miente sobre su tamaño', async t => {
  const d = dir(t), ok = zip({ 'a.bin': big });
  await assert.rejects(extract(put(d, 'corto.zip', ok.subarray(0, 300000))), { code: 'corrupt' });
  const bad = Buffer.from(ok); bad[400000] ^= 255;
  await assert.rejects(extract(put(d, 'bit.zip', bad)), { code: 'corrupt' });
  const at = ok.lastIndexOf(Buffer.from('PK\x01\x02')), locked = Buffer.from(ok); locked[at + 8] |= 1;
  await assert.rejects(extract(put(d, 'clave.zip', locked)), { code: 'password' });
  const small = Buffer.from(ok); small.writeUInt32LE(1000, at + 24);
  await assert.rejects(extract(put(d, 'miente.zip', small)), { code: 'corrupt' });
  await assert.rejects(extract(put(d, 'vacio.zip', '')), { code: 'corrupt' });
  await assert.rejects(extract(path.join(d, 'no.zip')), { code: 'missing' });
  const huge = Buffer.from(ok); // dice ocupar 4 PB: no se empieza
  huge.writeUInt32LE(0xfffffffe, at + 24);
  const st = fs.statfsSync(d);
  if (st.bavail * st.bsize < 4e9) await assert.rejects(extract(put(d, 'enorme.zip', huge)), { code: 'full' });
  none(d);
});

// Hechos con WinRAR; dentro hay un texto con «hola hola hola hola»
const LOCKED = {
  'aes.zip': ['clave 1', 'UEsDBBQACQBjAFBlnl0TPrGAJQAAABQAAAAKAB8AaG9sYSCkLnR4dAGZBwABAEFFAwgAdXAQAAEY8nUpaG9sYSDDsS50eHQIHsXSNWxiFXBi3JILshNEbVRWprgDugOV74xbrtQYUzCwAuD8UEsHCBM+sYAlAAAAFAAAAFBLAQIfABQACQBjAFBlnl0TPrGAJQAAABQAAAAKAEMAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BAZkHAAEAQUUDCAB1cBAAARjydSlob2xhIMOxLnR4dFBLBQYAAAAAAQABAHsAAAB8AAAAAAA='],
  'aes-ñ.zip': ['cláve ñ1', 'UEsDBBQACQBjAFBlnl0TPrGAJQAAABQAAAAKAB8AaG9sYSCkLnR4dAGZBwABAEFFAwgAdXAQAAEY8nUpaG9sYSDDsS50eHQW8MzwUzz1jsCv8fzGaXMcJrxNLe/xF1rf3vIUTHS4NVw2KY08UEsHCBM+sYAlAAAAFAAAAFBLAQIfABQACQBjAFBlnl0TPrGAJQAAABQAAAAKAEMAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BAZkHAAEAQUUDCAB1cBAAARjydSlob2xhIMOxLnR4dFBLBQYAAAAAAQABAHsAAAB8AAAAAAA='],
  'viejo.zip': ['clave1', 'UEsDBBQACQAIAFBlnl0TPrGAFQAAABQAAAAKABQAaG9sYSCkLnR4dHVwEAABGPJ1KWhvbGEgw7EudHh0IhJLfc4UrV/kwgoVcT3PnumXBXClUEsHCBM+sYAVAAAAFAAAAFBLAQIfABQACQAIAFBlnl0TPrGAFQAAABQAAAAKADgAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BdXAQAAEY8nUpaG9sYSDDsS50eHRQSwUGAAAAAAEAAQBwAAAAYQAAAAAA'],
  'viejo-ñ.zip': ['cláve ñ1', 'UEsDBBQACQAIAFBlnl0TPrGAFQAAABQAAAAKABQAaG9sYSCkLnR4dHVwEAABGPJ1KWhvbGEgw7EudHh08j4+017NPhBCadouzXKdq71jB+seUEsHCBM+sYAVAAAAFAAAAFBLAQIfABQACQAIAFBlnl0TPrGAFQAAABQAAAAKADgAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BdXAQAAEY8nUpaG9sYSDDsS50eHRQSwUGAAAAAAEAAQBwAAAAYQAAAAAA'],
};
test('abre un ZIP con la contraseña escrita o con una guardada', async t => {
  const d = dir(t);
  for (const [name, [password, data]] of Object.entries(LOCKED)) {
    const f = put(d, name, Buffer.from(data, 'base64'));
    await assert.rejects(extract(f), { code: 'password', message: 'El archivo pide una contraseña' });
    await assert.rejects(extract(f, { password: 'mala', saved: ['otra'] }), { code: 'password', message: 'La contraseña no es correcta' });
    for (const o of [{ password: ` ${password}` }, { password: 'mala', saved: ['otra', password] }]) {
      const r = await extract(f, o);
      assert.equal(r.password, password);
      assert.equal(fs.readFileSync(r.path, 'utf8'), 'hola hola hola hola\n');
    }
    const bad = Buffer.from(data, 'base64'); bad[bad.lastIndexOf('PK\x07\x08') - 1] ^= 1; // la firma de AES o el último dato
    await assert.rejects(extract(put(d, 'mal.zip', bad), { password }), { code: name.startsWith('aes') ? 'corrupt' : 'password' });
  }
  none(d);
});

test('la contraseña que sirve se guarda cifrada y abre los siguientes', async t => {
  const [password, data] = LOCKED['aes.zip'], { d, m, add } = await manager(t, { extract: 'always' }, Buffer.from(data, 'base64'));
  const all = () => JSON.stringify([m.publicSettings(), m.list?.() ?? [...m.items.values()].map(x => x.d)]);
  const c = await add('c.zip');
  const a = await add('a.zip'), ends = (i, s) => until(() => i.unpack?.state === s);
  await ends(a, 'error');
  assert.equal(a.unpack.code, 'password');
  m.extract(a.id, { password: 'mala1', remember: true });
  await until(() => a.unpack.error === 'La contraseña no es correcta');
  assert.equal(m.publicSettings().archivePasswords, 0, 'una mala no se guarda');
  m.extract(a.id, { password });
  await ends(a, 'done');
  assert.equal(m.publicSettings().archivePasswords, 0, 'sin permiso no se guarda');
  m.extract(a.id, { password, remember: true });
  await until(() => m.publicSettings().archivePasswords === 1);
  await ends(c, 'done'); // esperaba una contraseña y se vuelve a intentar solo
  const b = await add('b.zip');
  await ends(b, 'done');
  assert.ok(!all().includes(password));
  m.setSettings({ addPasswords: 'otra\n\n  y otra \r\nclave 1' });
  assert.deepEqual(m.settings.archivePasswords.map(p => p.password), ['otra', 'y otra', password]);
  m.extract(b.id);
  await until(() => m.settings.archivePasswords[0].password === password);
  await m.flush?.();
  if (process.platform === 'win32') for (const f of ['settings.json', 'downloads.json']) assert.ok(!fs.readFileSync(path.join(d, 'datos', f), 'utf8').includes(password), f);
  m.setSettings({ forgetPasswords: true });
  const e = await add('e.zip');
  await ends(e, 'error');
  m.setSettings({ addPasswords: password });
  await ends(e, 'done');
  m.setSettings({ forgetPasswords: true });
  assert.equal(m.publicSettings().archivePasswords, 0);
});

test('abre un RAR con contraseña', { skip: process.platform !== 'win32' || !fs.existsSync('C:/Program Files/WinRAR/UnRAR.exe') }, async t => {
  const d = dir(t), f = put(d, 'a.rar', Buffer.from('UmFyIRoHAQAzkrXlCgEFBgAFAQGAgABhNMT9WAIDPKAABJQAIDtQ24eAAwALaG9sYSDDsS50eHQwAQADDyJoCq0D+7BW8yEwTnsvjX2A3+3o3AP+MBCWXUX9amKc9N1T8SxZl4/DpIKSCgMCrk1m21KY3QEGbGh+N0nelAvw5rIi7WSwg5Kzgfce1Ef0U6mr7EOO+R13VlEDBQQA', 'base64'));
  await assert.rejects(extract(f), { code: 'password' });
  await assert.rejects(extract(f, { password: 'mala' }), { code: 'password', message: 'La contraseña no es correcta' });
  assert.equal((await extract(f, { saved: ['otra', 'clave1'] })).password, 'clave1');
  none(d);
});

test('descomprime TAR, TAR.GZ y GZ', async t => {
  const d = dir(t), list = [['p/', '', '5'], ['p/a.bin', big], ['p/b.txt', 'hola']];
  for (const [n, b] of [['x.tar', tar(list)], ['x.tar.gz', zlib.gzipSync(tar(list))], ['x.tgz', zlib.gzipSync(tar(list))]]) {
    const r = await extract(put(d, n, b));
    assert.deepEqual(tree(r.path), ['a.bin', 'b.txt'], n);
    assert.ok(big.equals(fs.readFileSync(path.join(r.path, 'a.bin'))));
  }
  const r = await extract(put(d, 'notas.txt.gz', zlib.gzipSync('hola')));
  assert.equal(fs.readFileSync(r.path, 'utf8'), 'hola');
  assert.equal(path.basename(r.path), 'notas.txt');
  await assert.rejects(extract(put(d, 'roto.tar.gz', zlib.gzipSync(tar(list)).subarray(0, 300000))), { code: 'corrupt' });
  none(d);
});

test('en un TAR, los nombres largos y los enlaces se tratan bien', { skip: process.platform !== 'win32' }, async t => {
  const d = dir(t), long = 'ñ'.repeat(70) + '/' + 'x'.repeat(90) + '.txt';
  const line = ` path=${long}\n`, len = Buffer.byteLength(line), pax = (len + String(len + 3).length) + line;
  const r = await extract(put(d, 'x.tar', tar([['pax', pax, 'x'], ['corto', '1'], ['b', '2'], ['copia', '', '1', 'b'], ['enlace', '', '2', '/etc']])));
  assert.deepEqual(tree(r.path), ['b', 'copia', long].sort());
  assert.equal(fs.readFileSync(path.join(r.path, 'copia'), 'utf8'), '2');
  assert.equal(r.skipped, 1);
  await assert.rejects(extract(put(d, 'm.tar', tar([['../fuera', '1']]))), { code: 'unsafe' });
});

test('sin programa para RAR lo explica, y una parte suelta no se da por buena', async t => {
  const d = dir(t), rar = Buffer.concat([Buffer.from('Rar!\x1a\x07\x01\x00', 'latin1'), Buffer.from([1, 2, 3, 4, 5, 1, 0, 1, 0]), Buffer.alloc(64)]);
  await assert.rejects(extract(put(d, 'a.rar', rar), { tools: async () => [] }), { code: 'tool' });
  await assert.rejects(extract(put(d, 'b.part1.rar', rar), { tools: async () => [{ id: 'tar', exe: process.execPath }] }), { code: 'tool' });
  none(d);
});

test('se puede cancelar a medias', async t => {
  const d = dir(t), f = put(d, 'a.zip', zip({ 'a.bin': big, 'b.bin': big })), ac = new AbortController();
  await assert.rejects(extract(f, { signal: ac.signal, progress: () => ac.abort() }), { name: 'AbortError' });
  assert.deepEqual(fs.readdirSync(d), ['a.zip']);
});

async function manager(t, settings, data = zip({ 'a.txt': Buffer.from('1'), 'b.txt': Buffer.from('2') })) {
  const d = dir(t), srv = await fileServer({ data, etag: '"1"' }), m = new Manager(path.join(d, 'datos'));
  m.setSettings({ dir: d, useCategories: false, ...settings });
  t.after(async () => { await m.close(); srv.close(); });
  return { d, m, srv, add: async (name, url = srv.url + '/' + name) => { const i = m.add({ url, name }); await until(() => i.state === 'done'); return i; } };
}

test('al terminar pregunta, descomprime solo o no hace nada, según el ajuste', async t => {
  const { d, m, add } = await manager(t);
  const a = await add('a.zip');
  assert.equal(a.unpack.state, 'offer');
  await m.skipExtract(a.id);
  assert.equal(a.unpack, undefined);
  m.extract(a.id);
  await until(() => a.unpack.state === 'done');
  assert.equal(a.unpack.path, path.join(d, 'a'));
  assert.ok(fs.existsSync(a.path));
  assert.equal((await add('no.bin')).unpack, undefined);
  assert.throws(() => m.extract([...m.items.values()].at(-1).d.id), /no se puede descomprimir/);
  m.setSettings({ extract: 'never' });
  assert.equal((await add('b.zip')).unpack, undefined);
  m.setSettings({ extract: 'always', extractDelete: true });
  const c = await add('c.zip');
  await until(() => c.unpack.state === 'done' && c.unpack.deleted);
  assert.ok(!fs.existsSync(c.path) && fs.existsSync(path.join(d, 'c', 'a.txt')));
  await m.restart(c.id);
  assert.equal(c.unpack, undefined);
});

test('un RAR en partes espera a tenerlas todas', async t => {
  const { m, srv, add } = await manager(t, { extract: 'always' });
  const calls = [];
  m.ctx.extract = async f => { calls.push(path.basename(f)); return { path: f, files: 1, skipped: 0 }; };
  const late = m.add({ url: srv.url + '/x.part2.rar', paused: true }), one = await add('x.part1.rar');
  await new Promise(r => setTimeout(r, 200));
  assert.equal(one.unpack, undefined);
  m.resume(late.id);
  await until(() => one.unpack?.state === 'done');
  assert.deepEqual(calls, ['x.part1.rar']);
  assert.equal(late.unpack, undefined);
});

test('lo que quedó a medias al cerrar se descomprime al volver, y un fallo se explica', async t => {
  const { d, m, add } = await manager(t);
  const a = await add('a.zip'), b = await add('b.zip');
  let go;
  m.ctx.extract = (f, { signal }) => new Promise((_, no) => { go = true; signal.addEventListener('abort', () => no(signal.reason)); });
  m.extract(a.id);
  await until(() => go);
  m.extract(b.id);
  assert.equal(b.unpack.state, 'queued', 'de una en una');
  const left = a.unpack.tmp;
  await m.close();
  fs.writeFileSync(b.path, 'nada');
  const list = JSON.parse(fs.readFileSync(path.join(d, 'datos', 'downloads.json')));
  Object.assign(list[0].unpack, { state: 'running', tmp: left }); // como tras un corte de luz
  fs.writeFileSync(path.join(d, 'datos', 'downloads.json'), JSON.stringify(list));
  fs.mkdirSync(left);
  const again = new Manager(path.join(d, 'datos'));
  t.after(() => again.close());
  const [x, y] = [a.id, b.id].map(id => again.get(id).d);
  await until(() => x.unpack.state === 'done' && y.unpack.state === 'error');
  assert.match(y.unpack.error, /dañado o incompleto/);
  none(d);
});
