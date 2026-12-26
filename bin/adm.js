#!/usr/bin/env node
// Arranca el servicio si no está activo y abre la ventana de la aplicación.
// --segundo-plano no abre la ventana; --cerrar apaga el servicio (sale con 3 si no estaba activo).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA, PORT } from '../src/server.js';

const base = `http://127.0.0.1:${PORT}`;
const alive = async () => {
  try { return (await (await fetch(base + '/api/ping', { signal: AbortSignal.timeout(1000) })).json()).app === 'administrador-de-descargas'; } catch { return false; }
};

const token = () => fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim();

if (process.argv.includes('--cerrar')) {
  if (!await alive()) process.exit(3);
  try { await fetch(base + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${PORT}=${token()}` }, body: '{}', signal: AbortSignal.timeout(15000) }); } catch {} // puede cerrarse antes de responder
  for (let i = 0; i < 75; i++) { if (!await alive()) process.exit(0); await sleep(200); }
  process.exit(1);
}

if (!await alive()) {
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'servicio.log'), 'w');
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server.js');
  const p = spawn(process.execPath, [server], { detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  p.unref();
  let ok = false;
  // En Linux el escritorio puede estar pidiendo la contraseña del llavero
  for (let i = 0; i < (process.platform === 'linux' && p.exitCode === null ? 350 : 50) && !ok; i++) { await sleep(200); ok = await alive(); }
  if (!ok) { console.error(`No se pudo iniciar. Detalle en ${path.join(DATA, 'servicio.log')}`); process.exit(1); }
}

if (!process.argv.includes('--segundo-plano')) {
  const url = `${base}/?token=${token()}`;
  const env = process.env;
  const browser = process.platform === 'linux' ? inPath('microsoft-edge', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser') : process.platform === 'win32' && [
    [env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'],
    [env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe'],
  ].map(p => path.join(...p.map(x => x ?? ''))).find(p => fs.existsSync(p));
  const [cmd, args] = browser ? [browser, [`--app=${url}`, '--window-size=1180,760']]
    : process.platform === 'win32' ? ['explorer.exe', [url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  p.on('error', () => console.log(`Abre esta dirección en tu navegador: ${url}`));
  p.unref();
}

function inPath(...names) {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  return names.flatMap(n => dirs.map(d => path.join(d, n))).find(f => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
}
