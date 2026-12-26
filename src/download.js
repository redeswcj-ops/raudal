import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { open, probe, describe, contentRange, via, HttpError } from './net.js';
import { isFtp } from './curl.js';
import { scan } from './antivirus.js';
import { nameFromHeaders, uniquePath, categoryOf } from './util.js';
import { Limiter } from './limiter.js';
import { runHls } from './hls.js';

const MIN_SPLIT = 64 * 1024;
const MIN_GAIN_MS = 1500; // no abrir otra conexión para ahorrar menos que esto
const CHANGED = 'El archivo cambió en el servidor; hay que reiniciar la descarga';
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
    this.finished = this.#run(this.#ac.signal).finally(() => {
      this.#ac = null; this.speed = 0; this.#window = []; this.conns.clear();
    });
    return this.finished;
  }

  async #run(signal) {
    const d = this.d;
    try {
      if (d.kind === 'hls') await runHls(this, signal);
      else {
        const first = await this.#prepare(signal);
        await this.#transfer(first, signal);
        await this.fh.sync();
        await this.fh.close(); this.fh = null;
      }
      await this.#finish(signal);
      d.state = 'done'; d.finishedAt = Date.now();
      delete d.cookies; // ya no hacen falta: no conservar credenciales de sesión
    } catch (e) {
      if (signal.aborted) d.state = 'paused';
      else { d.state = 'error'; d.error = friendly(e); d.errorCode = e.code ?? null; }
    } finally {
      try { await this.fh?.sync(); } catch {}
      try { await this.fh?.close(); } catch {}
      this.fh = null;
    }
  }

  headers() {
    const { d } = this;
    const h = { 'User-Agent': d.userAgent || 'Raudal/0.3' };
    if (d.referrer) h.Referer = d.referrer;
    if (d.cookies) h.Cookie = d.cookies;
    return h;
  }

  async #prepare(signal) {
    const d = this.d, net = via(this.ctx.settings), ftp = isFtp(d.url);
    this.target = { url: d.url, headers: this.headers() };

    if (d.segments?.length && d.resumable && fs.existsSync(this.part)) {
      this.fh = await fs.promises.open(this.part, 'r+');
      if (d.verify) await this.#verifyNewLink(signal);
      else if (ftp) { // FTP no tiene If-Range: se compara antes de seguir
        const now = await probe(d.url, { signal, ...net });
        if (now.total !== d.total || now.validator !== d.validator) throw new DownloadError('changed', CHANGED);
      }
      return null;
    }

    const r = await probe(d.url, { headers: this.headers(), signal, ...net });
    try {
      Object.assign(d, { total: r.total, resumable: r.resumable, validator: r.validator, type: r.type, verify: false });
      const { settings } = this.ctx;
      const name = d.name || nameFromHeaders(r.res.headers, r.url);
      const dir = d.dir || (settings.useCategories ? path.join(settings.dir, categoryOf(name)) : settings.dir);
      await fs.promises.mkdir(dir, { recursive: true });
      if (d.total) {
        const st = await fs.promises.statfs(dir).catch(() => null);
        if (st && st.bavail * st.bsize < d.total) throw new DownloadError('disk', 'No hay espacio suficiente en el disco');
      }
      if (!d.path) d.path = uniquePath(dir, name, this.ctx.taken);
      d.name = path.basename(d.path);
      d.category = categoryOf(d.name);
      this.fh = await fs.promises.open(this.part, 'w+');
      // Sin archivo disperso, NTFS rellena con ceros al escribir lejos del inicio y frena los segmentos.
      if (process.platform === 'win32' && r.resumable && d.total > 64 * 1024 * 1024) {
        await exec('fsutil', ['sparse', 'setflag', this.part], { windowsHide: true }).catch(() => {});
      }
      d.segments = [{ start: 0, pos: 0, end: d.total }];
      this.target = { url: r.url, headers: r.headers };
      return ftp ? null : r.res;
    } catch (e) { r.res.destroy(); throw e; }
  }

  /** Enlace renovado: mismo tamaño y mismos bytes ya descargados, o no se mezcla. */
  async #verifyNewLink(signal) {
    const d = this.d, net = via(this.ctx.settings);
    const seg = d.segments.find(s => s.pos > s.start);
    const to = seg ? seg.pos : 1, from = seg ? Math.max(seg.start, to - VERIFY_BYTES) : 0;
    const { res } = await open(d.url, { headers: { ...this.headers(), Range: `bytes=${from}-${to - 1}` }, signal, ...net });
    if (res.statusCode !== 206) {
      res.destroy();
      if (res.statusCode !== 200) throw new HttpError(res.statusCode);
      throw new DownloadError('changed', 'El enlace nuevo no permite reanudar');
    }
    const info = isFtp(d.url) ? await probe(d.url, { signal, ...net }) : describe(res);
    if (info.total !== d.total) { res.destroy(); throw new DownloadError('changed', 'El enlace nuevo corresponde a otro archivo (tamaño distinto)'); }
    const remote = Buffer.concat(await res.toArray());
    if (seg) {
      const local = Buffer.alloc(to - from);
      await this.fh.read(local, 0, local.length, from);
      if (!local.equals(remote)) throw new DownloadError('changed', 'El enlace nuevo corresponde a otro archivo (contenido distinto)');
    }
    d.validator = info.validator; d.verify = false;
  }

  async #transfer(first, signal) {
    const d = this.d;
    const inner = new AbortController();
    const sig = AbortSignal.any([signal, inner.signal]);
    const max = d.resumable && d.total ? Math.min(32, Math.max(1, d.connections || this.ctx.settings.connections)) : 1;
    if (this.ctx.staticSplit && max > 1 && d.segments.length === 1) this.#splitEvenly(max);
    this.fails = 0; this.alive = max;
    for (const s of d.segments) s.busy = false;

    const timer = setInterval(() => {
      this.#measure();
      const now = Date.now();
      for (const c of this.conns) if (c.waiting && now - c.waiting > 30000) c.ac.abort(new Error('Conexión detenida'));
    }, 500);
    try {
      const jobs = Array.from({ length: max }, (_, i) => this.#worker(i === 0 ? first : null, sig));
      await Promise.all(jobs.map(j => j.catch(e => { inner.abort(); throw e; })));
      if (d.total == null) d.total = this.done;
      if (this.done !== d.total) throw new DownloadError('incomplete', 'La descarga quedó incompleta');
    } finally {
      inner.abort();
      clearInterval(timer);
      // Esperar a que ninguna escritura siga en vuelo antes de cerrar el archivo.
      while (this.alive > 0) await sleep(5);
      for (const s of d.segments) { delete s.busy; delete s.inflight; delete s.rate; }
    }
  }

  async #worker(first, signal) {
    try {
      let seg;
      while ((seg = this.#next())) {
        try {
          await this.#fetch(seg, first, signal);
        } catch (e) {
          if (signal.aborted) throw e;
          const st = e.status;
          const refused = st === 429 || st === 503 || st === 403 || /ECONNRE(FUSED|SET)/.test(e.code ?? '');
          // El servidor no admite tantas conexiones: esta se retira y las demás absorben su parte.
          if (refused && this.alive > 1) return;
          if (e instanceof DownloadError || isDisk(e)) throw e;
          if (st && st < 500 && st !== 429 && st !== 408) throw e;
          if (++this.fails > this.ctx.settings.retries) throw e;
          this.target = { url: this.d.url, headers: this.headers() };
          await sleep(e.retryAfter ?? Math.min(30000, 500 * 2 ** (this.fails - 1)), undefined, { signal });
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
    let asked = d.total;
    try {
      if (!res) {
        const h = { ...this.target.headers };
        if (d.resumable) {
          asked = seg.end;
          h.Range = `bytes=${seg.pos}-${seg.end - 1}`;
          if (d.validator) h['If-Range'] = d.validator;
        } else seg.pos = 0; // sin rangos no hay reanudación: se empieza de nuevo
        const r = await open(this.target.url, { headers: h, signal: sig, ...via(this.ctx.settings) });
        res = r.res;
        const cr = contentRange(res.headers);
        if (res.statusCode >= 400) throw new HttpError(res.statusCode, res.headers);
        if (d.resumable && res.statusCode === 200) throw new DownloadError('changed', CHANGED);
        if (d.resumable && (!cr || cr.start !== seg.pos || (cr.total != null && cr.total !== d.total))) {
          throw new DownloadError('changed', 'El servidor devolvió un rango que no corresponde al archivo');
        }
        this.target = { url: r.url, headers: r.headers };
      }
      const abort = () => res.destroy(new Error('Conexión detenida'));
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
        this.fails = 0;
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
      else if (seg.pos < seg.end) throw new Error('La conexión se cortó');
    } catch (e) {
      throw conn.ac.signal.aborted ? conn.ac.signal.reason : e;
    } finally {
      res?.destroy();
      this.conns.delete(conn);
    }
  }

  #measure() {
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
      if (h.digest('hex') !== d.checksum.value) throw new DownloadError('checksum', `El archivo no coincide con la suma ${d.checksum.algo.toUpperCase()} indicada`);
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
    await fs.promises.rename(part, d.path);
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

const isDisk = e => ['ENOSPC', 'EFBIG', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EBADF', 'EINVAL'].includes(e.code);

function friendly(e) {
  if (e.status === 403 || e.status === 410) return `${e.message}: el enlace caducó o exige iniciar sesión. Usa «Renovar enlace».`;
  if (e.status === 404) return 'El archivo ya no existe en el servidor (HTTP 404)';
  if (e.status === 401) return 'El servidor exige usuario y contraseña. Añádelos en «Sitios con contraseña».';
  return ({
    ENOTFOUND: 'No se encontró el servidor; revisa la dirección o la conexión',
    ECONNREFUSED: 'El servidor rechazó la conexión',
    ENOSPC: 'El disco está lleno',
    EFBIG: 'El archivo supera el tamaño máximo de esta unidad (4 GB en FAT32)',
    EACCES: 'Sin permiso para escribir en la carpeta de destino',
    EPERM: 'Sin permiso para escribir en la carpeta de destino',
  })[e.code] ?? e.message;
}
