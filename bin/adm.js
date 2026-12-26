#!/usr/bin/env node
// Arranca el servicio si no está activo y abre la ventana de la aplicación.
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

if (!await alive()) {
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'servicio.log'), 'w');
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server.js');
  spawn(process.execPath, [server], { detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
  let ok = false;
  for (let i = 0; i < 50 && !ok; i++) { await sleep(200); ok = await alive(); }
  if (!ok) { console.error(`No se pudo iniciar. Detalle en ${path.join(DATA, 'servicio.log')}`); process.exit(1); }
}

if (!process.argv.includes('--segundo-plano')) {
  const url = `${base}/?token=${fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim()}`;
  const env = process.env;
  const browser = process.platform === 'win32' && [
    [env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'],
    [env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe'],
  ].map(p => path.join(...p.map(x => x ?? ''))).find(p => fs.existsSync(p));
  const [cmd, args] = browser ? [browser, [`--app=${url}`, '--window-size=1180,760']]
    : process.platform === 'win32' ? ['explorer.exe', [url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
}
