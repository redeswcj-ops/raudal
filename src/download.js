import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { open, probe, describe, contentRange, via, isNetwork, isTransient, HttpError, LostError } from './net.js';
import { isFtp } from './curl.js';
import { scan } from './antivirus.js';
import { nameFromHeaders, nameFromUrl, uniquePath, categoryOf, isBusy, safeName } from './util.js';
import { Limiter } from './limiter.js';
import { isVideo } from './manifest.js';
import { runVideo } from './video.js';
import { refusal } from './modules.js';

const MIN_SPLIT = 64 * 1024;
const MIN_GAIN_MS = 1500; // no abrir otra conexión para ahorrar menos que esto
const CHANGED = 'El archivo cambió en el servidor. Pulsa «Reiniciar» para bajarlo de nuevo.';
const RESPAWN_MS = 5000; // primera espera antes de recuperar las conexiones que tiró la red
const VERIFY_BYTES = 64 * 1024;
const exec = promisify(execFile);

export class DownloadError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Una descarga. `d` es el estado persistente; el resto vive solo mientras está activa. */
export class Download {
  speed = 0;
  conns = new Set();
  #ac = null;
  #window = [];
  constructor(d, ctx) {
    this.d = d;
    this.ctx = ctx; // { settings, limiter, taken(path) }
    this.limiter = new Limiter(d.limit);
  }

  /** Anota lo ocurrido para el informe de diagnóstico: solo códigos y avisos propios, nunca enlaces. */
  note(what) {
    const log = this.d.log ??= [], last = log.at(-1), e = typeof what === 'string' ? what : codeOf(what);
    if (last?.e === e) { last.n = (last.n ?? 1) + 1; last.t = Date.now(); return; }
    log.push({ t: Date.now(), e, at: this.done });
    if (log.length > 30) log.shift();
  }

  get running() { return !!this.#ac; }
  get part() { return this.d.path + '.part'; }
  get done() {
    if (this.d.state === 'done') return this.d.total ?? 0;
    return this.d.received ?? (this.d.segments ?? []).reduce((n, s) => n + s.pos - s.start, 0);
  }

  stop() { this.#ac?.abort(); return this.finished; }

  start() {
    if (this.running) return this.finished;
    this.#ac = new AbortController();
    Object.assign(this.d, { state: 'active', error: null, errorCode: null });
    delete this.d.retryAt;
    this.failure = null;
    this.note('inicio');
    this.finished = this.#run(this.#ac.signal).finally(() => {
      this.#ac = null; this.speed = 0; this.#window = []; this.conns.clear();
    });
    return this.finished;
  }

  async #run(signal) {
    const d = this.d;
    try {
      const first = d.kind === 'video' ? null : await this.#prepare(signal);
      if (d.kind === 'video') await runVideo(this, signal);
      else {
        await this.#transfer(first, signal);
        await this.fh.sync();
        await this.fh.close(); this.fh = null;
      }
      await this.#finish(signal);
      if (d.work) { await fs.promises.rm(d.work, { recursive: true, force: true }).catch(() => {}); delete d.work; }
      d.state = 'done'; d.finishedAt = Date.now();
      delete d.cookies; // ya no hacen falta: no conservar credenciales de sesión
    } catch (e) {
      if (signal.aborted) { d.state = 'paused'; this.note('pausa'); }
      else { d.state = 'error'; d.error = friendly(e); d.errorCode = e.code ?? null; d.status = e.status ?? null; this.failure = e; this.note(e); }
    } finally {
      if (this.fh) {
        // Si los últimos datos no llegaron al disco, solo vale lo que ya estaba confirmado.
        try { await this.fh.sync(); } catch { if (this.synced) d.segments = this.synced; }
        try { await this.fh.close(); } catch {}
        this.fh = null;
      }
      this.synced = null;
    }
  }

  async #page(res, name) {
    const e = pageError(res, this.d, name);
    if (!e || !this.module) return e;
    const why = await refusal(this.module, res);
    if (why.code === 'page') this.ctx.modules.failed(this.module); // con el límite superado, la regla funciona
    return why;
  }

  marks() { return (this.d.segments ?? []).map(s => ({ start: s.start, pos: s.pos, end: s.end })); }
  /** Vuelca los datos y solo entonces da por buenas las posiciones anteriores al volcado. */
  async sync() {
    const marks = this.marks(), { fh } = this;
    if (!fh || !this.synced) return;
    try { await fh.datasync(); } catch { return; }
    if (this.fh === fh && this.synced) this.synced = marks;
  }

  headers() {
    const { d } = this;
    const h = { 'User-Agent': d.userAgent || 'Raudal' };
    if (d.referrer) h.Referer = d.referrer;
    if (d.cookies) h.Cookie = d.cookies;
    return h;
  }

  /** De dónde se baja: el propio enlace o, en los sitios con módulo, la dirección que da su página en este momento. */
  async locate(signal) {
    const { d } = this, m = d.plain ? null : await this.ctx.modules?.resolve(d.url, this.headers(), signal);
    this.module = m?.module ?? null;
    return m ?? { url: d.url, headers: this.headers() };
  }
  #aim(signal) {
    return this.aiming ??= this.locate(signal).then(t => { this.target = t; this.aims = (this.aims ?? 0) + 1; this.stale = false; }).finally(() => { this.aiming = null; });
  }

  async #prepare(signal) {
    const d = this.d, net = via(this.ctx.settings), ftp = isFtp(d.url);
    if (d.path && !fs.existsSync(path.parse(d.path).root)) throw new DownloadError('folder', NO_FOLDER);
    await this.#aim(signal);
    if (d.segments?.length && d.resumable && fs.existsSync(this.part)) {
      this.fh = await fs.promises.open(this.part, 'r+');
      // Si algo recortó el archivo parcial, lo que falta se vuelve a pedir: nunca se dejan huecos.
      const { size } = await this.fh.stat();
      for (const s of d.segments) if (s.pos > Math.max(size, s.start)) { s.pos = Math.max(size, s.start); this.note('parcial recortado'); }
      await space(path.dirname(d.path), d.total - this.done);
      this.synced = this.marks();
      // Sin fecha ni ETag no hay forma de saber si es el mismo archivo: se comparan los bytes.
      if (d.verify || (!d.validator && !ftp)) await this.#verifyNewLink(signal);
      else if (ftp) { // FTP no tiene If-Range: se compara antes de seguir
        const now = await probe(d.url, { signal, ...net });
        if (now.total !== d.total || now.validator !== d.validator) throw new DownloadError('changed', CHANGED);
      }
      return null;
    }

    const r = await probe(this.target.url, { headers: this.target.headers, signal, ...net });
    // La dirección no lo decía, pero es una lista de vídeo.
    if (!d.path && isVideo(r.url, r.type)) { r.res.destroy(); d.kind = 'video'; return null; }
    try {
      Object.assign(d, { total: r.total, resumable: r.resumable, validator: r.validator, etag: r.etag, modified: r.modified, type: r.type, verify: false, noIfRange: false });
      const { settings } = this.ctx;
      const name = d.name || (this.target.name && safeName(this.target.name)) || nameFromHeaders(r.res.headers, r.url);
      const page = await this.#page(r.res, name);
      if (page) throw page;
      const dir = d.dir || (settings.useCategories ? path.join(settings.dir, categoryOf(name)) : settings.dir);
      await fs.promises.mkdir(dir, { recursive: true });
      if (d.total) await space(dir, d.total);
      if (!d.path) d.path = uniquePath(dir, name, this.ctx.taken);
      d.name = path.basename(d.path);
      d.category = categoryOf(d.name);
      this.fh = await fs.promises.open(this.part, 'w+');
      // Sin archivo disperso, NTFS rellena con ceros al escribir lejos del inicio y frena los segmentos.
      if (process.platform === 'win32' && r.resumable && d.total > 64 * 1024 * 1024) {
        await exec('fsutil', ['sparse', 'setflag', this.part], { windowsHide: true }).catch(() => {});
      }
      d.segments = [{ start: 0, pos: 0, end: d.total }];
      this.synced = this.marks();
      this.target = { url: r.url, headers: r.headers };
      return ftp ? null : r.res;
    } catch (e) { r.res.destroy(); throw e; }
  }

  /** Enlace renovado: mismo tamaño y mismos bytes ya descargados, o no se mezcla. */
  async #verifyNewLink(signal) {
    const d = this.d, net = via(this.ctx.settings);
    const seg = d.segments.find(s => s.pos > s.start);
    const to = seg ? seg.pos : 1, from = seg ? Math.max(seg.start, to - VERIFY_BYTES) : 0;
    const { res } = await open(this.target.url, { headers: { ...this.target.headers, Range: `bytes=${from}-${to - 1}` }, signal, ...net });
    if (res.statusCode !== 206) {
      const page = res.statusCode === 200 && await this.#page(res, d.name);
      res.destroy();
      if (res.statusCode !== 200) throw new HttpError(res.statusCode, res.headers);
      if (page) throw page;
      throw new DownloadError('changed', d.verify ? 'El enlace nuevo no permite reanudar. Prueba con otro o reinicia la descarga.' : CHANGED);
    }
    const info = isFtp(d.url) ? await probe(d.url, { signal, ...net }) : describe(res);
    if (info.total !== d.total) { res.destroy(); throw new DownloadError('changed', d.verify ? 'El enlace nuevo corresponde a otro archivo (tamaño distinto). Busca el enlace del archivo original o reinicia la descarga.' : CHANGED); }
    const remote = Buffer.concat(await res.toArray());
    if (remote.length !== to - from) throw new LostError('La conexión se cortó. Comprueba tu conexión a Internet.');
    if (seg) {
      const local = Buffer.alloc(to - from);
      await this.fh.read(local, 0, local.length, from);
      if (!local.equals(remote)) throw new DownloadError('changed', d.verify ? 'El enlace nuevo corresponde a otro archivo (contenido distinto). Busca el enlace del archivo original o reinicia la descarga.' : CHANGED);
    }
    Object.assign(d, { validator: info.validator, etag: info.etag, modified: info.modified, verify: false, noIfRange: false });
  }

  async #transfer(first, signal) {
    const d = this.d;
    const inner = new AbortController();
    const sig = AbortSignal.any([signal, inner.signal]);
    const max = d.resumable && d.total ? Math.min(32, Math.max(1, d.connections || this.ctx.settings.connections)) : 1;
    if (this.ctx.staticSplit && max > 1 && d.segments.length === 1) this.#splitEvenly(max);
    this.alive = 0; this.best = 0; this.gotAt = 0;
    this.lost = { n: 0, at: 0, wait: this.ctx.respawnMs ?? RESPAWN_MS };
    for (const s of d.segments) s.busy = false;
    const jobs = new Set(), idle = this.ctx.idleMs ?? 30000;
    let failure;
    const spawn = first => {
      this.alive++;
      const j = this.#worker(first, sig).catch(e => { failure ??= e; inner.abort(); }).finally(() => jobs.delete(j));
      jobs.add(j);
    };

    const timer = setInterval(() => {
      this.measure();
      const now = Date.now();
      for (const c of this.conns) if (c.waiting && now - c.waiting > idle) c.ac.abort(new LostError('La conexión se quedó sin datos. Comprueba tu conexión a Internet.'));
      // La red ha vuelto: se recuperan las conexiones que tiró, cada vez con más espera por si es el servidor quien las limita.
      const { lost } = this;
      if (lost.n && this.gotAt > lost.at && now - lost.at > lost.wait && !sig.aborted) {
        const n = lost.n;
        lost.n = 0; lost.wait = Math.min(60000, lost.wait * 2);
        for (let i = 0; i < n; i++) spawn(null);
      }
    }, 500);
    try {
      for (let i = 0; i < max; i++) spawn(i === 0 ? first : null);
      while (jobs.size) await Promise.race(jobs);
      if (failure) throw failure;
      if (d.total == null) d.total = this.done;
      if (this.done !== d.total) throw new DownloadError('incomplete', 'La descarga quedó incompleta. Reanúdala para bajar lo que falta.');
    } finally {
      inner.abort();
      clearInterval(timer);
      for (const s of d.segments) { delete s.busy; delete s.inflight; delete s.rate; }
    }
  }

  async #worker(first, signal) {
    let fails = 0, failedAt = 0, renewed = false;
    try {
      let seg;
      while ((seg = this.#next())) {
        let aims = this.aims;
        try {
          if (this.stale) await this.#aim(signal);
          aims = this.aims;
          await this.#fetch(seg, first, signal);
          renewed = false;
        } catch (e) {
          if (signal.aborted) throw e;
          const st = e.status;
          if (!(e instanceof DownloadError)) this.note(e);
          // Un enlace temporal al que llevó la dirección original puede caducar a media descarga: se pide otro.
          if (st >= 400 && st < 500 && st !== 429 && !renewed && (aims !== this.aims || this.target.url !== this.d.url)) {
            renewed = true;
            if (aims === this.aims) this.stale = true; // si no, otra conexión ya la ha pedido
            continue;
          }
          const dropped = /^ECONNRE(FUSED|SET)$/.test(e.code ?? '') && !e.received;
          const refused = st === 429 || st === 503 || st === 403 || dropped;
          // El servidor no admite tantas conexiones: esta se retira y las demás absorben su parte.
          if (refused && this.alive > 1) {
            if (dropped) { this.lost.n++; this.lost.at = Date.now(); }
            return;
          }
          if (e instanceof DownloadError || isDisk(e)) throw e;
          if (!isTransient(e)) throw e;
          if (this.gotAt > failedAt) fails = 0;
          failedAt = Date.now();
          if (++fails > this.ctx.settings.retries) throw e;
          if (aims === this.aims) this.stale = true;
          await sleep(e.retryAfter ?? Math.min(30000, 500 * 2 ** (fails - 1)), undefined, { signal });
        } finally { seg.busy = false; first = null; }
      }
    } finally { this.alive--; first?.destroy(); }
  }

  #splitEvenly(n) {
    const size = this.d.total, step = Math.ceil(size / n);
    this.d.segments = [];
    for (let s = 0; s < size; s += step) this.d.segments.push({ start: s, pos: s, end: Math.min(size, s + step) });
  }

  /**
   * Reparto de trabajo. Primero segmentos libres; si no quedan, se roba trabajo al que
   * terminaría MÁS TARDE (no al más grande) y se corta de modo que ambos acaben a la vez.
   */
  #next() {
    const { segments, total, resumable } = this.d;
    const free = segments.find(s => !s.busy && (s.end == null || s.pos < s.end));
    if (free) { free.busy = true; return free; }
    if (!resumable || !total || this.ctx.staticSplit) return null;

    const rates = segments.filter(s => s.busy && s.rate > 0).map(s => s.rate);
    const avg = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 1;
    let victim, worst = 0;
    for (const s of segments) {
      if (!s.busy) continue;
      const left = s.end - Math.max(s.pos, s.inflight ?? 0);
      if (left < 2 * MIN_SPLIT) continue;
      const eta = left / (s.rate || avg);
      if (s.rate && eta < MIN_GAIN_MS) continue;
      if (eta > worst) { worst = eta; victim = s; }
    }
    if (!victim) return null;
    const from = Math.max(victim.pos, victim.inflight ?? 0), left = victim.end - from;
    const r = victim.rate || avg;
    const keep = Math.max(MIN_SPLIT, Math.floor(left * Math.min(0.5, Math.max(0.05, r / (r + avg)))));
    const seg = { start: from + keep, pos: from + keep, end: victim.end, busy: true };
    victim.end = seg.start;
    segments.push(seg);
    return seg;
  }

  async #fetch(seg, res, signal) {
    const d = this.d;
    const conn = { ac: new AbortController(), waiting: 0, seg };
    const sig = AbortSignal.any([signal, conn.ac.signal]);
    this.conns.add(conn);
    let asked = d.total, received = false;
    try {
      if (!res) {
        const h = { ...this.target.headers };
        if (d.resumable) {
          asked = seg.end;
          h.Range = `bytes=${seg.pos}-${seg.end - 1}`;
          if (d.validator && !d.noIfRange) h['If-Range'] = d.validator;
        } else seg.pos = 0; // sin rangos no hay reanudación: se empieza de nuevo
        const ask = () => open(this.target.url, { headers: h, signal: sig, ...via(this.ctx.settings) });
        let r = await ask();
        if (h['If-Range'] && r.res.statusCode === 200 && describe(r.res).total === d.total && sameFile(d, r.res.headers) === true) {
          // Es el mismo archivo servido por otra máquina, o el servidor no entiende If-Range: se comprueba con las cabeceras.
          r.res.destroy();
          d.noIfRange = true;
          delete h['If-Range'];
          r = await ask();
        }
        res = r.res;
        const cr = contentRange(res.headers);
        if (res.statusCode >= 400) throw new HttpError(res.statusCode, res.headers);
        const page = await this.#page(res, d.name);
        if (page) throw page;
        if (d.resumable && res.statusCode === 200) {
          if (sameFile(d, res.headers) === true) throw new LostError('El servidor ha dejado de permitir la descarga por partes. Inténtalo más tarde o con menos conexiones.');
          throw new DownloadError('changed', CHANGED);
        }
        if (d.resumable && sameFile(d, res.headers) === false) throw new DownloadError('changed', CHANGED);
        if (!d.resumable) { // empieza de cero: el tamaño puede ser otro
          d.total = seg.end = asked = describe(res).total;
          await this.fh.truncate(0);
        }
        if (d.resumable && (!cr || cr.start !== seg.pos || (cr.total != null && cr.total !== d.total))) {
          throw new DownloadError('changed', 'El servidor devolvió una parte que no corresponde al archivo. Pulsa «Reiniciar» para bajarlo de nuevo.');
        }
        this.target = { url: r.url, headers: r.headers };
      }
      const upTo = d.resumable ? contentRange(res.headers)?.end : null;
      const abort = () => res.destroy(new LostError('La conexión se quedó sin datos. Comprueba tu conexión a Internet.'));
      sig.addEventListener('abort', abort, { once: true });
      if (sig.aborted) abort();

      const t0 = performance.now(), p0 = seg.pos;
      conn.waiting = Date.now();
      for await (let chunk of res) {
        conn.waiting = 0;
        const end = seg.end ?? Infinity;
        if (seg.pos + chunk.length > end) chunk = chunk.subarray(0, end - seg.pos);
        seg.inflight = seg.pos + chunk.length;
        await writeAll(this.fh, chunk, seg.pos);
        seg.pos += chunk.length;
        received = true;
        // Si hay que empezar de cero, solo cuenta como avance superar con holgura el intento anterior.
        if (d.resumable || seg.pos > this.best * 1.1 + MIN_SPLIT) { this.gotAt = Date.now(); this.best = seg.pos; }
        this.ctx.count(chunk.length);
        const dt = performance.now() - t0;
        if (dt > 200) seg.rate = (seg.pos - p0) / dt;
        await this.limiter.take(chunk.length, sig);
        await this.ctx.limiter.take(chunk.length, sig);
        // Si otro trabajador se quedó con la cola del segmento, cortar aquí.
        if (seg.pos >= (seg.end ?? Infinity) && seg.end !== asked) break;
        conn.waiting = Date.now();
      }
      if (seg.end == null) seg.end = seg.pos;
      else if (seg.pos < seg.end) {
        // Hay servidores que entregan menos de lo pedido en cada petición: se sigue desde ahí.
        if (upTo && seg.pos >= upTo && received) return;
        throw new LostError('La conexión se cortó. Comprueba tu conexión a Internet.');
      }
    } catch (e) {
      const err = conn.ac.signal.aborted ? conn.ac.signal.reason : e;
      if (err && typeof err === 'object') err.received = received;
      throw err;
    } finally {
      res?.destroy();
      this.conns.delete(conn);
    }
  }

  measure() {
    const now = performance.now();
    this.#window.push([now, this.done]);
    while (this.#window.length > 8) this.#window.shift();
    const [t, n] = this.#window[0];
    this.speed = now > t ? Math.max(0, ((this.done - n) / (now - t)) * 1000) : 0;
  }

  async #finish(signal) {
    const d = this.d;
    if (d.checksum) {
      d.state = 'verifying';
      const h = crypto.createHash(d.checksum.algo);
      for await (const c of fs.createReadStream(this.part, { signal, highWaterMark: 1 << 20 })) h.update(c);
      if (h.digest('hex') !== d.checksum.value) throw new DownloadError('checksum', `El archivo no coincide con la suma ${d.checksum.algo.toUpperCase()} indicada. Comprueba la suma y pulsa «Reiniciar»; si se repite, no lo uses.`);
      d.verified = true;
    }
    delete d.scan;
    if (this.ctx.settings.antivirus === 'defender') {
      d.state = 'scanning';
      d.scan = await scan(this.part, signal, this.ctx.scanner);
      if (d.scan === 'threat') throw new DownloadError('virus', 'El antivirus detectó una amenaza. El archivo no se ha guardado; quítalo de la lista para borrarlo.');
    }
    // Una sincronización sustituye al archivo anterior solo cuando el nuevo está completo.
    if (!d.replace && fs.existsSync(d.path)) d.path = uniquePath(path.dirname(d.path), d.name, p => p + '.part' === this.part);
    const part = path.join(path.dirname(d.path), d.name + '.part');
    await rename(part, d.path);
    d.name = path.basename(d.path);
    delete d.replace;
    // Marca de origen Internet, para que SmartScreen y Office apliquen sus avisos.
    if (process.platform === 'win32') await fs.promises.writeFile(d.path + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
  }
}

async function writeAll(fh, buf, pos) {
  let off = 0;
  while (off < buf.length) off += (await fh.write(buf, off, buf.length - off, pos + off)).bytesWritten;
}

const isDisk = e => ['ENOSPC', 'EFBIG', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EBADF', 'EINVAL', 'ENOENT', 'EBUSY', 'ENODEV', 'EDQUOT'].includes(e.code);

/** Un antivirus o la copia en la nube pueden tener el archivo abierto justo al terminar. */
async function rename(from, to) {
  for (let i = 0; ; i++) {
    try { return await fs.promises.rename(from, to); } catch (e) {
      if (!isBusy(e) || i === 10) throw e;
      await sleep(300);
    }
  }
}

async function space(dir, need) {
  const st = await fs.promises.statfs(dir).catch(() => null);
  if (st && st.bavail * st.bsize < need) throw Object.assign(new Error(), { code: 'ENOSPC' });
}

/** true: mismo archivo; false: otro; null: el servidor no da datos para saberlo. */
function sameFile(d, h) {
  const strong = v => v.replace(/^W\//, '');
  const pairs = [[d.etag && strong(d.etag), h.etag && strong(h.etag)], [d.modified, h['last-modified']]].filter(([a, b]) => a && b);
  return pairs.length ? pairs.some(([a, b]) => a === b) : null;
}

/** Mensaje si llega una página en lugar de un archivo: enlace caducado, inicio de sesión, portal de la wifi o enlace a una web. */
function pageError(res, d, name) {
  if (res.statusCode >= 300 || !/^(text\/html|application\/xhtml)/i.test(res.headers['content-type'] ?? '') || /filename/i.test(res.headers['content-disposition'] ?? '')) return null;
  const link = nameFromUrl(d.url);
  if ((d.segments?.length && d.type && !/html/.test(d.type)) || [name, d.name, link].some(n => n && categoryOf(n) !== 'Otros')) return new DownloadError('page', PAGE);
  // Solo se guarda una página si se pidió como tal, por el enlace o por el nombre elegido.
  return [d.name, link].some(n => /\.(x|s)?html?$/i.test(n ?? '')) ? null : new DownloadError('page', PAGE_LINK);
}

const codeOf = e => e.status ? 'HTTP ' + e.status : e instanceof DownloadError ? e.code : e instanceof LostError ? e.message : e.code ?? e.name;

const NO_FOLDER = 'La carpeta de destino no está disponible. Si está en un disco externo o de red, conéctalo y reanuda la descarga.';
const PAGE = 'El servidor envió una página web en lugar del archivo: el enlace caducó, pide iniciar sesión o la red exige identificarse. Ábrelo en el navegador y usa «Renovar enlace».';
const PAGE_LINK = 'El enlace lleva a una página web, no a un archivo. Pulsa «Buscar archivos» en Raudal o ábrela en el navegador y descarga el archivo desde allí.';
const NO_WRITE = 'No se puede escribir en la carpeta de destino. Comprueba tus permisos y que el antivirus no la proteja, o elige otra carpeta.';
const BAD_CERT = 'El certificado del servidor no es válido, así que no se descarga por seguridad. Comprueba la fecha y la hora del equipo; si están bien, el problema es del sitio.';
const MESSAGES = {
  ENOTFOUND: 'No se encontró el servidor. Revisa la dirección y la conexión a Internet.',
  EAI_AGAIN: 'No se encontró el servidor. Revisa la dirección y la conexión a Internet.',
  ECONNREFUSED: 'El servidor rechazó la conexión. Puede estar parado: inténtalo más tarde.',
  ENOSPC: 'No hay espacio suficiente en el disco. Libera espacio y reanuda la descarga: seguirá donde estaba.',
  EDQUOT: 'No hay espacio suficiente en el disco. Libera espacio y reanuda la descarga: seguirá donde estaba.',
  EFBIG: 'El archivo supera el tamaño máximo de esta unidad (4 GB en FAT32). Elige una carpeta de otra unidad.',
  EACCES: NO_WRITE, EPERM: NO_WRITE, EROFS: NO_WRITE, EBUSY: NO_WRITE,
  ENOENT: NO_FOLDER, ENODEV: NO_FOLDER,
  EIO: 'El disco dio un error al leer o escribir. Comprueba el disco o elige otra carpeta.',
};

export function friendly(e) {
  const s = e.status;
  if (e.code === 'check') return e.message;
  if (s === 401) return 'El servidor exige usuario y contraseña. Añádelos en «Sitios con contraseña».';
  if (s === 403 || s === 410) return `El servidor respondió HTTP ${s}: el enlace caducó o exige iniciar sesión. Usa «Renovar enlace».`;
  if (s === 404) return 'El archivo ya no existe en el servidor (HTTP 404). Busca un enlace nuevo en la página de origen.';
  if (s === 416) return 'El servidor no reconoce la parte pedida (HTTP 416): el archivo cambió. Reinicia la descarga.';
  if (s === 429) return 'El servidor pide ir más despacio (HTTP 429). Espera unos minutos o usa menos conexiones.';
  if (s >= 500) return `El servidor tiene un problema (HTTP ${s}). No depende de ti: inténtalo más tarde.`;
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(e.code ?? '')) return BAD_CERT;
  if (MESSAGES[e.code]) return MESSAGES[e.code];
  if (isNetwork(e) && !(e instanceof LostError)) return 'Se perdió la conexión con el servidor. Comprueba tu conexión a Internet.';
  return e.message;
}
