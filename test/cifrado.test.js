import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Manager } from '../src/manager.js';
import { Vault, keyring } from '../src/vault.js';
import { tmp } from './helpers.js';

const SECRET = 'cl4ve-ñ-"secreta';
const everything = dir => fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const flip = (_, b) => Buffer.from(b, 'base64').map(x => x ^ 0x5a).toString('base64'); // sustituto de DPAPI
/** Un secret-tool de mentira. */
function fakeKeyring() {
  const kept = new Map(), f = { kept, locked: false, calls: [] };
  f.protect = keyring((args, input) => {
    f.calls.push(args);
    if (f.locked) throw new Error();
    const id = args.at(-1);
    if (args[0] === 'store') { kept.set(id, input); return ''; }
    if (!kept.has(id)) throw new Error();
    return kept.get(id);
  });
  return f;
}
function open(t, dir, protect) {
  const m = new Manager(dir, new Vault(dir, protect));
  opened.push(m);
  return m;
}
const opened = [];
const folder = t => { const d = tmp(); t.after(async () => { await Promise.all(opened.splice(0).map(m => m.close())); fs.rmSync(d, { recursive: true, force: true }); }); return d; };
const clean = dir => { const s = everything(dir); for (const x of ['cl4ve', 'galleta', 'deurl']) assert.ok(!s.includes(x), x); };

// RAUDAL_LLAVERO: hay un llavero de verdad abierto en esta sesión (lo prepara la integración continua)
for (const [name, protect, skip] of [['simulada', flip], ['de un llavero simulado', fakeKeyring().protect], ['de Windows', undefined, process.platform !== 'win32'], ['del llavero de Linux', undefined, !process.env.RAUDAL_LLAVERO]]) {
  test(`las contraseñas quedan cifradas con la protección ${name} y se recuperan`, { skip }, async t => {
    const dir = folder(t), a = open(t, dir, protect);
    a.setSettings({ dir, logins: [{ host: 'h', user: 'u', password: SECRET }], providers: { qbittorrent: { password: SECRET } }, proxy: 'http://yo:deurl@proxy:1' });
    a.add({ url: 'http://yo:deurl@127.0.0.1:1/a.zip', cookies: 'galleta=1', paused: true });
    await a.close();
    clean(dir);
    const b = open(t, dir, protect);
    assert.equal(b.settings.logins[0].password, SECRET);
    assert.equal(b.settings.providers.qbittorrent.password, SECRET);
    assert.equal(b.settings.proxy, 'http://yo:deurl@proxy:1');
    const [{ d }] = b.items.values();
    assert.equal(d.cookies, 'galleta=1'); assert.equal(d.url, 'http://yo:deurl@127.0.0.1:1/a.zip');
    assert.equal(b.vault.lost, false);
    assert.equal(b.vault.active, true);
  });
}
test('la clave del llavero no pasa por la línea de comandos ni queda en la carpeta', async t => {
  const dir = folder(t), k = fakeKeyring(), a = open(t, dir, k.protect);
  a.setSettings({ logins: [{ host: 'h', user: 'u', password: 'cl4ve' }] });
  await a.close();
  const [key] = k.kept.values();
  assert.equal(Buffer.from(key, 'base64').length, 32);
  assert.ok(!JSON.stringify(k.calls).includes(key) && !everything(dir).includes(key));
});
test('con el llavero bloqueado no se pierde nada: la clave y los datos cifrados se apartan', async t => {
  const dir = folder(t), k = fakeKeyring(), a = open(t, dir, k.protect);
  a.setSettings({ logins: [{ host: 'h', user: 'u', password: 'cl4ve' }] });
  await a.close();
  const sealed = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), id = fs.readFileSync(path.join(dir, 'clave.llavero'), 'utf8');
  k.locked = true;
  const b = open(t, dir, k.protect);
  assert.equal(b.vault.lost, true);
  b.setSettings({ maxActive: 2 });
  await b.close();
  assert.equal(fs.readFileSync(path.join(dir, 'clave.llavero'), 'utf8'), id);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json.ilegible'), 'utf8'), sealed);
  k.locked = false;
  assert.equal(k.protect('Unprotect', id).length, 44);
});
test('convierte al arrancar lo que una versión anterior dejó en claro', async t => {
  const dir = folder(t), w = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  const old = JSON.stringify({ dir, logins: [{ host: 'h', type: 'basic', user: 'u', password: 'cl4ve' }] });
  w('settings.json', old);
  w('downloads.json', JSON.stringify([{ id: 'x', url: 'http://yo:deurl@h/a', state: 'paused', cookies: 'galleta' }]));
  w('settings.json.corrupto', old.slice(0, -2));
  const m = open(t, dir, flip);
  clean(dir);
  assert.equal(m.settings.logins[0].password, 'cl4ve');
});
test('un ajuste dañado se aparta sin contraseñas', t => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"logins":[{"password":"cl4ve"}],"proxy":"http://yo:deurl@p","x":');
  open(t, dir, flip);
  assert.ok(!fs.readFileSync(path.join(dir, 'settings.json.corrupto'), 'utf8').match(/cl4ve|deurl/));
});
test('si la clave no se puede abrir avisa, no usa el texto cifrado y conserva una copia', async t => {
  const dir = folder(t), a = open(t, dir, flip);
  a.setSettings({ logins: [{ host: 'h', user: 'u', password: 'cl4ve' }] });
  await a.close();
  const other = (act, b) => { if (act === 'Unprotect') throw new Error(); return flip(act, b); };
  const b = open(t, dir, other);
  assert.equal(b.settings.logins[0].password, ''); assert.equal(b.vault.lost, true);
  b.setSettings({ logins: [{ host: 'h', user: 'u', password: 'nueva' }] });
  assert.equal(b.vault.lost, false);
  assert.ok(fs.existsSync(path.join(dir, 'settings.json.ilegible')) && fs.existsSync(path.join(dir, 'clave.dpapi.anterior')));
  assert.ok(!everything(dir).includes('nueva'));
});
test('si no se puede cifrar, guarda igual y lo dice', async t => {
  const dir = folder(t), fail = () => { throw new Error(); }, a = open(t, dir, fail);
  a.setSettings({ logins: [{ host: 'h', user: 'u', password: 'cl4ve' }] });
  assert.equal(a.vault.active, false);
  await a.close();
  assert.equal(open(t, dir, fail).settings.logins[0].password, 'cl4ve');
});
