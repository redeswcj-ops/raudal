// Mide el servicio y la ventana con miles de descargas en la lista.
// node scripts/muchas.js [cuántas, 5000 por defecto] [navegador Chromium: mide también la ventana]
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { serve } from '../src/server.js';

const N = Number(process.argv[2]) || 5000, browser = process.argv[3];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-muchas-')), now = Date.now();
const web = http.createServer((q, r) => { // cuatro descargas lentas que no terminan durante la medida
  r.writeHead(200, { 'content-length': 1e9 });
  const t = setInterval(() => r.write(Buffer.alloc(20000)), 50);
  r.on('close', () => clearInterval(t));
}).listen(0, '127.0.0.1');
await new Promise(ok => web.once('listening', ok));
const base = `http://127.0.0.1:${web.address().port}/`;
fs.writeFileSync(path.join(dir, 'downloads.json'), JSON.stringify(Array.from({ length: N }, (_, i) => ({
  id: 'n' + i, url: `${base}carpeta/archivo-${i}.zip`, name: `archivo-${i}.zip`, dir: '', path: path.join(dir, `archivo-${i}.zip`), category: ['Video', 'Música', 'Comprimidos', 'Otros'][i % 4],
  state: i % 10 ? 'done' : 'paused', total: 1e8, segments: [], createdAt: now - i * 1e4, finishedAt: now - i * 1e4, queue: 'main', connections: 0, limit: 0, kind: 'http', referrer: '', cookies: '', userAgent: '' }))));
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ dir, guided: true, checkUpdates: false }));

const say = (what, v, unit) => console.log(`${what.padEnd(58)} ${(+v).toFixed(v < 10 ? 1 : 0)} ${unit}`);
let t = performance.now();
const app = await serve({ port: 0, data: dir }), A = `http://127.0.0.1:${app.port}`, cookie = `adm_${app.port}=${app.token}`;
say(`Abrir el servicio con ${N} descargas`, performance.now() - t, 'ms');
const post = (p, b = {}) => fetch(A + '/api/' + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async r => { if (!r.ok) throw new Error(await r.text()); return r.json(); });
await post('downloads', { urls: [1, 2, 3, 4].map(i => `${base}activa-${i}.bin`) });

/** CPU, mensajes y bloqueos del servicio durante unos segundos. */
async function watch(label, ms = 6000) {
  const ac = new AbortController();
  let bytes = 0, first = 0;
  const r = await fetch(A + '/api/events', { headers: { cookie }, signal: ac.signal });
  (async () => { for await (const c of r.body) { bytes += c.length; } })().catch(() => {});
  await sleep(1000); first = bytes; bytes = 0;
  const h = monitorEventLoopDelay({ resolution: 5 }), c = process.cpuUsage(); h.enable();
  await sleep(ms); h.disable();
  const u = process.cpuUsage(c); ac.abort();
  say(`${label}: primer mensaje`, first / 1024, 'KB');
  say(`${label}: datos por segundo`, bytes / 1024 / (ms / 1000), 'KB/s');
  say(`${label}: procesador`, (u.user + u.system) / 10 / ms, '% de un núcleo');
  say(`${label}: pausa más larga`, h.max / 1e6, 'ms');
}
await watch('Ventana abierta, 4 en curso');
say('Memoria del servicio', process.memoryUsage().rss / 1048576, 'MB');

if (browser) await page();
t = performance.now(); await post('downloads', { urls: Array.from({ length: 2000 }, (_, i) => `${base}lote/${i}.zip`) });
say('Añadir 2000 enlaces de una vez', performance.now() - t, 'ms');
t = performance.now(); await post('downloads/all/pause'); say('Pausar todo', performance.now() - t, 'ms');
t = performance.now(); await post('downloads/all/clear'); say('Quitar las completadas', performance.now() - t, 'ms');
await app.close(); web.close(); web.closeAllConnections();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
process.exit();

async function page() {
  const p = spawn(browser, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--window-size=1200,800', '--user-data-dir=' + path.join(dir, 'perfil'), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const wait = {}; let n = 0, buf = '';
  p.stdio[4].on('data', b => { buf += b; let i; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait[m.id]?.(m.result); } });
  const call = (method, params = {}, sessionId) => new Promise(ok => { wait[++n] = ok; p.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); });
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' }), { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  await call('Performance.enable', {}, sessionId); await call('Page.enable', {}, sessionId);
  const js = async expression => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId))?.result?.value;
  const busy = async () => Object.fromEntries((await call('Performance.getMetrics', {}, sessionId)).metrics.map(m => [m.name, m.value]));
  const start = performance.now();
  await call('Page.navigate', { url: `${A}/?token=${app.token}` }, sessionId);
  while (!await js('document.querySelectorAll("#list > li").length > 5')) await sleep(50);
  say('Abrir la ventana hasta ver la lista', performance.now() - start, 'ms');
  await sleep(1500);
  const a = await busy(); await sleep(6000); const b = await busy();
  say('Ventana en marcha: procesador', (b.TaskDuration - a.TaskDuration) / 6 * 100, '% de un núcleo');
  say('Ventana: memoria de JavaScript', b.JSHeapUsedSize / 1048576, 'MB');
  say('Ventana: elementos en la página', b.Nodes, '');
  say('Buscar', await js('(()=>{const s=document.getElementById("search"),t=performance.now();s.value="archivo-49";s.dispatchEvent(new Event("input"));document.body.offsetHeight;return performance.now()-t})()'), 'ms');
  say('Volver a la lista entera', await js('(()=>{const s=document.getElementById("search"),t=performance.now();s.value="";s.dispatchEvent(new Event("input"));document.body.offsetHeight;return performance.now()-t})()'), 'ms');
  await Promise.race([call('Browser.close'), sleep(3000)]); p.kill(); await sleep(500);
}
