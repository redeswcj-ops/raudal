// Mide esta aplicación contra IDM (hay que tenerlo instalado): mismo archivo, mismas conexiones, orden alterno y contenido verificado.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { Manager } from '../src/manager.js';
import { fileServer, sha, tmp } from '../test/helpers.js';

const IDM = process.env.IDM_PATH ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Internet Download Manager', 'IDMan.exe');
const only = Number(process.argv[3] ?? 0) || 0; // 1, 2 o 3: mide solo esa escena
const RUNS = Number(process.argv[2]) || 5, MB = 1024 * 1024, SIZE = 16, data = crypto.randomBytes(SIZE * MB), good = sha(data);
const SCENES = {
  'Conexiones parejas (1 MB/s c/u)': () => MB,
  'Una de cada cuatro a 0,15 MB/s': n => (n % 4 === 1 ? 0.15 : 1) * MB,
  'Sin límite por conexión': null,
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// El reloj va de la primera petición al archivo completo: no cuenta lo que tarda IDM en arrancar.
async function measure(speed, start) {
  let first = 0, sockets = 0;
  const seen = new WeakMap(), rates = [], dir = tmp(), name = `bench-${crypto.randomUUID()}.bin`, files = [path.join(dir, name), path.join(dir, 'Otros', name)]; // La aplicación ordena por categoría.
  const srv = await fileServer({
    data, etag: '"b"', headers: { 'Accept-Ranges': 'bytes' },
    hook: (req, res, id) => { // La velocidad va con la conexión TCP, no con la petición: así pedir más trozos no da ventaja.
      first ||= performance.now();
      if (!seen.has(req.socket)) seen.set(req.socket, sockets++);
      rates[id] = speed?.(seen.get(req.socket));
    },
    rate: id => rates[id],
  });
  const stop = await start(srv.url + '/' + name, dir, name);
  try {
    for (const end = performance.now() + 60000; ; await sleep(20)) {
      if (performance.now() > end) throw new Error('no terminó en 60 s');
      const file = files.find(f => fs.statSync(f, { throwIfNoEntry: false })?.size === data.length);
      if (!file) continue;
      const s = (performance.now() - first) / 1000;
      let ok = false;
      try { ok = sha(fs.readFileSync(file)) === good; } catch { /* aún abierto */ }
      if (ok) return { s, peak: srv.peak, requests: srv.log.length };
    }
  } finally { await stop?.(); srv.close(); await sleep(300); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* IDM aún lo usa */ } }
}
// IDM abre una ventana de «Descarga completada» por archivo; acumuladas lo frenan, así que se cierran tras cada medida.
const CLOSE = `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,uint m,IntPtr a,IntPtr b);public static void C(uint id){EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);var s=new StringBuilder(99);GetWindowText(h,s,99);var t=s.ToString();if(p==id&&(t=="Descarga completada"||t=="Download complete"))PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);return true;},IntPtr.Zero);}}'
Get-Process IDMan -ErrorAction SilentlyContinue | ForEach-Object { [W]::C($_.Id) }`;
const idm = async (url, dir, name) => {
  spawn(IDM, ['/d', url, '/p', dir, '/f', name, '/n'], { stdio: 'ignore' }).unref();
  return async () => { await sleep(400); spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', CLOSE]); };
};
const ours = connections => async (url, dir, name) => {
  const m = new Manager(path.join(tmp(), 'datos'));
  m.setSettings({ dir, connections });
  m.add({ url, name });
  return () => m.close();
};
const median = a => a.toSorted((x, y) => x - y)[a.length >> 1];

const solo = process.argv.includes('--sin-idm');
if (!solo && !fs.existsSync(IDM)) throw new Error('No encuentro IDM en ' + IDM);
const warm = solo ? { peak: 8 } : await measure(() => MB, idm), connections = Math.min(32, warm.peak);
console.log(`Archivo de ${SIZE} MB, ${RUNS} repeticiones. ${solo ? 'Sin IDM' : `IDM abrió ${warm.peak} conexiones`}; la aplicación usa ${connections}.`);
for (const [scene, speed] of Object.entries(SCENES).filter((_, i) => !only || i + 1 === only)) {
  const r = { IDM: [], 'Esta aplicación': [] };
  for (let i = 0; i < RUNS; i++) {
    const pair = [['IDM', idm], ['Esta aplicación', ours(connections)]].filter(([k]) => !solo || k !== 'IDM');
    for (const [k, start] of i % 2 ? pair.reverse() : pair) r[k].push(await measure(speed, start).catch(e => ({ error: e.message })));
  }
  console.log('\n' + scene);
  for (const [k, all] of Object.entries(r)) {
    const ok = all.filter(x => !x.error), t = ok.map(x => x.s);
    if (ok.length) console.log(`  ${k.padEnd(16)} mediana ${median(t).toFixed(2)} s  (${Math.min(...t).toFixed(2)} a ${Math.max(...t).toFixed(2)})  pico ${Math.max(...ok.map(x => x.peak))} conexiones, ${median(ok.map(x => x.requests))} peticiones`);
    if (ok.length < all.length) console.log(`  ${k.padEnd(16)} fallaron ${all.length - ok.length}: ${all.find(x => x.error).error}`);
  }
}
process.exit(0);
