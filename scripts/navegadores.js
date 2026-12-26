// Prueba la extensión, tal como va a las tiendas, en los navegadores instalados: node scripts/navegadores.js [carpeta para las capturas] [navegador]
// Usa perfiles, servicio y puerto propios: no toca el navegador ni el Raudal que tengas abiertos.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../src/server.js';
import { files } from './extension.js';

const BROWSERS = process.platform === 'win32' ? {
  Chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  Edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  Brave: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  Firefox: ['C:/Program Files/Mozilla Firefox/firefox.exe', path.join(os.homedir(), 'AppData/Local/Mozilla Firefox/firefox.exe')].find(f => fs.existsSync(f)) ?? '',
} : { Chrome: '/usr/bin/google-chrome', Edge: '/usr/bin/microsoft-edge', Brave: '/usr/bin/brave-browser', Firefox: '/usr/bin/firefox' };
const shots = process.argv[2], sleep = ms => new Promise(r => setTimeout(r, ms));
const data = crypto.randomBytes(3e6), sha = b => crypto.createHash('sha256').update(b).digest('hex');

async function until(f, what, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await f(); if (v) return v; }
  throw new Error('tiempo agotado: ' + what);
}

// Los dos controladores ofrecen lo mismo: install, find, open, js, front, click y shot.
async function chromium(exe, dir, dl) {
  fs.mkdirSync(path.join(dir, 'perfil', 'Default'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'perfil', 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dl, prompt_for_download: false }, intl: { accept_languages: 'es' } }));
  const p = spawn(exe, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run', '--lang=es', '--user-data-dir=' + path.join(dir, 'perfil'), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const wait = {};
  let n = 0, buf = '';
  p.stdio[3].on('error', () => {});
  p.stdio[4].on('data', b => {
    buf += b;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); wait[m.id]?.(m); delete wait[m.id]; }
  });
  const c = (method, params = {}, sessionId) => new Promise((ok, no) => {
    wait[++n] = m => m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result);
    p.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
  const attach = async targetId => (await c('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  return {
    p, quit: () => c('Browser.close'),
    install: async ext => 'chrome-extension://' + (await c('Extensions.loadUnpacked', { path: ext })).id,
    find: async text => { const t = (await c('Target.getTargets')).targetInfos.find(t => t.url.includes(text)); return t && attach(t.targetId); },
    open: async url => attach((await c('Target.createTarget', { url })).targetId),
    js: async (s, expression) => { const r = await c('Runtime.evaluate', { expression, awaitPromise: true, userGesture: true, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? expression); return r.result.value; },
    front: s => c('Page.bringToFront', {}, s),
    click: async s => { for (const type of ['mousePressed', 'mouseReleased']) await c('Input.dispatchMouseEvent', { type, x: 50, y: 50, button: 'left', clickCount: 1 }, s); },
    shot: async (s, width, height, scale) => { await c('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }, s); await sleep(500); return (await c('Page.captureScreenshot', {}, s)).data; },
  };
}

async function firefox(exe, dir, dl) {
  const profile = path.join(dir, 'perfil'), uuid = crypto.randomUUID();
  fs.mkdirSync(profile, { recursive: true });
  const prefs = { 'browser.download.folderList': 2, 'browser.download.dir': dl, 'browser.download.always_ask_before_handling_new_types': false, 'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.disabledForTesting': true, 'extensions.webextensions.uuids': JSON.stringify({ 'raudal@wicer.app': uuid }) };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(''));
  const p = spawn(exe, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  let err = '';
  p.stderr.on('data', b => { err += b; });
  const ws = new WebSocket(await until(() => /BiDi listening on (ws:\S+)/.exec(err)?.[1], 'arranque de Firefox', 30000) + '/session'), wait = {};
  let n = 0;
  ws.onmessage = e => { const m = JSON.parse(e.data); wait[m.id]?.(m); delete wait[m.id]; };
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no se puede controlar Firefox')); });
  const c = (method, params = {}) => new Promise((ok, no) => {
    wait[++n] = m => m.type === 'error' ? no(new Error(`${method}: ${m.message}`)) : ok(m.result);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  await c('session.new', { capabilities: {} });
  return {
    p, quit: () => c('browser.close'),
    install: async ext => { await c('webExtension.install', { extensionData: { type: 'path', path: ext } }); return 'moz-extension://' + uuid; },
    find: async text => (await c('browsingContext.getTree')).contexts.find(t => t.url.includes(text))?.context,
    open: async url => { const { context } = await c('browsingContext.create', { type: 'tab' }); await c('browsingContext.navigate', { context, url, wait: 'complete' }); return context; },
    js: async (context, expression) => { const r = await c('script.evaluate', { expression, target: { context }, awaitPromise: true, userActivation: true }); if (r.type === 'exception') throw new Error(r.exceptionDetails.text); return r.result.value; },
    // Una página de la extensión se pone delante ella misma: el protocolo no lo permite.
    front: context => c('script.evaluate', { expression: 'globalThis.chrome?.tabs ? chrome.tabs.getCurrent().then(t => chrome.tabs.update(t.id, { active: true })).then(() => true) : false', target: { context }, awaitPromise: true }).then(r => r.result.value || c('browsingContext.activate', { context })),
    click: context => c('input.performActions', { context, actions: [{ type: 'pointer', id: 'raton', actions: [{ type: 'pointerMove', x: 50, y: 50 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }),
    // Firefox no deja fijar el tamaño de las páginas de una extensión: se capturan como están.
    shot: async context => { await sleep(500); return (await c('browsingContext.captureScreenshot', { context })).data; },
  };
}

async function run(name, exe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-ext-')), dl = path.join(dir, 'navegador');
  fs.mkdirSync(dl);
  const app = await serve({ port: 0, data: path.join(dir, 'datos') });
  app.mgr.setSettings({ dir: path.join(dir, 'raudal'), categories: [], checkUpdates: false });
  // El archivo exige la cookie que pone la página, como un sitio con la sesión iniciada.
  let slow = false;
  const site = http.createServer((q, s) => {
    if (q.url === '/') { s.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'sesion=1' }); return s.end('<a id="a" href="/archivo.zip" style="position:fixed;inset:0">a</a>'); }
    if (!/sesion=1/.test(q.headers.cookie ?? '')) { s.writeHead(403); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': data.length, 'Content-Disposition': 'attachment' });
    if (!slow) return s.end(data);
    s.write(data.subarray(0, 1e6)); setTimeout(() => s.end(data.subarray(1e6)), 2500);
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const ext = path.join(dir, 'ext');
  for (const [f, b] of Object.entries(files(name === 'Firefox' ? 'firefox' : 'chromium'))) {
    fs.mkdirSync(path.dirname(path.join(ext, f)), { recursive: true });
    fs.writeFileSync(path.join(ext, f), f === 'background.js' ? b.toString().replace(':17890/', `:${app.port}/`) : b);
  }
  let b, gone, kill;
  const shot = async (s, f, width, height, scale = 1) => { if (shots) fs.writeFileSync(path.join(shots, `${name}-${f}.png`), Buffer.from(await b.shot(s, width, height, scale), 'base64')); };
  try {
    b = await (name === 'Firefox' ? firefox : chromium)(exe, dir, dl);
    gone = new Promise(r => b.p.on('exit', r)); kill = setTimeout(() => b.p.kill(), 110000);
    const { js, open, front } = b, origin = await b.install(ext);
    // Un perfil recién creado puede tardar unos 15 s en dar respuesta a la extensión.
    const welcome = await until(() => b.find(origin + '/bienvenida.html'), 'página de permiso', 45000);
    await until(() => js(welcome, 'document.querySelector("h1")?.textContent'), 'textos');
    await shot(welcome, 'permiso', 1280, 800);
    const page = await open(`http://127.0.0.1:${site.address().port}/`);
    // Un clic de ratón, como el de una persona, con la página a la vista.
    const click = async () => {
      await front(page);
      await until(() => js(page, 'document.readyState === "complete" && document.visibilityState === "visible" && !!document.getElementById("a")'), 'página');
      await js(page, 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'); // ya pintada
      await b.click(page);
    };
    const inBrowser = () => fs.readdirSync(dl).filter(f => f.endsWith('.zip')).length;

    await click();
    await until(inBrowser, 'descarga del navegador sin permiso');
    assert.equal(app.mgr.items.size, 0, 'sin permiso no debe enviar nada');

    await front(welcome); // la página solo consulta el estado mientras se ve
    await js(welcome, 'document.getElementById("yes").click()');
    const ui = (route, body) => fetch(`http://127.0.0.1:${app.port}/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `adm_${app.port}=${app.token}` }, body: JSON.stringify(body) });
    await until(() => js(welcome, 'document.getElementById("st").textContent.includes(chrome.i18n.getMessage("pair"))'), 'petición de conexión');
    assert.ok((await ui('pair', { allow: true, origin })).ok);
    await until(() => js(welcome, 'document.getElementById("st").textContent.includes(chrome.i18n.getMessage("connected"))'), 'conexión');

    // Primero un archivo que llega de golpe y luego otro que sigue bajando cuando Raudal contesta.
    for (const n of [1, 2]) {
      slow = n === 2;
      await click();
      const { d } = await until(() => [...app.mgr.items.values()][n - 1], 'captura ' + n);
      await until(() => d.state === 'done' || d.state === 'error', 'descarga en Raudal');
      assert.equal(d.state, 'done', d.error);
      assert.equal(sha(fs.readFileSync(d.path)), sha(data));
      await sleep(slow ? 3000 : 500);
      assert.equal(inBrowser(), 1, 'el navegador no debe guardarlo también');
    }
    const popup = await open(origin + '/popup.html');
    await sleep(800);
    await shot(popup, 'boton', 320, 420, 2);
    if (shots) {
      const panel = await open(`http://127.0.0.1:${app.port}/?token=${app.token}`);
      await front(panel); await sleep(1200);
      await js(panel, 'document.getElementById("extension").click()'); await sleep(500);
      await shot(panel, 'guia', 1280, 800);
      await js(panel, 'document.querySelector("dialog[open] .end button:last-child")?.click()');
      const { url, headers } = [...app.mgr.items.values()][0].d;
      app.mgr.setSettings({ limit: 600 * 1024 }); // para que salgan en curso
      for (const n of ['Fotos del viaje.zip', 'Manual de la cámara.zip', 'Copia de seguridad.zip']) app.mgr.add({ url, headers, cookies: 'sesion=1', name: n });
      await sleep(2500);
      await shot(panel, 'lista', 1280, 800);
    }
    console.log(`${name}: bien (sin permiso no envía nada; con permiso captura con la sesión y el archivo es idéntico)`);
    return true;
  } catch (e) { console.log(`${name}: MAL. ${e.message}`); return false; } finally {
    if (b) { b.quit().catch(() => {}); await Promise.race([gone, sleep(5000)]); b.p.kill(); clearTimeout(kill); }
    site.closeAllConnections(); site.close(); await app.close();
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
}

const found = Object.entries(BROWSERS).filter(([n]) => !process.argv[3] || n === process.argv[3]).filter(([, exe]) => fs.existsSync(exe));
const all = await Promise.all(found.map(b => run(...b)));
if (!found.length) console.log('No hay ningún navegador que probar.');
process.exit(found.length && all.every(Boolean) ? 0 : 1);
