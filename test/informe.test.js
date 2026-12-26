import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../src/server.js';
import { clean } from '../src/report.js';
import { listen, tmp, until } from './helpers.js';

test('el informe explica el fallo y no lleva nada privado', async t => {
  const srv = await listen((q, r) => { if (q.url.startsWith('/privado')) { r.writeHead(302, { Location: '/firmado/CLAVEFIRMA?sig=FIRMA' }); r.end(); } else { r.writeHead(403); r.end(); } });
  const dir = tmp(), dest = path.join(dir, 'CarpetaPersonal');
  const app = await serve({ port: 0, data: dir });
  t.after(async () => { await app.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const token = fs.readFileSync(path.join(dir, 'token'), 'utf8');
  const post = async (p, b = {}) => (await fetch(`http://127.0.0.1:${app.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${app.port}=${token}` }, body: JSON.stringify(b) })).json();
  await post('settings', { dir: dest, proxy: '', logins: [{ host: 'empresa-secreta.example', type: 'basic', user: 'USUARIOX', password: 'CONTRASENAX' }] });
  await post('downloads', { text: srv.url.replace('//', '//USUARIOX:CONTRASENAX@') + '/privado/TOKENRUTA/Nomina_Personal.pdf?key=CLAVEURL', cookies: 'sesion=GALLETAX', referrer: 'https://intranet.example/REFERENCIAX' });
  const [x] = app.mgr.items.values();
  await until(() => x.d.state === 'error');
  fs.writeFileSync(path.join(dir, 'fallos.log'), `2026-01-01 Error: ENOENT ${path.join(os.homedir(), 'Documentos', 'Cosa Privada.txt')}\n    at f (${import.meta.url}:1:2)\n`);
  for (const { text } of [await post(`downloads/${x.d.id}/report`), await post('report')]) {
    assert.match(text, /Informe de Raudal \d/);
    assert.match(text, /HTTP 403/);
    assert.match(text, /extensión \.pdf/);
    assert.match(text, /libres de/);
    for (const s of ['USUARIOX', 'CONTRASENAX', 'GALLETAX', 'CLAVEURL', 'TOKENRUTA', 'Nomina', 'CLAVEFIRMA', 'FIRMA', 'REFERENCIAX', 'CarpetaPersonal', 'empresa-secreta', 'Privada', os.userInfo().username, token])
      assert.ok(!text.includes(s), `aparece «${s}»:\n${text}`);
  }
  assert.match((await post('report')).text, /informe\.test\.js/);
});
test('limpia enlaces, rutas y correos de los mensajes ajenos', () => {
  const s = clean('ffmpeg: https://a.b/c?d=1 falló en C:\\Users\\Ana\\Mis cosas\\x.mp4 y /home/ana/x.mp4 de ana@correo.com', ['Ana']);
  assert.ok(!/a\.b|Ana|ana|x\.mp4|correo\.com/.test(s), s);
  assert.match(s, /ffmpeg: \[enlace\] falló/);
  // Las rutas de Windows y de Linux se quitan enteras aunque el nombre lleve espacios, comillas, dos puntos o paréntesis.
  for (const p of ["C:\\Cosas (1)\\Mi 'Secreto' (2).txt", '\\\\nas\\Cosas (1)\\Mi Secreto.txt', "/mnt/Cosas (1)/Mi 'Otro': Secreto (2).txt", 'file:///mnt/Mis cosas/Mi Secreto.txt', '/Mi Secreto.txt'])
    for (const m of [`ENOENT ${p}`, `Error: open '${p}'`, `falló (${p})`, `uno\n${p}\ndos`]) {
      const r = clean(m);
      assert.ok(!/Secreto|Cosas/i.test(r) && r.includes('[ruta]'), `${m} → ${r}`);
    }
});
