import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../src/server.js';
import { downloadsDir } from '../src/manager.js';
import { Sesion, canal, nuevaClave } from '../src/enlace.js';
import { matriz } from '../public/qr.js';
import { fileServer, sha, tmp, until } from './helpers.js';
import { repetidor } from './repetidor.js';

const WEB = 'https://raudal.wicer.app';

/** Un móvil como el de la página del mando. */
async function movil(url, clave, { origin = WEB, saluda = true } = {}) {
  const ws = new WebSocket(`${url}/${await canal(clave)}/mando`, { headers: { Origin: origin } });
  ws.binaryType = 'arraybuffer';
  const m = { ws, sesion: new Sesion(clave, 'movil'), pc: null, lista: new Map(), orden: [], rest: null, respuestas: [], cerrado: 0, malos: 0, n: 0, crudos: [] };
  ws.onclose = e => { m.cerrado = e.code; };
  ws.onmessage = async e => {
    if (typeof e.data === 'string') { m.pc = JSON.parse(e.data).pc; if (m.pc && saluda) ws.send(m.sesion.saludo()); return; }
    const b = new Uint8Array(e.data);
    m.crudos.push(b);
    if (Sesion.esSaludo(b)) { await m.sesion.acordar(b); m.listo = true; ws.send(await m.sesion.cifrar({ do: 'hola' })); return; }
    let v; try { v = await m.sesion.descifrar(b); } catch { m.malos++; return; }
    if (v.re) m.respuestas.push(v);
    for (const d of v.items ?? []) m.lista.set(d.k, d);
    if (v.order) m.orden = v.order;
    if (v.rest) m.rest = v.rest;
  };
  m.pide = async o => { const n = ++m.n; ws.send(await m.sesion.cifrar({ n, ...o })); await until(() => m.respuestas.some(r => r.re === n)); return m.respuestas.find(r => r.re === n).error; };
  return m;
}
async function montar(t) {
  const dir = tmp(), rep = await repetidor();
  const a = await serve({ port: 0, data: path.join(dir, 'datos'), remote: { relay: rep.url, wait: 50 } });
  a.mgr.setSettings({ dir });
  t.after(async () => { await a.close(); rep.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = async (p, body = {}) => (await fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${a.port}=${a.token}` }, body: JSON.stringify(body) })).json();
  return { a, rep, dir, post };
}

test('el móvil ve y maneja las descargas del PC a través del repetidor', async t => {
  const { a, rep, post, dir } = await montar(t);
  assert.equal(a.remote.state.on, false);
  assert.equal((await post('remote')).link, '');
  const { link } = await post('remote/on');
  const clave = link.split('#')[1];
  assert.match(link, /^https:\/\/raudal\.wicer\.app\/mando\/#[\w-]{43}$/);
  assert.equal((await post('remote/on')).link, link); // repetir no cambia la clave
  await until(() => a.remote.connected);

  const data = Buffer.alloc(12e6, 7), srv = await fileServer({ data, etag: '"1"', rate: () => 4e5 });
  t.after(() => srv.close());
  const m = await movil(rep.url, clave);
  await until(() => m.rest);
  assert.equal(a.remote.state.phones, 1);
  assert.equal(await m.pide({ do: 'add', text: srv.url + '/secreto.bin?token=abc123' }), '');
  await until(() => [...m.lista.values()][0]?.state === 'active' && [...m.lista.values()][0].name === 'secreto.bin');
  const d = [...m.lista.values()][0];
  assert.ok(!JSON.stringify([...m.lista.values()]).includes('abc123'), 'los enlaces no se envían');
  assert.equal(await m.pide({ do: 'pause', src: 'own', id: d.id }), '');
  await until(() => m.lista.get(d.k).state === 'paused' && m.rest.canResume);
  assert.equal(await m.pide({ do: 'all', id: 'resume' }), '');
  await until(() => m.lista.get(d.k).state === 'done');
  const file = a.mgr.get(d.id).d.path;
  assert.equal(await m.pide({ do: 'remove', src: 'own', id: d.id, deleteFile: true }), '');
  await until(() => m.orden.length === 0);
  assert.ok(fs.existsSync(file), 'quitar desde el móvil nunca borra un archivo terminado');

  // Lo que no está permitido.
  for (const o of [{ do: 'settings', limit: 1 }, { do: 'quit' }, { do: 'open', src: 'own', id: d.id }, { do: 'all', id: 'clear' }, { do: 'add', text: 5 }, { do: 'pause', src: '__proto__', id: 'x' }, { do: 'pause' }])
    assert.notEqual(await m.pide(o), '', JSON.stringify(o));
  // El repetidor no ve nada en claro.
  const visto = Buffer.concat(rep.trafico.filter(x => typeof x.m !== 'string').map(x => Buffer.from(x.m))).toString('latin1');
  assert.ok(rep.trafico.length > 5 && !/secreto|http|items|pause/.test(visto) && !visto.includes(clave));
  assert.ok(!(JSON.stringify(await (await fetch(`http://127.0.0.1:${a.port}/api/ping`)).json())).includes(clave));
  assert.ok(!JSON.stringify(a.mgr.publicSettings()).includes(clave));
  if (a.mgr.vault.active) assert.ok(!fs.readFileSync(path.join(dir, 'datos', 'settings.json'), 'utf8').includes(clave));
  m.ws.close();
  await until(() => a.remote.phones === 0);
});

test('sin la clave no hay acceso, y cambiarla echa a los móviles', async t => {
  const { a, rep, post } = await montar(t);
  const clave = (await post('remote/on')).link.split('#')[1], id = await canal(clave);
  await until(() => a.remote.connected);
  const bueno = await movil(rep.url, clave);
  await until(() => bueno.rest);

  // Conoce el canal (como el repetidor), pero no la clave.
  const antes = rep.trafico.length;
  const ws = new WebSocket(`${rep.url}/${id}/mando`, { headers: { Origin: WEB } }), falso = new Sesion(nuevaClave(), 'movil'), llega = [];
  ws.binaryType = 'arraybuffer';
  ws.onmessage = async e => {
    if (typeof e.data === 'string') return ws.send(falso.saludo());
    const b = new Uint8Array(e.data); llega.push(b);
    if (!Sesion.esSaludo(b)) return;
    await falso.acordar(b);
    ws.send(await falso.cifrar({ do: 'hola' })); ws.send(await falso.cifrar({ n: 1, do: 'all', id: 'pause' }));
  };
  await until(() => llega.length === 1);
  await until(() => rep.trafico.slice(antes).filter(x => x.id === id && typeof x.m !== 'string' && x.m.byteLength > 30).length >= 2);
  await new Promise(r => setTimeout(r, 1300));
  assert.equal(llega.length, 1, 'solo recibe el saludo');
  assert.equal(a.remote.phones, 1);

  assert.notEqual(new URL((await post('remote/new')).link).hash.slice(1), clave);
  await until(() => bueno.pc === false && a.remote.connected);
  await post('remote/off');
  assert.deepEqual([a.remote.state, a.mgr.settings.remote.password], [{ on: false, connected: false, phones: 0 }, '']);
});

test('se rehace solo tras un corte y rechaza otras páginas', async t => {
  const { a, rep, post } = await montar(t);
  const clave = (await post('remote/on')).link.split('#')[1];
  await until(() => a.remote.connected);
  rep.cortar();
  await until(() => !a.remote.connected);
  await until(() => a.remote.connected);
  const m = await movil(rep.url, clave);
  await until(() => m.rest);
  const ajeno = await movil(rep.url, clave, { origin: 'https://malo.example' });
  await until(() => ajeno.cerrado);
  assert.equal(ajeno.pc, null);
  const mas = [];
  for (let i = 0; i < 5; i++) mas.push(await movil(rep.url, clave));
  await until(() => mas.some(x => x.cerrado === 4002));
});

test('los mensajes repetidos, alterados o de otra conexión no valen', async () => {
  const clave = nuevaClave(), par = async () => { const p = new Sesion(clave, 'pc'), m = new Sesion(clave, 'movil'); await p.acordar(m.saludo()); await m.acordar(p.saludo()); return [p, m]; };
  const [p, m] = await par(), [p2] = await par();
  const uno = await m.cifrar({ a: 'ñ' }), dos = await m.cifrar(2);
  assert.deepEqual(await p.descifrar(uno), { a: 'ñ' });
  await assert.rejects(p.descifrar(uno));
  await assert.rejects(p2.descifrar(uno));
  await assert.rejects(m.descifrar(uno)); // devolvérselo a quien lo envió
  const roto = dos.slice(); roto[12] ^= 1;
  await assert.rejects(p.descifrar(roto));
  assert.equal(await p.descifrar(dos), 2);
});

test('la página del mando usa las mismas copias que el programa', () => {
  const raiz = path.join(import.meta.dirname, '..'), igual = (a, b) => assert.equal(fs.readFileSync(path.join(raiz, b), 'utf8'), fs.readFileSync(path.join(raiz, a), 'utf8'), `copia ${a} en ${b}`);
  igual('src/enlace.js', 'web/public/mando/enlace.js');
  igual('public/i18n.js', 'web/public/mando/i18n.js');
  igual('public/orden.js', 'web/public/mando/orden.js');
});

test('el código QR no cambia', () => { // comprobado con un lector independiente (jsQR)
  assert.equal(sha(JSON.stringify(matriz('https://raudal.wicer.app/mando/#' + 'A'.repeat(43)))), '2754068768692f79c7ad343ccb00ddc27f2e0c88d29ae4b112997d125ab8a286');
  assert.throws(() => matriz('x'.repeat(107)));
});

test('la carpeta de descargas de Linux sigue el idioma del escritorio', t => {
  const d = tmp(); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const con = s => { fs.writeFileSync(path.join(d, 'user-dirs.dirs'), s); return downloadsDir('/home/ana', 'linux', d).replaceAll('\\', '/'); };
  assert.equal(con('# x\nXDG_DOWNLOAD_DIR="$HOME/Descargas"\n'), '/home/ana/Descargas');
  assert.equal(con('XDG_DOWNLOAD_DIR="$HOME/"\n'), '/home/ana/Downloads');
  assert.equal(downloadsDir(os.homedir(), 'win32'), path.join(os.homedir(), 'Downloads'));
});
