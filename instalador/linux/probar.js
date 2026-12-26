// Prueba instalar, abrir, actualizar y desinstalar de verdad, con una carpeta personal temporal y otro puerto.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { sha } from '../../test/helpers.js';

const aqui = import.meta.dirname, t = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-prueba-'));
const casa = path.join(t, 'Mi casa'), falsos = path.join(t, 'falsos');
fs.mkdirSync(casa); fs.mkdirSync(falsos);
const en = (...p) => path.join(casa, ...p), hay = (...p) => fs.existsSync(en(...p)), leer = (...p) => fs.readFileSync(en(...p), 'utf8');
// Sin Node.js en el PATH: la aplicación tiene que usar el suyo. Un navegador de mentira, el primero que busca la aplicación, apunta lo que le piden abrir.
const env = { HOME: casa, PATH: `${falsos}:/usr/bin:/bin`, LANG: 'es_ES.UTF-8', ADM_PORT: '17897', ADM_VERSIONES: 'http://127.0.0.1:17896', ADM_ENLACE: 'ws://127.0.0.1:1' };
fs.writeFileSync(path.join(falsos, 'microsoft-edge'), `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/abierto.tmp"; mv "$HOME/abierto.tmp" "$HOME/abierto"\n`, { mode: 0o755 });
const corre = (cmd, args = [], mas = {}) => { const r = spawnSync(cmd, args, { env: { ...env, ...mas }, encoding: 'utf8', timeout: 60000 }); return { ...r, texto: r.stdout + r.stderr }; };
const raudal = (...a) => corre(en('.local/bin/raudal'), a);
const paso = (que, bien, detalle) => { if (!bien) throw new Error(`FALLA: ${que}${detalle ? '\n' + detalle : ''}`); console.log('ok  ' + que); };
const vive = async () => { try { return (await fetch('http://127.0.0.1:17897/api/ping', { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
const hasta = async f => { for (let i = 0; i < 120; i++) { if (await f()) return true; await sleep(250); } return false; };
const version = () => JSON.parse(leer('.local/lib/raudal/package.json')).version;
const DATOS = '.local/share/administrador-de-descargas';

let sitio;
try {
  const crea = v => promisify(execFile)(process.execPath, [path.join(aqui, 'crear.js'), '--salida', t, '--version', v, '--rapido']);
  await Promise.all(['0.0.1', '0.0.2', '9.9.9'].map(crea));
  const [uno, dos, tres] = ['0.0.1', '0.0.2', '9.9.9'].map(v => path.join(t, `Instalar-Raudal-${v}.sh`));

  let r = corre('sh', [uno, '--ayuda']);
  paso('explica cómo se usa sin instalar nada', r.status === 0 && /--inicio/.test(r.texto) && !hay('.local'), r.texto);
  const roto = path.join(t, 'roto.sh');
  fs.writeFileSync(roto, fs.readFileSync(uno).subarray(0, 20e6));
  r = corre('sh', [roto]);
  paso('rechaza un instalador cortado', r.status === 1 && /dañado/.test(r.texto) && !hay('.local/lib/raudal') && !fs.readdirSync(en('.local/lib')).length, r.texto);
  fs.mkdirSync(en('.local/lib/raudal')); fs.writeFileSync(en('.local/lib/raudal/mio.txt'), 'mío');
  r = corre('sh', [uno]);
  paso('no instala sobre una carpeta ajena', r.status === 1 && leer('.local/lib/raudal/mio.txt') === 'mío', r.texto);
  fs.rmSync(en('.local/lib/raudal'), { recursive: true });
  paso('no se instala con sudo', corre('sh', [uno], { SUDO_USER: 'ana' }).status === 1 && !hay('.local/lib/raudal'));

  r = corre('sh', [uno, '--inicio']);
  paso('instala', r.status === 0 && version() === '0.0.1' && raudal('--version').stdout.trim() === '0.0.1', r.texto);
  const menu = leer('.local/share/applications/raudal.desktop');
  paso('crea el acceso del menú, el icono y el inicio automático', menu.includes(`Exec="${en('.local/lib/raudal/raudal')}"\n`) && hay('.local/share/icons/hicolor/scalable/apps/raudal.svg') && /--segundo-plano\n/.test(leer('.config/autostart/raudal.desktop')), menu);
  const valida = corre('desktop-file-validate', [en('.local/share/applications/raudal.desktop')]);
  if (!valida.error) paso('el acceso del menú cumple la norma', valida.status === 0, valida.texto);

  r = raudal('--segundo-plano');
  paso('arranca con su propio Node.js', r.status === 0 && await vive(), r.texto);
  const ficha = leer(DATOS, 'token').trim();
  paso('los datos son privados', !(fs.statSync(en(DATOS, 'token')).mode & 0o077));
  r = raudal();
  paso('abre la ventana en el navegador', r.status === 0 && await hasta(() => hay('abierto')) && leer('abierto').startsWith(`--app=http://127.0.0.1:17897/?token=${ficha}`), r.texto);

  r = corre('sh', [dos, '--silencioso']);
  paso('actualiza con el servicio abierto y lo vuelve a abrir', r.status === 0 && !r.texto && version() === '0.0.2' && await vive() && leer(DATOS, 'token').trim() === ficha, r.texto);
  paso('conserva el inicio automático y no deja restos', hay('.config/autostart/raudal.desktop') && fs.readdirSync(en('.local/lib')).join() === 'raudal');
  fs.renameSync(en('.local/lib/raudal'), en('.local/lib/raudal.vieja'));
  r = corre('sh', [roto]);
  paso('recupera la versión anterior si una instalación quedó a medias', r.status === 1 && version() === '0.0.2' && await vive(), r.texto);

  // Desde la propia aplicación: un servidor local hace de GitHub y ofrece la 9.9.9.
  const nuevo = fs.readFileSync(tres);
  sitio = http.createServer((q, s) => {
    if (q.url === '/releases/latest') { s.writeHead(302, { Location: '/releases/tag/v9.9.9' }); return s.end(); }
    if (q.url.endsWith('/Instalar-Raudal-Linux.sh.sha256')) return s.end(sha(nuevo) + ' *Instalar-Raudal-Linux.sh\n');
    if (q.url.endsWith('/Instalar-Raudal-Linux.sh')) return s.end(nuevo);
    s.end('ok');
  }).listen(17896, '127.0.0.1');
  const pide = async ruta => (await fetch('http://127.0.0.1:17897/api/' + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'adm_17897=' + ficha }, body: '{}' })).json();
  paso('avisa de una versión nueva', (await pide('update/check')).version === '9.9.9');
  await pide('update/install');
  paso('se actualiza sola', await hasta(() => { try { return version() === '9.9.9'; } catch { return false; } }));
  paso('vuelve a abrirse tras actualizarse', await hasta(async () => await vive() && fs.readdirSync(en('.local/lib')).join() === 'raudal'));

  r = raudal('--desinstalar');
  paso('se desinstala y conserva los ajustes', r.status === 0 && !await vive() && !hay('.local/lib/raudal') && !fs.readdirSync(en('.local/bin')).length && !hay('.local/share/applications/raudal.desktop') && !hay('.config/autostart/raudal.desktop') && hay(DATOS, 'token'), r.texto);
  r = corre('sh', [dos, '--silencioso', '--abrir']);
  paso('se vuelve a instalar y abre', r.status === 0 && await vive() && leer(DATOS, 'token').trim() === ficha, r.texto);
  r = raudal('--desinstalar', '--borrar-datos');
  paso('borra también los datos si se le pide', r.status === 0 && !hay(DATOS) && !await vive(), r.texto);
  console.log('Todo correcto');
} finally {
  sitio?.close(); sitio?.closeAllConnections();
  if (hay('.local/lib/raudal/raudal')) corre(en('.local/lib/raudal/node'), [en('.local/lib/raudal/bin/adm.js'), '--cerrar']);
  fs.rmSync(t, { recursive: true, force: true });
}
