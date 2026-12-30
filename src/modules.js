// Módulos: reglas para sacar el archivo de sitios que lo enseñan en una página (MediaFire, Google Drive, Dropbox…).
// Son datos, no código, y van aparte del programa para poder corregirlas sin sacar otra versión.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, open, via } from './net.js';
import { text } from './crawl.js';
import { isHttp, writeJson } from './util.js';

const URL_NEW = process.env.ADM_MODULOS || 'https://raudal.wicer.app/modulos.json';
/** Solo valen las reglas firmadas con la clave privada de Raudal: quien controle la web no puede cambiar de dónde se descarga. */
export const KEY = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbxuQDzxvwJxNGoyuteU1NIEBjU9xkSSVSMFE0Hhacv20rEMaCTkR2SjvniGoJKRfJ93n+FGuonusBuf28ICTtA==';
const FORMAT = 1, RETRY_MS = 10 * 60e3, MAX_FOLDERS = 50, MAX_ITEMS = 5000, PAUSE_MS = 200, BUSY = -3;
const BUNDLED = JSON.parse(fs.readFileSync(new URL('./modulos.json', import.meta.url), 'utf8'));

export class ModuleError extends Error { code = 'page'; folder = false; }

/** Comprueba y prepara un juego de reglas; lanza si no lo entiende esta versión. */
function compile(data) {
  if (data?.format !== FORMAT || !Number.isInteger(data.version) || !Array.isArray(data.modules)) throw new Error('Formato de módulos no admitido');
  const re = s => { if (typeof s !== 'string') throw new Error('Regla de módulo no válida'); return new RegExp(s, 'i'); };
  return { version: data.version, modules: data.modules.map(m => ({ id: String(m.id), name: String(m.name), rules: m.rules.map(r => ({
    ...r, match: re(r.match), items: r.items && re(r.items), find: r.find?.map(f => ({ ...f, re: re(f.re) })),
  })) })) };
}

/** Lee el sobre firmado: { modulos: '<json>', firma: '<base64>' }. */
export function unseal(sealed, key = KEY) {
  const { modulos, firma } = JSON.parse(sealed);
  const pub = crypto.createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' });
  if (!crypto.verify('sha256', Buffer.from(modulos), pub, Buffer.from(firma, 'base64'))) throw new Error('La firma de los módulos no es válida');
  return compile(JSON.parse(modulos));
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = s => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, d, x, n) => {
  try { return n ? ENTITIES[n.toLowerCase()] ?? all : String.fromCodePoint(d ? +d : parseInt(x, 16)); } catch { return all; }
});
/** {0} es el enlace, {1}… los grupos de la regla y {q:x} el parámetro x del enlace. */
const fill = (t, m) => t.replace(/\{(?:(\d)|q:(\w+))\}/g, (_, n, q) => q ? encodeURIComponent(new URL(m[0]).searchParams.get(q) ?? '') : m[n] ?? '');
/** Ni la página ni la API deciden a qué servidor se va: solo valen los del propio sitio. */
const own = (link, rule) => { const h = new URL(link).hostname; return rule.hosts.some(x => h === x || h.endsWith('.' + x)); };
/** El nombre va cifrado con la clave que la propia API entrega junto a él. */
function nodeName({ a, k }) {
  try {
    const b = Buffer.from(k, 'base64url'), d = crypto.createDecipheriv('aes-128-cbc', b.length === 32 ? Buffer.from(b.subarray(0, 16).map((x, i) => x ^ b[i + 16])) : b, Buffer.alloc(16)).setAutoPadding(false);
    const s = Buffer.concat([d.update(Buffer.from(a, 'base64url')), d.final()]).toString().replace(/\0+$/, '');
    return s.startsWith('MEGA{') ? String(JSON.parse(s.slice(4)).n ?? '') : '';
  } catch { return ''; }
}
const decode = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };

export class Modules {
  fails = {}; // por módulo, para el informe
  #tried = 0; #updating = null;
  constructor({ dir, settings, url = URL_NEW, key = KEY, bundled = BUNDLED }) {
    Object.assign(this, { settings, url, key, file: path.join(dir, 'modulos.json') });
    this.set = compile(bundled);
    try {
      const saved = unseal(JSON.parse(fs.readFileSync(this.file, 'utf8')).sobre, key);
      if (saved.version > this.set.version) this.set = saved;
    } catch {} // no hay, se tocó a mano o es de otra versión: valen las que trae el programa
  }

  /** Regla que corresponde a un enlace, o null. */
  match(url) {
    if (!isHttp(url)) return null;
    for (const module of this.set.modules) for (const rule of module.rules) {
      const m = rule.match.exec(url);
      if (m) { const g = [url, ...m.slice(1)]; return { module, rule, g, folder: !!rule.items || (!!rule.api && !m[2]), name: rule.name ? decode(fill(rule.name, g)) : '' }; }
    }
    return null;
  }

  /** Dirección directa del archivo en este momento; null si ningún módulo se ocupa del enlace. */
  async resolve(url, headers = {}, signal) {
    const hit = this.match(url);
    if (!hit) return null;
    const { module } = hit;
    if (hit.rule.items) throw several(module);
    if (hit.rule.direct) return this.#target(url, fill(hit.rule.direct, hit.g), headers, module);
    const get = h => h.rule.api ? this.#transfer(h, headers, signal) : h.rule.find ? this.#find(h, headers, signal) : null;
    let found = await get(hit);
    if (!found && await this.#refresh()) { const again = this.match(url); if (again) found = await get(again); }
    if (!found) { this.failed(module); throw new ModuleError(refused(module)); }
    if (hit.rule.api) return { ...found, module };
    return this.#target(url, found.url, { ...headers, Referer: found.page }, module);
  }

  async #find({ rule, g }, headers, signal) {
    const page = fill(rule.page, g);
    const r = await this.#page(page, this.#target(g[0], page, headers).headers, signal);
    for (const f of rule.find) {
      let link = f.re.exec(r.html)?.[1];
      if (!link) continue;
      link = f.base64 ? Buffer.from(link, 'base64').toString() : plain(link);
      if (!isHttp(link)) continue;
      if (own(link, rule)) return { url: link, page: r.url };
    }
    return null;
  }

  /** transfer.it: el archivo se pide a la API abierta de la propia web, que lo entrega ya descifrado. null si no lo da. */
  async #transfer({ module, rule, g: [, id, file] }, headers, signal) {
    const h = { 'User-Agent': headers['User-Agent'] ?? 'Raudal' };
    const files = await this.#files(rule, id, signal);
    if (!file && files.length > 1) throw several(module);
    const f = file ? files.find(x => x.id === file) : files[0];
    const link = f && (await this.#ask(rule, id, { a: 'g', n: f.id, pt: 1, g: 1, ssl: 1 }, signal))?.g;
    return typeof link === 'string' && isHttp(link) && own(link, rule) ? { url: link, headers: h, name: f.name } : null;
  }

  async #files(rule, id, signal) {
    const r = await this.#ask(rule, id, { a: 'f', c: 1, r: 1, xnc: 1 }, signal);
    return (Array.isArray(r?.f) ? r.f : []).filter(n => n.t === 0 && /^[\w-]{8}$/.test(n.h)).slice(0, MAX_ITEMS).map(n => ({ id: n.h, name: nodeName(n) }));
  }

  /** Una pregunta a la API; null si contesta con un código de error (caducado, con contraseña…). */
  async #ask(rule, id, question, signal) {
    for (let i = 0; ; i++) {
      const { res } = await open(`${rule.api}?x=${id}`, { ...via(this.settings), signal, body: JSON.stringify([question]), headers: { 'User-Agent': 'Raudal', 'Content-Type': 'application/json' } });
      if (res.statusCode !== 200) { res.destroy(); throw new HttpError(res.statusCode, res.headers); }
      let s = '';
      res.setEncoding('utf8');
      for await (const c of res) { s += c; if (s.length > 20e6) throw new Error('La respuesta del sitio es demasiado grande'); }
      let r; try { r = [JSON.parse(s)].flat()[0]; } catch { return null; }
      if (r === BUSY && i < 3) { await new Promise(ok => setTimeout(ok, PAUSE_MS << i)); continue; }
      return r && typeof r === 'object' && !r.err ? r : null;
    }
  }

  /** Las credenciales del enlace no viajan a otro servidor. */
  #target(from, url, headers, module) {
    const same = new URL(from).origin === new URL(url).origin;
    return { url, module, headers: same ? headers : Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(cookie|authorization)$/i.test(k))) };
  }

  async #page(url, headers, signal) {
    const r = await text(url, { ...via(this.settings), headers }, signal);
    return { url: r.url, html: r.html ?? '' };
  }

  /** Archivos de una carpeta compartida y de sus subcarpetas: [{ url, name }]. */
  async list(url, { signal, progress = {} } = {}) {
    const first = this.match(url);
    if (first?.rule.api) {
      const files = await this.#files(first.rule, first.g[1], signal), base = url.replace(/#.*/s, '');
      Object.assign(progress, { pages: 1, links: files.length });
      if (!files.length) { this.failed(first.module); throw new ModuleError(refused(first.module)); }
      return files.map(f => ({ url: base + '#' + f.id, name: f.name }));
    }
    const out = new Map(), seen = new Set(), queue = [url];
    progress.pages = 0;
    while (queue.length && seen.size < MAX_FOLDERS && out.size < MAX_ITEMS && !signal?.aborted) {
      const hit = this.match(queue.shift()), page = hit?.folder && fill(hit.rule.page, hit.g);
      if (!page || seen.has(page)) continue;
      if (seen.size) await new Promise(ok => setTimeout(ok, PAUSE_MS));
      seen.add(page);
      let r;
      try { r = await this.#page(page, undefined, signal); } catch (e) { if (seen.size === 1) throw e; continue; }
      progress.pages++;
      for (const m of r.html.matchAll(new RegExp(hit.rule.items, 'gi'))) {
        let link; try { link = new URL(plain(m[1]), r.url).href; } catch { continue; }
        const it = this.match(link);
        if (it?.module.id !== hit.module.id) continue;
        if (it.folder) queue.push(link); else out.set(link, { url: link, name: plain(m[2] ?? '').trim() || it.name });
      }
      progress.links = out.size;
    }
    return [...out.values()];
  }

  failed(module) { const f = this.fails[module.id] ??= { n: 0 }; f.n++; f.at = Date.now(); }

  /** Tras un fallo se mira si hay reglas nuevas, sin insistir. Devuelve si las hay. */
  async #refresh() {
    if (!this.settings.checkUpdates || Date.now() - this.#tried < RETRY_MS) return this.#updating ?? false;
    this.#tried = Date.now();
    return this.update().catch(() => false);
  }

  /** Trae las reglas publicadas; solo se cambian por unas firmadas y más nuevas. */
  update() {
    return this.#updating ??= (async () => {
      const { res } = await open(this.url, { ...via(this.settings), headers: { 'User-Agent': 'Raudal' }, signal: AbortSignal.timeout(20000) });
      if (res.statusCode !== 200) { res.destroy(); throw new HttpError(res.statusCode); }
      let s = '';
      res.setEncoding('utf8');
      for await (const c of res) { s += c; if (s.length > 1e6) throw new Error('Módulos demasiado grandes'); }
      const set = unseal(s, this.key);
      if (set.version <= this.set.version) return false;
      writeJson(this.file, { sobre: s });
      this.set = set; this.fails = {};
      return true;
    })().finally(() => { this.#updating = null; });
  }
}

const several = m => Object.assign(new ModuleError(`El enlace es una carpeta de ${m.name}. Pulsa «Buscar archivos» para elegir qué bajar.`), { folder: true });
/** Google Drive lo dice en el título de la página que manda en lugar del archivo. */
const LIMIT = /<title>[^<]*quota exceeded/i, LIMIT_BYTES = 65536;
/** Error que explica por qué llegó una página en lugar del archivo; lee el principio de la respuesta. */
export async function refusal(module, res) {
  let s = '';
  try { for await (const c of res) { s += c.toString('latin1'); if (s.length > LIMIT_BYTES) break; } } catch {} // sin la página vale el mensaje general
  return LIMIT.test(s) ? Object.assign(new ModuleError(`Este archivo ha superado el límite de descargas de ${module.name} para quien entra sin cuenta. Prueba dentro de 24 horas.`), { code: 'limit' }) : new ModuleError(refused(module));
}
const refused = m => `${m.name} no ha entregado el archivo: puede haber caducado, ser privado, pedir una contraseña o una comprobación, o haber superado su límite de descargas. Ábrelo en el navegador.`;
