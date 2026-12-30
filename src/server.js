import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isExtension, Manager } from './manager.js';
import { refusal } from './modules.js';
import { Providers } from './providers/index.js';
import { probe, via } from './net.js';
import { Updater } from './update.js';
import { Remote } from './remote.js';
import { report, watch } from './report.js';
import { crawl } from './crawl.js';
import { canWatch, watchClipboard } from './clipboard.js';
import { isVideo } from './manifest.js';
import { lookVideo, videoName } from './video.js';
import { categoryOf, isHttp, isLink, isMagnet, nameFromHeaders, nameFromUrl, parseUrls, safeName } from './util.js';

export const VERSION = '0.15.1';
export const PORT = Number(process.env.ADM_PORT) || 17890;
// La carpeta y el identificador de /api/ping conservan el nombre anterior: así siguen valiendo los datos guardados.
export const DATA = process.env.ADM_DATA || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA, 'AdministradorDeDescargas')
  : path.join(os.homedir(), '.local', 'share', 'administrador-de-descargas'));
const TORRENT = ['qbittorrent', 'aria2']; // gestores que entienden enlaces magnet
// El navegador fija el Origin. Este ID sale de la clave pública de extension/manifest.json; aquí se añaden también los que asignen las tiendas.
const EXTENSIONS = ['chrome-extension://mkeghaiggmlegoefaaloenlomfkicmma'];
const EXTENSION_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/i18n.js': ['i18n.js', 'text/javascript'], '/iconos.js': ['iconos.js', 'text/javascript'], '/orden.js': ['orden.js', 'text/javascript'], '/qr.js': ['qr.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };

export async function serve({ port = PORT, data = DATA, onQuit = () => {}, updates = {}, remote: remoteOptions = {}, autoCheck = false, modules = {}, clipboard = { ready: canWatch, watch: watchClipboard } } = {}) {
  fs.mkdirSync(data, { recursive: true });
  const tokenFile = path.join(data, 'token');
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const token = fs.readFileSync(tokenFile, 'utf8').trim();

  // Ocupar el puerto antes de tocar los datos: evita dos instancias sobre la misma lista.
  const server = http.createServer((q, s) => handle(q, s));
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  port = server.address().port;

  const mgr = new Manager(data, undefined, modules);
  const providers = new Providers(mgr.settings);
  const updater = new Updater({ version: VERSION, dir: data, settings: mgr.settings, ...updates });
  const remote = new Remote({ mgr, providers, api, ...remoteOptions });
  const clients = new Set();
  let pairing = null; // extensión que pide conectarse y espera el permiso del usuario
  let grabbing = null;
  let offered = new Set(); // archivos que esperan en el capturador de JDownloader a que el usuario elija
  let linked = false; // ¿ha hablado ya la extensión en esta sesión?
  let inbox = []; // enlaces enviados por la extensión o copiados, a la espera de que el usuario elija
  let unwatch = null; // captura de lo copiado, si está activada

  const rest = () => ({ providers: Object.values(providers.state), settings: mgr.publicSettings(), inbox: inbox.length, pairing, quotaUntil: mgr.quotaUntil ?? null, warning: mgr.warning, linked, extensionDir: EXTENSION_DIR, grabbing: grabbing?.progress ?? null, version: VERSION, update: updater.state, remote: remote.state, windows: process.platform === 'win32', sealed: mgr.vault.active, lost: mgr.vault.lost });
  // Cada ventana recibe la foto completa al conectarse y, después, solo lo que cambia.
  let seen = new Map(), sent = {};
  const push = () => {
    if (!clients.size) { if (seen.size) seen = new Map(); return; }
    const msg = {}, { list, gone } = mgr.changes(seen);
    for (const [k, v] of Object.entries(rest())) { const s = JSON.stringify(v) ?? 'null'; if (s !== sent[k]) { sent[k] = s; msg[k] = v ?? null; } }
    if (list.length) msg.changes = list;
    if (gone.length) msg.gone = gone;
    if (!Object.keys(msg).length) return;
    const s = `data: ${JSON.stringify(msg)}\n\n`;
    for (const c of clients) c.write(s);
  };
  const t1 = setInterval(push, 500);
  const t2 = setInterval(() => { if (clients.size || remote.phones) providers.refresh(); }, 3000);
  remote.start();

  const lookForUpdate = () => { if (!mgr.settings.checkUpdates) return; updater.check().catch(() => {}); mgr.modules.update().catch(() => {}); }; // sin conexión se reintenta más tarde
  const t3 = autoCheck && setTimeout(lookForUpdate, 15000), t4 = autoCheck && setInterval(lookForUpdate, 6 * 3600e3);

  /** Pone la captura de lo copiado como digan los ajustes. */
  function watchCopies() {
    if (!mgr.settings.clipboard) { unwatch?.(); unwatch = null; }
    else unwatch ??= clipboard.watch(copied);
  }
  function copied(text) {
    const known = new Set([...inbox.map(l => l.url), ...[...mgr.items.values()].map(x => x.d.url)]);
    const own = u => u.startsWith(remote.page) || hosts.some(h => u.startsWith(`http://${h}/`)); // enlaces que copia el propio Raudal
    const fresh = parseUrls(text).filter(u => !known.has(u) && !own(u)).map(u => ({ ...item(u), copied: true }));
    if (!fresh.length) return;
    inbox = [...inbox, ...fresh].slice(-5000);
    push();
  }

  watchCopies();

  async function close() {
    unwatch?.();
    clearInterval(t1); clearInterval(t2); clearTimeout(t3); clearInterval(t4);
    updater.close();
    remote.stop();
    providers.close();
    grabbing?.ac.abort();
    await mgr.close();
    for (const c of clients) c.end();
    server.close(); server.closeAllConnections();
  }

  const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(b); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const cookieName = 'adm_' + port;

  async function handle(req, res) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      // Host fijo: impide ataques de DNS rebinding desde páginas web.
      if (!hosts.includes(req.headers.host)) return json(403, { error: 'Host no permitido' });
      const url = new URL(req.url, 'http://' + req.headers.host), p = url.pathname, origin = req.headers.origin;
      if (p === '/api/ping') return json(200, { app: 'administrador-de-descargas', version: VERSION });

      if (p.startsWith('/api/ext/')) {
        // Firefox da a cada instalación un origen aleatorio y cada tienda pone su propio ID: el usuario lo autoriza una vez desde la aplicación.
        if (req.method === 'POST' && isExtension(origin) && !EXTENSIONS.includes(origin) && !mgr.settings.trusted.includes(origin)) {
          pairing = origin; push();
          return json(403, { error: 'Permite la conexión del navegador en la ventana de la aplicación' });
        }
        if ((!EXTENSIONS.includes(origin) && !mgr.settings.trusted.includes(origin)) || req.method !== 'POST') return json(403, { error: 'Origen no permitido' });
        if (!linked) { linked = true; if (!mgr.settings.guided) mgr.setSettings({ guided: true }); push(); }
        return json(200, await ext(p.slice(9), await body(req)));
      }

      if (p === '/' && url.searchParams.has('token')) {
        if (!same(url.searchParams.get('token'), token)) return json(403, { error: 'Clave no válida' });
        res.writeHead(302, { Location: '/', 'Set-Cookie': `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
        return res.end();
      }
      const cookie = (req.headers.cookie ?? '').split(/;\s*/).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      if (!cookie || !same(cookie, token)) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Abre Raudal con «npm start» o desde su acceso directo.');
      }
      if (origin && !hosts.includes(origin.replace('http://', ''))) return json(403, { error: 'Origen no permitido' });

      if (req.method === 'GET' && FILES[p]) {
        const [f, type] = FILES[p];
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
        return fs.createReadStream(path.join(PUBLIC, f)).pipe(res);
      }
      if (req.method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        if (clients.size) push(); else { seen = new Map(); mgr.changes(seen); sent = {}; }
        res.write(`data: ${JSON.stringify({ downloads: mgr.snapshot(), ...rest() })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        providers.refresh();
        return;
      }
      if (req.method !== 'POST') return json(404, { error: 'No existe' });
      const out = await api(p.slice(5).split('/').map(decodeURIComponent), await body(req));
      json(200, out ?? { ok: true });
      push();
      if (p === '/api/quit') { await close(); onQuit(); }
    } catch (e) {
      if (!res.headersSent) json(400, { error: e.message, code: e.code }); else res.end();
    }
  }

  async function api([root, id, action], b) {
    if (root === 'downloads' && !id) {
      let urls = Array.isArray(b.urls) ? b.urls : parseUrls(b.text);
      if (!urls.length) throw new Error('No hay ningún enlace válido');
      inbox = inbox.filter(l => !l.copied || !urls.includes(l.url)); // ya no hace falta ofrecerlo
      const count = urls.length, magnets = TORRENT.includes(b.target) ? [] : urls.filter(isMagnet);
      if (magnets.length) { // el motor propio no baja torrents: van al gestor conectado que sí puede
        await providers.refresh();
        const id = TORRENT.find(x => providers.state[x].online);
        if (!id) throw new Error('Los enlaces magnet necesitan qBittorrent, aria2 o Motrix: conecta uno en Ajustes');
        for (const u of magnets) await providers.act(id, 'add', u);
        urls = urls.filter(u => !isMagnet(u));
        if (!urls.length) return { added: count };
      }
      if (b.target && b.target !== 'own') {
        for (const u of urls) await providers.act(b.target, 'add', u);
        return { added: count };
      }
      const one = urls.length === 1;
      if (!one && b.checksum) throw new Error('La suma de verificación solo vale para un enlace');
      await mgr.batch(() => { for (const u of urls) mgr.add({ ...b, url: u, name: one ? b.name : '' }); });
      return { added: count };
    }
    if (root === 'downloads') {
      if (id === 'all') {
        return mgr.batch(async () => {
          for (const { d } of [...mgr.items.values()]) {
            if (!mgr.items.has(d.id)) continue; // pudo quitarse entretanto
            if (action === 'pause' && ['active', 'queued'].includes(d.state)) await mgr.pause(d.id);
            if (action === 'resume' && d.state === 'paused') mgr.resume(d.id);
            if (action === 'extract' && d.unpack?.state === 'offer') mgr.extract(d.id);
            if (action === 'extract-skip' && d.unpack?.state === 'offer') await mgr.skipExtract(d.id);
            if (action === 'clear' && d.state === 'done' && !['queued', 'running'].includes(d.unpack?.state)) await mgr.remove(d.id, false);
          }
        });
      }
      const { d } = mgr.get(id);
      switch (action) {
        case 'pause': return mgr.pause(id);
        case 'resume': return mgr.resume(id);
        case 'restart': return mgr.restart(id);
        case 'remove': return mgr.remove(id, b.deleteFile === true);
        case 'update': return mgr.update(id, b);
        case 'report': return { text: report({ mgr, version: VERSION, item: mgr.get(id) }) };
        case 'extract': return mgr.extract(id, b);
        case 'extract-skip': return mgr.skipExtract(id);
        case 'extracted':
          if (!d.unpack?.path) throw new Error('El archivo todavía no está listo');
          if (!fs.existsSync(d.unpack.path) && !d.unpack.deleted) { await mgr.forgetExtract(id); throw new Error('Los archivos ya no están ahí. Puedes descomprimirlo otra vez.'); }
          return reveal(d.unpack.path, fs.existsSync(d.unpack.path) && fs.statSync(d.unpack.path).isFile());
        case 'await': mgr.awaiting = mgr.awaiting === id ? null : id; return;
        case 'open': case 'folder':
          if (!d.path || (action === 'open' && d.state !== 'done')) throw new Error('El archivo todavía no está listo');
          return reveal(d.state === 'done' ? d.path : d.path + '.part', action === 'folder');
      }
    }
    if (root === 'settings') { if (b.clipboard && !mgr.settings.clipboard) await clipboard.ready(); mgr.setSettings(b); watchCopies(); return providers.refresh(); }
    if (root === 'report') return { text: report({ mgr, version: VERSION, providers }) };
    if (root === 'probe') {
      const hit = mgr.modules.match(b.url);
      if (!hit) return look(b.url, {});
      const folder = { name: hit.module.name, total: null, resumable: false, type: 'text/html', category: 'Otros' };
      return hit.rule.items ? folder : lookModule(b.url).catch(e => { if (e.folder) return folder; throw e; });
    }
    if (root === 'grab' && id === 'stop') return grabbing?.ac.abort();
    if (root === 'grab' && id === 'take') return settle(b.ids);
    if (root === 'grab') return grab(b);
    if (root === 'pair') {
      if (b.allow && pairing && b.origin === pairing) mgr.setSettings({ trusted: [...mgr.settings.trusted, pairing] });
      pairing = null; return;
    }
    if (root === 'extension') return reveal(EXTENSION_DIR);
    if (root === 'inbox') { const l = inbox; inbox = []; return { links: l }; }
    if (root === 'providers') return providers.act(id, action, b.arg);
    if (root === 'update' && id === 'install') { updater.install(); return; }
    if (root === 'update') return { version: (await updater.check())?.version ?? null };
    if (root === 'remote') { if (id) remote.set(id); return { link: remote.link }; }
    if (root === 'quit') return;
    throw new Error('Operación desconocida');
  }

  /** Con `module`, falla si en lugar del archivo llega una página. */
  async function look(url, headers, module) {
    if (!isLink(url)) throw new Error('Solo se admiten enlaces HTTP, HTTPS y FTP');
    const r = await probe(url, { headers, ...via(mgr.settings), timeout: 10000 });
    const name = nameFromHeaders(r.res.headers, r.url);
    if (module && /^(text\/html|application\/xhtml)/i.test(r.type ?? '') && !/\.html?$/i.test(name)) throw await refusal(module, r.res);
    r.res.destroy();
    if (isVideo(r.url, r.type)) {
      const video = await lookVideo(url, headers, mgr.settings, AbortSignal.timeout(20000));
      return { name: videoName({ url }), total: null, resumable: true, type: r.type, category: 'Video', video, tool: await mgr.ffmpeg.info() };
    }
    return { name, total: r.total, resumable: r.resumable, type: r.type, category: categoryOf(name) };
  }

  async function ext(op, b) {
    const h = { ...(b.cookies && { Cookie: line(b.cookies) }), ...(b.referrer && { Referer: line(b.referrer) }), ...(b.userAgent && { 'User-Agent': line(b.userAgent) }) };
    if (op === 'look') return look(b.url, h);
    if (op === 'capture') {
      // Se comprueba que la app obtiene el MISMO archivo que el navegador; si no, sigue el navegador.
      let info;
      try { info = await look(b.url, h); } catch (e) { return { accepted: false, reason: e.message }; }
      const html = /^(text\/html|application\/xhtml)/;
      if (html.test(info.type) && !html.test(b.mime ?? '')) return { accepted: false, reason: 'requiere el navegador' };
      if (b.size > 0 && info.total != null && info.total !== b.size) return { accepted: false, reason: 'tamaño distinto' };
      if (mgr.awaiting) {
        const w = mgr.items.get(mgr.awaiting);
        if (w && (w.d.total == null || w.d.total === info.total)) { await mgr.update(w.d.id, { ...b, plain: true }); return { accepted: true, renewed: true }; }
      }
      const d = mgr.add({ ...b, name: b.name || info.name, plain: true });
      return { accepted: true, id: d.id };
    }
    if (op === 'hello') return { ok: true };
    if (op === 'add') { mgr.add(b); return { accepted: true }; }
    if (op === 'links') {
      const links = (b.links ?? []).filter(isHttp).slice(0, 5000).map(item), urls = new Set(links.map(l => l.url));
      inbox = [...links, ...inbox.filter(l => l.copied && !urls.has(l.url))]; // lo anterior de la extensión se sustituye; lo copiado se conserva
      push();
      return { accepted: true, count: links.length, watching: clients.size > 0 };
    }
    throw new Error('Operación desconocida');
  }

  async function grab({ url, depth, maxPages, below }) {
    if (grabbing) throw new Error('Ya hay una búsqueda de enlaces en marcha');
    const ac = new AbortController(), job = grabbing = { ac, progress: { pages: 0, links: 0 } };
    try {
      await settle([]).catch(() => {}); // lo que quedó sin elegir de una búsqueda anterior
      const hit = mgr.modules.match(url);
      if (hit?.folder && !+depth) {
        const links = await mgr.modules.list(url, { signal: ac.signal, progress: job.progress });
        if (links.length) return { links: links.map(l => ({ ...item(l.url), ...(l.name && named(l.name, hit.module)) })) };
      }
      let links = [], failure;
      try {
        if (hit?.folder && !+depth) links = [];
        else if (hit && !+depth) { await lookModule(url, ac.signal); return { links: [item(url)] }; }
        else links = (await search()).map(item);
      } catch (e) { failure = e; }
      if (ac.signal.aborted || (!hit && links.some(l => !['Otros', 'Imágenes'].includes(l.category)))) { if (failure) throw failure; return { links }; }
      // Raudal no encuentra nada que parezca un archivo: lo intenta JDownloader, si está conectado.
      job.progress.jd = true;
      const more = await providers.find(url, ac.signal).catch(e => { if (ac.signal.aborted) return []; throw e; });
      if (more?.length) {
        offered = new Set(more.map(l => l.jd));
        return { links: more.map(l => ({ ...l, category: categoryOf(l.name) })), by: 'jdownloader' };
      }
      if (failure) throw failure;
      return { links, by: more ? 'none' : 'off' };
    } finally { grabbing = null; }

    function search() {
      return crawl(url, { depth: Math.min(5, Math.max(0, +depth || 0)), maxPages: Math.min(2000, Math.max(1, +maxPages || 200)), below: !!below,
        net: via(mgr.settings), signal: ac.signal, progress: job.progress });
    }
  }

  /** Lo que hay detrás de un enlace de un módulo; falla si el sitio no entrega el archivo. */
  async function lookModule(url, signal = AbortSignal.timeout(20000)) {
    const t = await mgr.modules.resolve(url, { 'User-Agent': 'Raudal' }, signal), info = await look(t.url, t.headers, t.module);
    if (t.name) { info.name = safeName(t.name); info.category = categoryOf(info.name); }
    return info;
  }

  /** Solo toca lo que Raudal puso en el capturador, nunca lo que ya tenía el usuario. */
  async function settle(ids) {
    const take = (ids ?? []).map(String).filter(x => offered.has(x)), drop = [...offered].filter(x => !take.includes(x));
    if (!offered.size) return;
    offered = new Set();
    await providers.settle(take, drop);
  }

  const named = (name, module) => ({ name, category: categoryOf(name) === 'Otros' ? module.name : categoryOf(name) });
  function item(url) {
    const hit = isHttp(url) && mgr.modules.match(url);
    return hit ? { url, ...named(hit.name || nameFromUrl(url), hit.module) } : plainItem(url);
  }

  return { server, port, token, mgr, providers, remote, close };
}

function plainItem(url) {
  if (isMagnet(url)) return { url, name: new URLSearchParams(url.slice(8)).get('dn') || 'Magnet', category: 'Magnet' };
  let name = nameFromUrl(url);
  // descarga.php?archivo=manual.pdf: el nombre está en los parámetros.
  if (categoryOf(name) === 'Otros') name = [...new URL(url).searchParams.values()].map(v => v.split(/[\\/]/).pop()).find(v => categoryOf(v) !== 'Otros') ?? name;
  return { url, name, category: isVideo(url) ? 'Video' : categoryOf(name) };
}
const line = v => String(v ?? '').replace(/[\r\n]/g, '');

async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new Error('Se esperaba JSON');
  let s = '';
  req.setEncoding('utf8');
  for await (const c of req) { s += c; if (s.length > 4e6) throw new Error('Petición demasiado grande'); }
  const v = JSON.parse(s || '{}');
  if (!v || typeof v !== 'object') throw new Error('Petición no válida');
  return v;
}

function reveal(file, select) {
  if (!fs.existsSync(file)) throw new Error('El archivo ya no está en esa carpeta');
  const opts = { detached: true, stdio: 'ignore' };
  let p;
  if (process.platform === 'win32') p = spawn('explorer.exe', [select ? `/select,"${file}"` : `"${file}"`], { ...opts, windowsVerbatimArguments: true });
  else p = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [select ? path.dirname(file) : file], opts);
  p.on('error', () => {});
  p.unref();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(DATA, { recursive: true });
  watch(DATA);
  const app = await serve({ onQuit: () => process.exit(0), autoCheck: true });
  console.log(`Raudal en http://127.0.0.1:${app.port}`);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, async () => { await app.close(); process.exit(0); });
}
