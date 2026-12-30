import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { Download, friendly } from './download.js';
import { Limiter } from './limiter.js';
import { isVideo } from './manifest.js';
import { Ffmpeg } from './ffmpeg.js';
import { canExtract, dropTemp, extract, partOf, tempFor } from './extract.js';
import { isTransient, probe, via } from './net.js';
import { isHttp, isLink, nameFromUrl, parseChecksum, readJson, safeName, writeJson } from './util.js';
import { Modules } from './modules.js';
import { redact, Vault } from './vault.js';

/** En Linux el nombre depende del idioma del escritorio (Descargas, Téléchargements…). */
export function downloadsDir(home = os.homedir(), platform = process.platform, config = process.env.XDG_CONFIG_HOME || path.join(home, '.config')) {
  if (platform === 'linux') try {
    const dir = /^XDG_DOWNLOAD_DIR="(.+)"/m.exec(fs.readFileSync(path.join(config, 'user-dirs.dirs'), 'utf8'))?.[1].replace(/^\$HOME(?=\/|$)/, () => home);
    if (dir?.startsWith('/') && path.resolve(dir) !== path.resolve(home)) return path.normalize(dir);
  } catch {}
  return path.join(home, 'Downloads');
}

export const DEFAULTS = {
  dir: downloadsDir(),
  useCategories: true,
  connections: 16,
  maxActive: 4,
  retries: 10,
  limit: 0,
  proxy: '',
  ffmpeg: '',
  videoQuality: 0, // altura máxima que se elige sola; 0 = la mejor
  queues: [{ id: 'scheduled', name: 'Programada', enabled: false, start: '01:00', stop: '07:00', days: [0, 1, 2, 3, 4, 5, 6], maxActive: 0, syncHours: 0 }],
  quota: { mb: 0, hours: 1 },
  logins: [], // { host, type: 'basic' | 'ntlm' | 'windows', user, password }
  antivirus: '',
  extract: 'ask', // al terminar de bajar un comprimido: 'ask', 'always' o 'never'
  extractDelete: false, // borrar el comprimido después de descomprimirlo
  archivePasswords: [], // { password } de los comprimidos, primero la última que sirvió
  checkUpdates: true,
  clipboard: false, // capturar los enlaces que se copian: solo si se pide
  trusted: [], // orígenes de la extensión que el usuario ha permitido
  guided: false, // ya se enseñó cómo instalar la extensión
  language: '',
  shutdownWhenDone: false,
  remote: { enabled: false, password: '' }, // la clave del mando a distancia; se cifra como las demás
  providers: {
    qbittorrent: { enabled: false, url: 'http://127.0.0.1:8080', user: '', password: '' },
    jdownloader: { enabled: false, url: 'http://127.0.0.1:3128' },
    aria2: { enabled: false, url: 'http://127.0.0.1:6800/jsonrpc', password: '' },
  },
};

const PUBLIC = ['id', 'url', 'name', 'path', 'category', 'total', 'state', 'error', 'errorCode', 'queue', 'createdAt',
  'finishedAt', 'resumable', 'connections', 'limit', 'referrer', 'checksum', 'verified', 'percent', 'kind', 'scan', 'checkedAt', 'retryAt', 'unpack'];
const MAX_PASSWORDS = 100;
const MAX_TRIES = 40; // con esperas de hasta 15 minutos, unas 8 horas sin conexión

export const isExtension = o => /^(moz-extension:\/\/[\da-f-]{36}|chrome-extension:\/\/[a-p]{32})$/.test(o ?? '');

export class Manager {
  items = new Map();
  awaiting = null; // id de la descarga que espera un enlace renovado desde el navegador
  #worked = false;
  #held = 0; #late = false; #next = 0;
  constructor(dataDir, vault = new Vault(dataDir), modules = {}) {
    this.dataDir = dataDir;
    this.vault = vault;
    fs.mkdirSync(dataDir, { recursive: true });
    const saved = readJson(path.join(dataDir, 'settings.json'), {}, vault);
    this.settings = { ...structuredClone(DEFAULTS), ...saved, quota: { ...DEFAULTS.quota, ...saved.quota }, providers: structuredClone(DEFAULTS.providers) };
    this.settings.archivePasswords = this.settings.archivePasswords.filter(p => p?.password); // sin las que no se pudieron descifrar
    if (saved.schedule) { // v0.1 tenía un único horario
      if (!saved.queues) Object.assign(this.settings.queues[0], saved.schedule);
      delete this.settings.schedule;
    }
    this.usage = readJson(path.join(dataDir, 'usage.json'), { since: 0, bytes: 0 });
    for (const k in this.settings.providers) Object.assign(this.settings.providers[k], saved.providers?.[k]);
    this.limiter = new Limiter(this.settings.limit);
    this.ffmpeg = new Ffmpeg({ dir: dataDir, settings: this.settings });
    this.modules = new Modules({ dir: dataDir, settings: this.settings, ...modules });
    this.ctx = { modules: this.modules, tool: this.ffmpeg, settings: this.settings, limiter: this.limiter, count: n => this.#count(n), taken: p => [...this.items.values()].some(x => x.d.path === p && x.d.state !== 'done') };
    const list = readJson(path.join(dataDir, 'downloads.json'), [], vault);
    for (const d of list) {
      if (LIVE.includes(d.state)) d.state = 'queued';
      if (d.kind === 'hls') d.kind = 'video'; // así lo guardaban las versiones anteriores a la 0.8
      if (['queued', 'running'].includes(d.unpack?.state)) { dropTemp(d.unpack.tmp); d.unpack = { state: 'queued' }; }
      this.items.set(d.id, new Download(d, this.ctx));
    }
    this.#protect();
    this.timer = setInterval(() => this.tick(), 1000);
    this.saver = setInterval(() => this.checkpoint(), 5000);
  }

  /** Cifra lo que dejó en claro una versión anterior y aparta lo que no se pudo descifrar. */
  #protect() {
    const { vault, dataDir } = this, file = n => path.join(dataDir, n);
    if (vault.lost) for (const n of ['settings.json', 'downloads.json']) try { fs.copyFileSync(file(n), file(n + '.ilegible')); } catch {}
    if (!vault.legacy) return;
    this.#writeSettings();
    this.#flush();
    if (vault.active) for (const n of ['settings.json.corrupto', 'downloads.json.corrupto']) {
      try { fs.writeFileSync(file(n), redact(fs.readFileSync(file(n), 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  #writeSettings() { writeJson(path.join(this.dataDir, 'settings.json'), this.settings, this.vault); }

  add(o) {
    if (!isLink(o.url)) throw new Error('Solo se admiten enlaces HTTP, HTTPS y FTP');
    if (o.dir && !path.isAbsolute(o.dir)) throw new Error('La carpeta debe ser una ruta completa');
    const d = {
      id: crypto.randomUUID(), url: o.url, createdAt: Date.now(),
      state: o.paused ? 'paused' : 'queued', queue: this.#queueId(o.queue),
      name: o.name ? safeName(o.name) : '', dir: o.dir || '', category: 'Otros',
      referrer: isHttp(o.referrer) ? o.referrer : '', cookies: line(o.cookies), userAgent: line(o.userAgent),
      connections: clamp(o.connections, 0, 32), limit: clamp(o.limit, 0, 1e12), checksum: parseChecksum(o.checksum),
      kind: isVideo(o.url, o.type) ? 'video' : 'http', total: null,
    };
    if (o.video && typeof o.video === 'object') d.video = { quality: line(o.video.quality), audio: line(o.video.audio), subs: [o.video.subs ?? []].flat().slice(0, 100).map(line) };
    if (o.plain) d.plain = true; // el navegador ya dio la dirección del archivo, con su sesión: los módulos no intervienen
    this.items.set(d.id, new Download(d, this.ctx));
    this.save(); this.tick();
    return d;
  }

  /** Muchas operaciones seguidas se guardan una sola vez: con miles de descargas, escribir la lista en cada una bloquea el servicio. */
  async batch(f) {
    this.#held++;
    try { return await f(); } finally {
      if (!--this.#held && this.#late) { this.#late = false; this.save(); this.tick(); }
    }
  }

  get(id) { const x = this.items.get(id); if (!x) throw new Error('Esa descarga ya no está en la lista'); return x; }

  async pause(id) {
    const x = this.get(id);
    x.requeue = false;
    if (x.running) await x.stop();
    if (x.d.state === 'queued') x.d.state = 'paused';
    if (x.d.retryAt) { delete x.d.retryAt; x.d.error = null; }
    this.save();
  }
  resume(id) {
    const { d } = this.get(id);
    delete d.retryAt; d.tries = 0;
    if (d.state === 'paused' || d.state === 'error') { d.state = 'queued'; d.error = null; d.now = true; }
    this.save(); this.tick();
  }
  async restart(id) {
    const x = this.get(id);
    await Promise.all([x.stop(), this.#dropUnpack(x)]);
    if (x.d.path) await fs.promises.rm(x.part, { force: true });
    await dropWork(x.d);
    Object.assign(x.d, { segments: null, state: 'queued', error: null, total: null, path: null, verified: false, replace: false, now: true, tries: 0 });
    delete x.d.retryAt;
    this.save(); this.tick();
  }
  async remove(id, deleteFile) {
    const x = this.get(id);
    await Promise.all([x.stop(), this.#dropUnpack(x)]);
    if (x.d.path) {
      if (x.d.state !== 'done') await fs.promises.rm(x.part, { force: true });
      else if (deleteFile) await fs.promises.rm(x.d.path, { force: true });
    }
    await dropWork(x.d);
    this.items.delete(id);
    if (this.awaiting === id) this.awaiting = null;
    this.save();
  }
  async update(id, o) {
    const x = this.get(id), { d } = x;
    if (o.url) {
      if (!isLink(o.url)) throw new Error('Solo se admiten enlaces HTTP, HTTPS y FTP');
      await Promise.all([x.stop(), this.#dropUnpack(x)]);
      Object.assign(d, { url: o.url, verify: true, validator: null, state: 'queued', error: null, now: true, tries: 0, plain: !!o.plain });
      delete d.retryAt;
      if (o.cookies != null) d.cookies = line(o.cookies);
      if (o.userAgent) d.userAgent = line(o.userAgent);
      if (this.awaiting === id) this.awaiting = null;
    }
    if (o.limit != null) { d.limit = clamp(o.limit, 0, 1e12); x.limiter.set(d.limit); }
    if (o.queue) d.queue = this.#queueId(o.queue);
    this.save(); this.tick();
  }

  /** ¿Hay que descomprimirlo, preguntarlo o nada? Un RAR en partes espera a tenerlas todas. */
  #arrived(x) {
    const { extract: mode } = this.settings, name = path.basename(x.d.path ?? ''), part = partOf(name);
    if (mode === 'never' || x.d.state !== 'done' || x.d.resync) return delete x.d.resync; // lo que se vuelve a bajar solo no se abre cada vez
    const group = part ? this.#parts(x.d) : [x];
    if (group.some(y => y.d.state !== 'done')) return;
    const first = part ? group.find(y => partOf(path.basename(y.d.path)).n === 1) : x;
    if (first && canExtract(path.basename(first.d.path)) && !first.d.unpack) first.d.unpack = { state: mode === 'always' ? 'queued' : 'offer' };
  }
  /** Las demás partes del mismo RAR que hay en la lista, también las que aún no tienen archivo. */
  #parts(d) {
    const { base } = partOf(path.basename(d.path)), dir = path.dirname(d.path);
    return [...this.items.values()].filter(({ d: o }) => partOf(o.path ? path.basename(o.path) : o.name || nameFromUrl(o.url))?.base === base && (!o.path || path.dirname(o.path) === dir));
  }
  /** `password` es para este archivo; con `remember`, si sirve se guarda para los siguientes. */
  extract(id, { password, remember } = {}) {
    const x = this.get(id), { d } = x;
    if (d.state !== 'done' || !canExtract(path.basename(d.path))) throw new Error('Ese archivo no se puede descomprimir');
    if (!['queued', 'running'].includes(d.unpack?.state)) {
      d.unpack = { state: 'queued' };
      x.key = password ? { password: line(password).slice(0, 200), remember: !!remember } : null; // solo en memoria: nunca en la lista
    }
    this.save(); this.tick();
  }
  /** Con una contraseña nueva se vuelven a intentar los que esperaban una. */
  #retryLocked() {
    for (const y of this.items.values()) if (y.d.state === 'done' && y.d.unpack?.state === 'error' && y.d.unpack.code === 'password') this.extract(y.d.id);
  }
  #keepPassword(password) {
    const s = this.settings;
    if (s.archivePasswords[0]?.password === password) return;
    s.archivePasswords = [{ password }, ...s.archivePasswords.filter(p => p.password !== password)].slice(0, MAX_PASSWORDS);
    this.#writeSettings();
  }
  /** Detiene la descompresión o descarta la propuesta. */
  async skipExtract(id) {
    const x = this.get(id);
    if (x.d.unpack?.state !== 'done') await this.#dropUnpack(x);
    this.save(); this.#maybeShutdown();
  }
  async forgetExtract(id) { await this.#dropUnpack(this.get(id)); this.save(); }
  async #dropUnpack(x) {
    x.unpacking?.ctl.abort();
    await x.unpacking?.end;
    delete x.d.unpack;
  }
  /** De una en una: varias a la vez solo harían saltar el disco de un sitio a otro. */
  #unpackNext() {
    const all = [...this.items.values()];
    if (all.some(x => x.unpacking)) return;
    const x = all.find(x => x.d.unpack?.state === 'queued' && x.d.state === 'done');
    if (!x) return;
    const { d } = x, ctl = new AbortController(), tmp = tempFor(d.path);
    d.unpack = { state: 'running', percent: null, tmp };
    const progress = n => { const percent = Math.floor(n * 100); if (percent !== d.unpack.percent) d.unpack = { ...d.unpack, percent }; };
    const work = async () => {
      try {
        const saved = this.settings.archivePasswords.map(p => p.password);
        const { password, ...r } = await (this.ctx.extract ?? extract)(d.path, { tmp, signal: ctl.signal, progress, password: x.key?.password, saved });
        if (password && (x.key?.remember || saved.includes(password))) this.#keepPassword(password);
        x.key = null;
        d.unpack = { state: 'done', ...r };
        if (password && !saved.includes(password) && this.settings.archivePasswords[0]?.password === password) this.#retryLocked();
        if (this.settings.extractDelete && !this.settings.queues.some(q => q.id === d.queue && q.syncHours)) {
          const own = partOf(path.basename(d.path)) ? this.#parts(d).filter(y => y.d.state === 'done') : [x];
          for (const y of own) await fs.promises.rm(y.d.path, { force: true });
          d.unpack = { ...d.unpack, deleted: true };
        }
      } catch (e) {
        if (ctl.signal.aborted) d.unpack = { state: 'queued' };
        else if (d.unpack.state !== 'done') { d.unpack = { state: 'error', error: friendly(e), code: e.code }; x.key = null; }
      }
      x.unpacking = null;
      if (this.closed) return;
      this.save(); this.#maybeShutdown(); this.tick();
    };
    x.unpacking = { ctl };
    this.save(); // queda anotada la carpeta provisional, por si se corta la luz
    x.unpacking.end = work();
  }

  #queueId(id) { return this.settings.queues.some(q => q.id === id) ? id : 'main'; }

  #count(n) {
    const { usage: u, settings: { quota } } = this;
    u.bytes += n;
    if (quota.mb && u.bytes >= quota.mb * 1048576 && !this.blocked) { this.blocked = true; queueMicrotask(() => this.tick()); }
  }
  /** ¿Se agotó la cuota de MB de este periodo? */
  #overQuota(now) {
    const { usage: u, settings: { quota } } = this, period = quota.hours * 3600e3;
    if (now - u.since >= period || now < u.since) Object.assign(u, { since: +now, bytes: 0 });
    this.blocked = quota.mb > 0 && u.bytes >= quota.mb * 1048576;
    this.quotaUntil = this.blocked ? u.since + period : null;
    return this.blocked;
  }

  setSettings(o) {
    const s = this.settings;
    if (o.dir != null) { if (!path.isAbsolute(o.dir)) throw new Error('La carpeta debe ser una ruta completa'); s.dir = o.dir; }
    if (o.proxy != null) { if (o.proxy && !isHttp(o.proxy)) throw new Error('El proxy debe tener la forma http://servidor:puerto'); s.proxy = o.proxy; }
    if (o.connections != null) s.connections = clamp(o.connections, 1, 32);
    if (o.maxActive != null) s.maxActive = clamp(o.maxActive, 1, 20);
    if (o.retries != null) s.retries = clamp(o.retries, 0, 100);
    if (o.limit != null) { s.limit = clamp(o.limit, 0, 1e12); this.limiter.set(s.limit); }
    for (const k of ['useCategories', 'shutdownWhenDone', 'checkUpdates', 'guided', 'clipboard', 'extractDelete']) if (o[k] != null) s[k] = !!o[k];
    if (o.videoQuality != null) s.videoQuality = clamp(o.videoQuality, 0, 10000);
    if (o.ffmpeg != null) s.ffmpeg = String(o.ffmpeg);
    if (o.antivirus != null) s.antivirus = o.antivirus === 'defender' ? 'defender' : '';
    if (o.extract != null) s.extract = ['always', 'never'].includes(o.extract) ? o.extract : 'ask';
    if (o.forgetPasswords) s.archivePasswords = [];
    if (o.addPasswords) {
      const list = String(o.addPasswords).split(/\r?\n/).map(p => p.trim().slice(0, 200)).filter(Boolean);
      s.archivePasswords = [...new Set([...list, ...s.archivePasswords.map(p => p.password)])].slice(0, MAX_PASSWORDS).map(password => ({ password }));
    }
    if (o.language != null) s.language = /^[a-z]{2}$/.test(o.language) ? o.language : '';
    if (o.quota) s.quota = { mb: clamp(o.quota.mb, 0, 1e9), hours: clamp(o.quota.hours, 1, 720) };
    if (o.trusted) s.trusted = o.trusted.filter(isExtension).slice(0, 20);
    if (o.queues) {
      const queues = o.queues.slice(0, 50).map(q => {
        if (![q.start, q.stop].every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Hora no válida');
        const name = line(q.name).trim().slice(0, 60);
        if (!name) throw new Error('Cada cola necesita un nombre');
        return { id: /^[\w-]{1,40}$/.test(q.id ?? '') && q.id !== 'main' ? q.id : crypto.randomUUID(), name, enabled: !!q.enabled, start: q.start, stop: q.stop,
          days: (q.days ?? []).map(Number).filter(n => n >= 0 && n < 7), maxActive: clamp(q.maxActive, 0, 20), syncHours: clamp(q.syncHours, 0, 8760) };
      });
      s.queues = queues;
      // Lo que quedaba en una cola borrada no debe arrancar por sorpresa.
      for (const { d } of this.items.values()) if (this.#queueId(d.queue) !== d.queue) { d.queue = 'main'; if (d.state === 'queued') d.state = 'paused'; }
      this.save();
    }
    if (o.logins) s.logins = o.logins.slice(0, 200).map(l => {
      const host = line(l.host).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
      if (!host) throw new Error('Cada acceso necesita un servidor');
      const type = ['basic', 'ntlm', 'windows'].includes(l.type) ? l.type : 'basic';
      if (type === 'windows') return { host, type, user: '', password: '' };
      const old = s.logins.find(x => x.host === host && x.user === l.user);
      return { host, type, user: line(l.user), password: line(l.password || old?.password) };
    });
    for (const [k, v] of Object.entries(o.providers ?? {})) {
      const p = s.providers[k];
      if (!p) continue;
      if (v.url != null) { if (!isHttp(v.url)) throw new Error('Dirección no válida para ' + k); p.url = v.url; }
      if (v.enabled != null) p.enabled = !!v.enabled;
      if (v.user != null) p.user = String(v.user);
      if (v.password) p.password = String(v.password); // vacío = conservar la guardada
    }
    this.#writeSettings();
    if (o.logins || o.providers) this.vault.lost = false; // el usuario ya las ha revisado
    if (o.addPasswords) this.#retryLocked();
    this.tick();
  }

  setRemote(remote) { this.settings.remote = remote; this.#writeSettings(); }

  publicSettings() {
    const s = structuredClone(this.settings);
    delete s.remote;
    s.archivePasswords = s.archivePasswords.length; // solo cuántas hay
    for (const p of Object.values(s.providers)) { p.hasPassword = !!p.password; delete p.password; }
    for (const l of s.logins) { l.hasPassword = !!l.password; delete l.password; }
    return s;
  }

  /** Los fallos pasajeros se reintentan solos, con más espera cada vez. */
  #retryLater(x) {
    const { d, failure } = x;
    if (d.state !== 'error' || !failure || !isTransient(failure) || !this.settings.retries) return;
    if (d.resumable && x.done > (d.triedAt ?? 0)) d.tries = 0;
    d.triedAt = x.done;
    d.tries = (d.tries ?? 0) + 1;
    // Sin nada descargado puede ser una dirección equivocada; sin reanudación, cada intento repite todo.
    if (d.tries > (d.resumable && x.done ? MAX_TRIES : 5)) return;
    d.retryAt = Date.now() + Math.max(failure.retryAfter ?? 0, Math.min(900e3, (this.ctx.retryMs ?? 10e3) * 2 ** Math.min(20, d.tries - 1)));
    d.state = 'queued';
  }
  /** Al despertar el equipo o volver la red no hay que esperar a que venza el plazo. */
  #wakeUp(all, now) {
    const slept = this.lastTick && now - this.lastTick > 30e3;
    this.lastTick = now;
    if (!all.some(x => x.d.retryAt)) { this.online = null; return; }
    const online = Object.values(os.networkInterfaces()).flat().some(i => !i.internal && !i.address.startsWith('fe80'));
    if (slept || (online && this.online === false)) for (const { d } of all) if (d.retryAt) d.retryAt = Math.min(d.retryAt, now + 3000);
    this.online = online;
  }

  tick(now = new Date()) {
    if (this.#held) { this.#late = true; return; }
    const { queues } = this.settings, over = this.#overQuota(now);
    const openNow = new Map(queues.map(q => [q.id, inWindow(q, now)]));
    const may = x => !over && (x.d.now || (openNow.get(x.d.queue) ?? true));
    const all = [...this.items.values()];
    this.#wakeUp(all, +now);
    // Al cerrar el horario, lo programado vuelve a la cola salvo lo que el usuario inició a mano.
    // Por cuota no se corta lo que no se puede reanudar: habría que bajarlo entero otra vez.
    for (const x of all) if (x.running && x.d.state === 'active' && !may(x) && !(over && x.d.resumable !== true)) { x.requeue = true; x.stop(); }
    const running = all.filter(x => x.running), busy = id => running.filter(x => x.d.queue === id).length;
    let slots = this.settings.maxActive - running.length;
    for (const x of all) {
      if (slots <= 0) break;
      if (x.running || x.d.state !== 'queued' || x.d.retryAt > now || !may(x)) continue;
      const cap = queues.find(q => q.id === x.d.queue)?.maxActive;
      if (cap && !x.d.now && busy(x.d.queue) >= cap) continue;
      slots--;
      running.push(x);
      this.#worked = true;
      x.start().then(() => {
        this.#retryLater(x);
        if (x.requeue && x.d.state === 'paused') x.d.state = 'queued'; else if (x.d.state !== 'queued') delete x.d.now;
        if (x.d.state === 'done') { delete x.d.tries; delete x.d.triedAt; this.#arrived(x); }
        x.requeue = false;
        this.save();
        if (['done', 'error'].includes(x.d.state)) this.#maybeShutdown();
        this.tick();
      });
    }
    for (const q of queues) if (q.syncHours && openNow.get(q.id) && !over) this.#sync(q, all, +now);
    this.#unpackNext();
  }

  /** Vuelve a bajar los archivos de la cola que hayan cambiado en el servidor. */
  #sync(q, all, now) {
    for (const x of all) {
      const { d } = x;
      if (d.queue !== q.id || d.state !== 'done' || d.kind !== 'http' || x.checking || x.unpacking || now - (d.checkedAt ?? d.finishedAt) < q.syncHours * 3600e3) continue;
      x.checking = true;
      d.checkedAt = now;
      x.locate().then(t => probe(t.url, { headers: t.headers, ...via(this.settings) })).then(r => {
        r.res.destroy();
        if (this.closed || !this.items.has(d.id) || d.state !== 'done') return;
        // Una página web en lugar del archivo suele ser un aviso o un inicio de sesión, no una versión nueva.
        if (d.type != null && r.type === 'text/html' && d.type !== r.type) return;
        const changed = (r.total != null && r.total !== d.total) || (r.validator && r.validator !== d.validator) || !fs.existsSync(d.path);
        if (changed && !x.unpacking) Object.assign(d, { unpack: undefined, resync: true, segments: null, state: 'queued', total: null, verified: false, replace: true });
      }).catch(() => {}).finally(() => { x.checking = false; if (!this.closed) { this.save(); this.tick(); } });
    }
  }

  #maybeShutdown() {
    const busy = [...this.items.values()].some(x => x.running || x.d.state === 'queued' || ['queued', 'running'].includes(x.d.unpack?.state));
    if (busy || !this.#worked) return;
    this.#worked = false;
    if (![...this.items.values()].some(x => x.d.state === 'done')) return;
    if (!this.settings.shutdownWhenDone || process.platform !== 'win32') return;
    this.setSettings({ shutdownWhenDone: false }); // solo una vez
    execFile('shutdown', ['/s', '/t', '120', '/c', 'Descargas terminadas. Para cancelar el apagado: shutdown /a']);
  }

  snapshot(list = [...this.items.values()]) {
    return list.map(x => {
      const o = {};
      for (const k of PUBLIC) o[k] = x.d[k];
      return Object.assign(o, {
        tool: x.d.state === 'joining' ? this.ffmpeg.percent : null,
        archive: x.d.state === 'done' && canExtract(path.basename(x.d.path ?? '')),
        done: x.done, speed: x.speed, active: x.conns.size, awaiting: this.awaiting === x.d.id,
        segments: x.d.total && x.d.state !== 'done' ? (x.d.segments ?? []).map(s => [s.start / x.d.total, s.pos / x.d.total, s.end / x.d.total, s.busy ? 1 : 0]) : [],
      });
    });
  }

  /** Lo que cambió desde la llamada anterior con el mismo `seen` (un Map vacío la primera vez). */
  changes(seen) {
    const list = [], gone = [];
    for (const x of this.items.values()) {
      const { d } = x, old = seen.get(d.id), now = [x.done, x.speed, x.conns.size, this.awaiting === d.id, x.running || LIVE.includes(d.state) ? NaN : 0];
      for (const k of PUBLIC) now.push(d[k]);
      if (old && now.every((v, i) => v === old[i])) continue; // NaN nunca es igual: lo que está en marcha se envía siempre
      seen.set(d.id, now);
      list.push(x);
    }
    if (seen.size > this.items.size) for (const id of seen.keys()) if (!this.items.has(id)) { seen.delete(id); gone.push(id); }
    return { list: this.snapshot(list), gone };
  }

  /** Vuelca a disco los datos ANTES de guardar las posiciones, para no anotar bytes que no llegaron. */
  async checkpoint() {
    const active = [...this.items.values()].filter(x => x.fh);
    if (this.saving || (!active.length && !this.saveFails)) return;
    // Una lista enorme tarda en escribirse: se guarda más espaciada para no ocupar el disco sin parar.
    // Lo que aún no tiene anotado su archivo no espera: tras un cierre brusco se empezaría otro.
    if (Date.now() < this.#next && active.every(x => x.noted === x.d.path)) return;
    this.saving = true;
    try {
      await Promise.all(active.map(x => x.sync()));
      this.#flush();
    } finally { this.saving = false; }
  }
  /** Varias llamadas seguidas (añadir cien enlaces) se guardan de una vez. */
  save() {
    if (this.#held) { this.#late = true; return; }
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => { this.pending = false; this.#flush(); });
  }
  /** Un disco lleno o un archivo bloqueado no puede tirar el servicio: se avisa y se vuelve a intentar. */
  #flush() {
    const start = performance.now();
    try {
      writeJson(path.join(this.dataDir, 'usage.json'), this.usage);
      writeJson(path.join(this.dataDir, 'downloads.json'), [...this.items.values()].map(x => ({
        ...x.d, segments: x.synced ?? (x.d.segments && x.marks()),
      })), this.vault);
      this.saveFails = 0;
      for (const x of this.items.values()) x.noted = x.d.path;
    } catch (e) {
      this.saveFails = (this.saveFails ?? 0) + 1;
      this.saveError = friendly(e);
    }
    const ms = performance.now() - start;
    this.#next = this.items.size > 500 && ms > 50 && !this.saveFails ? Date.now() + Math.min(30e3, ms * 200) : 0;
  }
  /** Aviso para la interfaz: la lista no se está pudiendo guardar. */
  get warning() { return this.saveFails > 1 ? this.saveError : null; }

  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer); clearInterval(this.saver);
    this.tick = () => {};
    this.ffmpeg.close();
    const active = [...this.items.values()].filter(x => x.running);
    await Promise.all([...active.map(x => x.stop()), ...[...this.items.values()].map(x => { x.unpacking?.ctl.abort(); return x.unpacking?.end; })]);
    for (const x of active) if (x.d.state === 'paused') x.d.state = 'queued'; // continúan al reabrir
    this.#flush();
  }
}

const LIVE = ['active', 'joining', 'verifying', 'scanning'];

/** Borra los trozos de un vídeo a medias. */
async function dropWork(d) {
  if (d.work) await fs.promises.rm(d.work, { recursive: true, force: true });
  delete d.work; delete d.received; delete d.percent;
}

export function inWindow({ enabled, start, stop, days }, now) {
  if (!enabled) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  const [a, b] = [start, stop].map(s => { const [h, m] = s.split(':'); return +h * 60 + +m; });
  const today = days.includes(now.getDay()), yesterday = days.includes((now.getDay() + 6) % 7);
  if (a < b) return today && t >= a && t < b;
  return (today && t >= a) || (yesterday && t < b); // cruza la medianoche
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, Math.floor(Number(v) || 0)));
const line = v => String(v ?? '').replace(/[\r\n]/g, '');
