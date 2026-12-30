import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { isBusy, safeName } from './util.js';

const WIN = process.platform === 'win32';
const KIND = /\.(zip|rar|7z|tar|tgz|tbz2?|txz|tzst|tar\.(?:gz|bz2|xz|zst)|gz)$/i;
const PART = /^(.*)\.part(\d+)\.rar$/i;
const RESERVE = 200 * 1048576; // lo que siempre se deja libre en el disco
const TEMP = /^\.raudal-[0-9a-f]{12}$/;

export class ExtractError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
const damaged = () => new ExtractError('El archivo comprimido está dañado o incompleto', 'corrupt');
const locked = () => new ExtractError('El archivo pide una contraseña', 'password');
const full = () => new ExtractError('No hay espacio suficiente en el disco para descomprimirlo', 'full');

/** De un RAR en varias partes, su nombre común y el número: { base, n }. */
export function partOf(name) {
  const m = PART.exec(name);
  return m && { base: m[1].toLowerCase(), n: +m[2] };
}
/** ¿Se puede descomprimir? De un RAR en partes solo se ofrece la primera, que abre las demás. */
export const canExtract = name => KIND.test(name ?? '') && (partOf(name)?.n ?? 1) === 1;

/** Carpeta provisional junto al archivo: la definitiva solo aparece cuando todo ha salido bien. */
export const tempFor = file => path.join(path.dirname(file), '.raudal-' + crypto.randomBytes(6).toString('hex'));
export async function dropTemp(tmp) {
  if (!tmp || !TEMP.test(path.basename(tmp))) return;
  const rm = () => fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await rm().catch(async () => { await unlock(tmp).catch(() => {}); await rm().catch(() => {}); });
}
/** Fuera de Windows, tar y otros copian los permisos del original: el dueño podría quedarse sin acceso a una carpeta. */
async function allow(p, bits) {
  const { mode } = await fs.promises.lstat(p);
  if ((mode & bits) !== bits || mode & 0o7000) await fs.promises.chmod(p, (mode & 0o777) | bits);
}
async function unlock(dir) {
  if (WIN) return;
  await allow(dir, 0o700);
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) if (e.isDirectory()) await unlock(path.join(dir, e.name));
}

/**
 * Descomprime `file` junto a él y devuelve { path, files, skipped, password }.
 * Si pide contraseña prueba `password`, la que ha escrito el usuario, y después las de `saved`; devuelve la que sirvió.
 * `tools` permite sustituir los programas externos en las pruebas.
 */
export async function extract(file, { tmp = tempFor(file), signal, progress = () => {}, tools = findTools, password, saved = [] } = {}) {
  const name = path.basename(file), type = KIND.exec(name)?.[1].toLowerCase();
  if (!type) throw damaged();
  if (!fs.existsSync(file)) throw new ExtractError('El archivo ya no está en su carpeta', 'missing');
  // Un archivo pequeño puede ocupar muchísimo al abrirse: se vigila el disco mientras tanto.
  const watch = new AbortController();
  const timer = setInterval(() => free(path.dirname(file)).then(n => { if (n < RESERVE) watch.abort(full()); }), 1000);
  const job = { file, tmp, progress, tools, skipped: 0, signal: signal ? AbortSignal.any([signal, watch.signal]) : watch.signal };
  try {
    await fs.promises.mkdir(tmp);
    const base = name.replace(KIND, '').replace(/\.part\d+$/i, '') || 'descarga';
    const open = async () => {
      if (type === 'zip') await unzip(job);
      else if (type === 'gz') await gunzip(job, safeName(base));
      else if (type === 'rar') await byTool(job, 'rar', !!partOf(name) || await isVolume(file));
      else if (type === '7z') await byTool(job, '7z');
      else if (WIN && /^(tar|tgz|tar\.gz|tzst|tar\.zst)$/.test(type)) await untar(job, type);
      else await byTool(job, 'tar');
    };
    for (const left = [...new Set([password, password?.trim(), ...saved].filter(Boolean))]; ;) {
      try { await open(); break; } catch (e) {
        if (e.code !== 'password' || job.signal.aborted) throw e;
        if (!left.length) throw password ? new ExtractError('La contraseña no es correcta', 'password') : e;
        job.password = left.shift();
        job.skipped = 0;
        await dropTemp(tmp);
        await fs.promises.mkdir(tmp);
      }
    }
    job.signal.throwIfAborted();
    const files = await check(job);
    if (!files) throw damaged();
    return { path: await publish(tmp, path.dirname(file), safeName(base)), files, skipped: job.skipped, password: job.password };
  } catch (e) {
    if (watch.signal.aborted && !signal?.aborted) throw full();
    if (signal?.aborted) throw signal.reason;
    if (e.code === 'ENOSPC') throw full();
    if (typeof e.code === 'string' && /^(Z_|ERR_|ZSTD_)/.test(e.code)) throw damaged();
    throw e;
  } finally {
    clearInterval(timer);
    await dropTemp(tmp);
  }
}

const free = dir => fs.promises.statfs(dir).then(s => s.bavail * s.bsize, () => Infinity);

/** Lo que salió se mueve a su sitio de una vez; si es una sola carpeta o un solo archivo, sin envolverlo en otra. */
async function publish(tmp, dir, base) {
  const list = await fs.promises.readdir(tmp);
  const [from, name] = list.length === 1 ? [path.join(tmp, list[0]), list[0]] : [tmp, base];
  const ext = (await fs.promises.stat(from)).isDirectory() ? '' : path.extname(name);
  for (let i = 0, tries = 0; ;) {
    const to = path.join(dir, i ? `${name.slice(0, name.length - ext.length)} (${i})${ext}` : name);
    if (fs.existsSync(to)) { i++; continue; }
    try { await fs.promises.rename(from, to); return to; } catch (e) { // el antivirus puede estar mirando lo recién creado
      if (['EEXIST', 'ENOTEMPTY'].includes(e.code)) { i++; continue; }
      if (!isBusy(e) || ++tries > 20) throw e;
      await new Promise(r => setTimeout(r, 300));
    }
  }
}

/** Cuenta los archivos, quita los enlaces que salen de la carpeta y les pone la marca de «viene de Internet». */
async function check(job) {
  const root = await fs.promises.realpath(job.tmp), inside = p => p === root || p.startsWith(root + path.sep);
  let files = 0;
  await unlock(job.tmp);
  const walk = async dir => {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        if (inside(await fs.promises.realpath(p).catch(() => ''))) files++;
        else { await fs.promises.rm(p, { force: true }); job.skipped++; }
      } else if (e.isDirectory()) await walk(p);
      else {
        files++;
        if (!WIN && e.isFile()) await allow(p, 0o600);
        if (WIN) await fs.promises.writeFile(p + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
      }
      job.signal.throwIfAborted();
    }
  };
  await walk(job.tmp);
  return files;
}

/** Ruta dentro de la carpeta provisional para un nombre que no es de fiar. */
function inner(job, name) {
  const parts = name.split(/[\\/]+/).filter(p => p && p !== '.');
  if (parts.includes('..')) throw new ExtractError('El archivo comprimido contiene rutas peligrosas y no se ha abierto', 'unsafe');
  return parts.length ? path.join(job.tmp, ...parts.map(safeName)) : null;
}
/** Crea un archivo nuevo; dos nombres que Windows no distingue (A.txt y a.txt) no se pisan. */
async function create(to) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  const { dir, name, ext } = path.parse(to);
  for (let i = 0; ; i++) {
    const p = i ? path.join(dir, `${name} (${i})${ext}`) : to;
    try { return [await fs.promises.open(p, 'wx'), p]; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}
async function writeAll(fh, b) { for (let o = 0; o < b.length;) o += (await fh.write(b, o)).bytesWritten; }

// ───────────────────────── ZIP ─────────────────────────

const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0';
const UTF8 = new TextDecoder('utf-8', { fatal: true });
/** Sin la marca de UTF-8, muchos programas lo escriben igual; si no lo es, son letras de MS-DOS. */
function zipName(b) {
  try { return UTF8.decode(b); } catch { return Array.from(b, c => c < 128 ? String.fromCharCode(c) : CP850[c - 128]).join(''); }
}

async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  for (let o = 0; o < len;) {
    const { bytesRead } = await fh.read(b, o, len - o, pos + o);
    if (!bytesRead) throw damaged();
    o += bytesRead;
  }
  return b;
}
async function* span(fh, pos, len, onRead) {
  while (len > 0) {
    const b = await readAt(fh, pos, Math.min(len, 262144));
    pos += b.length; len -= b.length;
    onRead?.(b.length);
    yield b;
  }
}

/** El índice de un ZIP está al final: { entries } o { tool } si hace falta un programa externo. */
async function zipIndex(fh) {
  const { size } = await fh.stat(), tail = Math.min(size, 65557 + 20);
  if (size < 22) throw damaged();
  const b = await readAt(fh, size - tail, tail);
  let i = b.length - 22;
  while (i >= 0 && !(b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i + 20) <= b.length)) i--;
  if (i < 0) throw damaged();
  let disk = b.readUInt16LE(i + 4), count = b.readUInt16LE(i + 10), len = b.readUInt32LE(i + 12), at = b.readUInt32LE(i + 16);
  let end = size - tail + i;
  if ((count === 0xffff || len === 0xffffffff || at === 0xffffffff) && i >= 20 && b.readUInt32LE(i - 20) === 0x07064b50) {
    end = Number(b.readBigUInt64LE(i - 12));
    const z = await readAt(fh, end, 56).catch(() => { throw damaged(); });
    if (z.readUInt32LE(0) !== 0x06064b50) throw damaged();
    disk = z.readUInt32LE(16); count = Number(z.readBigUInt64LE(32)); len = Number(z.readBigUInt64LE(40)); at = Number(z.readBigUInt64LE(48));
  }
  if (disk && disk !== 0xffff) return { tool: true, volume: true };
  const shift = end - len - at; // un programa delante del ZIP desplaza todas las posiciones
  if (shift < 0 || len > size) throw damaged();
  const c = await readAt(fh, at + shift, len), entries = [];
  let tool = false;
  for (let p = 0; entries.length < count;) {
    if (p + 46 > c.length || c.readUInt32LE(p) !== 0x02014b50) throw damaged();
    const [n, m, k] = [28, 30, 32].map(o => c.readUInt16LE(p + o));
    if (p + 46 + n + m + k > c.length) throw damaged();
    const e = {
      host: c[p + 5], flags: c.readUInt16LE(p + 8), method: c.readUInt16LE(p + 10), time: c[p + 13], date: dosDate(c.readUInt16LE(p + 14), c.readUInt16LE(p + 12)),
      crc: c.readUInt32LE(p + 16), packed: c.readUInt32LE(p + 20), size: c.readUInt32LE(p + 24), mode: c.readUInt32LE(p + 38) >>> 16, at: c.readUInt32LE(p + 42),
      name: zipName(c.subarray(p + 46, p + 46 + n)),
    };
    for (let x = c.subarray(p + 46 + n, p + 46 + n + m); x.length >= 4;) {
      const id = x.readUInt16LE(0), v = x.subarray(4, 4 + x.readUInt16LE(2));
      if (id === 1) {
        let o = 0;
        for (const f of ['size', 'packed', 'at']) if (e[f] === 0xffffffff) { if (o + 8 > v.length) throw damaged(); e[f] = Number(v.readBigUInt64LE(o)); o += 8; }
      } else if (id === 0x7075 && v[0] === 1 && !(e.flags & 0x800) && v.length > 5 && v.readUInt32LE(1) === zlib.crc32(c.subarray(p + 46, p + 46 + n))) e.name = zipName(v.subarray(5));
      else if (id === 0x9901 && e.method === 99 && v.length >= 7 && v[4] >= 1 && v[4] <= 3) {
        e.aes = 8 + 8 * v[4]; // bytes de la clave: 16, 24 o 32
        e.method = v.readUInt16LE(5);
        e.noCrc = v.readUInt16LE(0) === 2;
      }
      x = x.subarray(4 + x.readUInt16LE(2));
    }
    e.at += shift;
    if (e.flags & 1) e.locked = true;
    if (e.flags & 0x2040) tool = true; // cifrado de PKWARE
    if (![0, 8, 93].includes(e.method)) tool = true;
    entries.push(e);
    p += 46 + n + m + k;
  }
  return { entries, tool };
}
const dosDate = (d, t) => new Date(1980 + (d >> 9), ((d >> 5) & 15) - 1, d & 31, t >> 11, (t >> 5) & 63, (t & 31) * 2);

/** Una contraseña con acentos puede haberse guardado en varias codificaciones. */
function spellings(password) {
  const dos = Array.from(password, c => c.charCodeAt(0) < 128 ? c.charCodeAt(0) : CP850.indexOf(c) + 128);
  const list = [Buffer.from(password), Buffer.from(password, 'latin1')];
  if (!dos.includes(127)) list.push(Buffer.from(dos));
  return list.filter((b, i) => list.findIndex(o => o.equals(b)) === i);
}

const CRC = Int32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
/** Cifrado clásico de ZIP: descifra cada bloque sobre sí mismo. */
function zipCrypto(password) {
  let a = 0x12345678, b = 0x23456789, c = 0x34567890;
  const feed = n => {
    a = CRC[(a ^ n) & 255] ^ (a >>> 8);
    b = (Math.imul(b + (a & 255), 134775813) + 1) | 0;
    c = CRC[(c ^ (b >>> 24)) & 255] ^ (c >>> 8);
  };
  for (const n of password) feed(n);
  return data => {
    for (let i = 0; i < data.length; i++) { const k = c | 2; feed(data[i] ^= (Math.imul(k & 0xffff, (k ^ 1) & 0xffff) >>> 8) & 255); }
    return data;
  };
}
/** Cifrado AES de WinZip, con el contador al revés de lo habitual. */
function zipAes(key) {
  const ecb = crypto.createCipheriv(`aes-${key.length * 8}-ecb`, key, null).setAutoPadding(false);
  let n = 1;
  return data => {
    const mask = Buffer.alloc(Math.ceil(data.length / 16) * 16);
    for (let i = 0; i < mask.length; i += 16, n++) { mask.writeUInt32LE(n % 2 ** 32, i); mask.writeUInt32LE(Math.floor(n / 2 ** 32), i + 4); }
    const k = ecb.update(mask);
    for (let i = 0; i < data.length; i++) data[i] ^= k[i];
    return data;
  };
}
const pbkdf2 = promisify(crypto.pbkdf2);

/** Prepara la lectura de un archivo cifrado: { at, len, open, mac }, o null si la contraseña no es esa. */
async function unseal(fh, e, at, password) {
  if (!e.aes) {
    if (e.packed < 12) throw damaged();
    const open = zipCrypto(password), head = open(await readAt(fh, at, 12));
    return head[11] === (e.flags & 8 ? e.time : e.crc >>> 24) ? { at: at + 12, len: e.packed - 12, open } : null;
  }
  const salt = e.aes / 2, len = e.packed - salt - 12;
  if (len < 0) throw damaged();
  const head = await readAt(fh, at, salt + 2), k = await pbkdf2(password, head.subarray(0, salt), 1000, e.aes * 2 + 2, 'sha1');
  if (!k.subarray(-2).equals(head.subarray(salt))) return null;
  return { at: at + salt + 2, len, open: zipAes(k.subarray(0, e.aes)), mac: crypto.createHmac('sha1', k.subarray(e.aes, e.aes * 2)) };
}
async function dataAt(fh, e) {
  const h = await readAt(fh, e.at, 30);
  if (h.readUInt32LE(0) !== 0x04034b50) throw damaged();
  return e.at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
}
/** La contraseña con la codificación que abre los primeros archivos cifrados. */
async function rightKey(fh, sealed, password) {
  if (password) for (const key of spellings(password)) {
    let ok = true;
    for (const e of sealed.slice(0, 8)) if (!(ok = !!await unseal(fh, e, await dataAt(fh, e), key))) break;
    if (ok) return key;
  }
  throw locked();
}

async function unzip(job) {
  const fh = await fs.promises.open(job.file, 'r');
  let index;
  try {
    index = await zipIndex(fh);
    if (!index.tool) {
      const total = index.entries.reduce((n, e) => n + e.size, 0);
      if (total + RESERVE > await free(job.tmp)) throw full();
      const sealed = index.entries.filter(e => e.locked && !/[\\/]$/.test(e.name));
      const key = sealed.length ? await rightKey(fh, sealed, job.password) : null;
      let done = 0;
      for (const e of index.entries) {
        job.signal.throwIfAborted();
        if (/^__MACOSX\//.test(e.name)) continue; // datos internos de macOS
        const to = inner(job, e.name);
        if (!to) continue;
        if (/[\\/]$/.test(e.name)) { await fs.promises.mkdir(to, { recursive: true }); continue; }
        if (e.host === 3 && (e.mode & 0o170000) === 0o120000) { job.skipped++; continue; }
        const at = await dataAt(fh, e), s = e.locked ? await unseal(fh, e, at, key) : null;
        if (e.locked && !s) throw locked();
        const [out] = await create(to);
        try {
          let size = 0, crc = 0;
          const from = async function* () {
            if (!s) return yield* span(fh, at, e.packed);
            for await (const b of span(fh, s.at, s.len)) { s.mac?.update(b); yield s.open(b); }
            if (s.mac && !s.mac.digest().subarray(0, 10).equals(await readAt(fh, s.at + s.len, 10))) throw damaged();
          };
          const step = e.method === 8 ? [zlib.createInflateRaw({ chunkSize: 262144 })] : e.method === 93 ? [zlib.createZstdDecompress({ chunkSize: 262144 })] : [];
          await pipeline(from, ...step, async src => {
            for await (const b of src) {
              if ((size += b.length) > e.size) throw damaged();
              crc = zlib.crc32(b, crc);
              await writeAll(out, b);
              job.progress((done += b.length) / total);
            }
          }, { signal: job.signal });
          if (size !== e.size || (crc !== e.crc && !e.noCrc)) throw damaged();
          if (!WIN && e.host === 3 && e.mode & 0o111) await out.chmod(0o755);
          if (!isNaN(e.date)) await out.utimes(e.date, e.date).catch(() => {});
        } catch (x) {
          // El cifrado clásico acepta por azar una contraseña de cada 256: con pocos archivos no se puede asegurar que fuera la buena.
          if (s && !e.aes && sealed.length < 3 && (x.code === 'corrupt' || /^(Z_|ZSTD_)/.test(x.code))) throw locked();
          throw x;
        } finally { await out.close(); }
      }
    }
  } finally { await fh.close(); }
  if (index.tool) await byTool(job, 'zip', index.volume);
}

// ───────────────────────── GZ y TAR ─────────────────────────

/** Contenido del archivo, ya sin la capa de compresión. */
async function* unpacked(job, kind) {
  const { size } = await fs.promises.stat(job.file);
  let read = 0;
  const src = fs.createReadStream(job.file, { highWaterMark: 262144, signal: job.signal });
  src.on('data', b => { read += b.length; job.progress(read / size); });
  if (!kind) return yield* src;
  const z = kind === 'gz' ? zlib.createGunzip({ chunkSize: 262144 }) : zlib.createZstdDecompress({ chunkSize: 262144 });
  src.on('error', e => z.destroy(e));
  yield* src.pipe(z);
}

async function gunzip(job, name) {
  const [out] = await create(path.join(job.tmp, name));
  try { for await (const b of unpacked(job, 'gz')) await writeAll(out, b); } finally { await out.close(); }
}

/** Lector propio para Windows: el tar del sistema pierde los nombres en otros alfabetos. */
async function untar(job, type) {
  const it = unpacked(job, /gz$/.test(type) ? 'gz' : /zst$/.test(type) ? 'zst' : null);
  let left = Buffer.alloc(0);
  const some = async max => { // hasta `max` bytes, o null al final
    if (!left.length) { const r = await it.next(); if (r.done) return null; left = r.value; }
    const b = left.subarray(0, max);
    left = left.subarray(b.length);
    return b;
  };
  const take = async n => {
    const list = [];
    for (let got = 0; got < n;) { const b = await some(n - got); if (!b) { if (!got) return null; throw damaged(); } list.push(b); got += b.length; }
    return Buffer.concat(list);
  };
  const skip = async n => { while (n > 0) { const b = await some(n); if (!b) throw damaged(); n -= b.length; } };
  const made = new Map();
  let next = {}, any = false;
  try {
    for (;;) {
      const h = await take(512);
      if (!h) { if (any) break; throw damaged(); }
      if (h.every(c => !c)) { if (any) break; throw damaged(); }
      const sum = h.reduce((n, c, i) => n + (i >= 148 && i < 156 ? 32 : c), 0);
      if (number(h, 148, 8) !== sum) throw damaged();
      any = true;
      const kind = String.fromCharCode(h[156] || 48), size = next.size ?? number(h, 124, 12), pad = (512 - size % 512) % 512;
      if (!(size >= 0)) throw damaged();
      if ('xLKg'.includes(kind)) {
        if (size > 1048576) throw damaged();
        const b = size ? await take(size) : Buffer.alloc(0);
        if (!b) throw damaged();
        await skip(pad);
        if (kind === 'x') Object.assign(next, pax(b));
        else if (kind === 'L') next.path = text(b);
        else if (kind === 'K') next.linkpath = text(b);
        continue;
      }
      const prefix = h.toString('latin1', 257, 262) === 'ustar' && h[263] === 48 ? text(h.subarray(345, 500)) : '';
      const name = next.path ?? (prefix ? prefix + '/' : '') + text(h.subarray(0, 100)), link = next.linkpath ?? text(h.subarray(157, 257));
      next = {};
      job.signal.throwIfAborted();
      const to = inner(job, name);
      if (kind === '5') { if (to) await fs.promises.mkdir(to, { recursive: true }); await skip(size + pad); continue; }
      if (kind === '1' && to && made.has(link)) { const [out, p] = await create(to); await out.close(); await fs.promises.copyFile(made.get(link), p); continue; }
      if (!'07'.includes(kind) || !to) { if (to) job.skipped++; await skip(size + pad); continue; }
      const [out, p] = await create(to);
      made.set(name, p);
      try {
        for (let n = size; n > 0;) { const b = await some(n); if (!b) throw damaged(); await writeAll(out, b); n -= b.length; }
        const date = new Date(number(h, 136, 12) * 1000);
        if (!isNaN(date)) await out.utimes(date, date).catch(() => {});
      } finally { await out.close(); }
      await skip(pad);
    }
  } finally { await it.return(); }
}
const text = b => { const i = b.indexOf(0); return zipName(i < 0 ? b : b.subarray(0, i)); };
const number = (b, at, len) => b[at] & 0x80
  ? b.subarray(at + 1, at + len).reduce((n, c) => n * 256 + c, 0)
  : parseInt(b.toString('latin1', at, at + len).replace(/\0.*$/s, '').trim() || '0', 8);
function pax(b) {
  const o = {};
  while (b.length) {
    const sp = b.indexOf(32), n = +b.toString('latin1', 0, sp);
    if (sp < 1 || !(n > sp)) throw damaged();
    const [, k, v] = /^([^=]*)=(.*)$/s.exec(b.toString('utf8', sp + 1, n - 1)) ?? [];
    if (k === 'size') o.size = +v; else if (k === 'path' || k === 'linkpath') o[k] = v;
    b = b.subarray(n);
  }
  return o;
}

// ───────────────────────── Programas externos ─────────────────────────

/** ¿Es una parte de un RAR partido? Lo dice su cabecera, aunque el nombre no lo diga. */
async function isVolume(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const b = Buffer.alloc(4096), { bytesRead } = await fh.read(b, 0, 4096, 0);
    let i = b.indexOf('Rar!\x1a\x07', 0, 'latin1');
    if (i < 0 || i + 32 > bytesRead) return false;
    if (b[i + 6] === 0) return !!(b.readUInt16LE(i + 10) & 1); // RAR 4
    i += 12; // RAR 5: firma (8) y CRC (4)
    const vint = () => { let v = 0, s = 0, c; do { c = b[i++]; v += (c & 127) * 2 ** s; s += 7; } while (c & 128 && s < 63); return v; };
    vint();
    const type = vint(), flags = vint();
    if (type !== 1) return false; // 4 = cabeceras cifradas
    if (flags & 1) vint();
    if (flags & 2) vint();
    return !!(vint() & 1);
  } finally { await fh.close(); }
}

const files = (...p) => [process.env.ProgramFiles, process.env.ProgramW6432, process.env['ProgramFiles(x86)']].filter(Boolean).map(d => path.join(d, ...p));
const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const TOOLS = {
  // Las versiones anteriores dejaban que un archivo preparado escribiera fuera de su carpeta.
  unrar: { at: WIN ? files('WinRAR', 'UnRAR.exe') : ['unrar'], version: /UNRAR\s+(\d+\.\d+)/i, min: WIN ? 7.13 : 6.12 },
  '7z': { at: WIN ? files('7-Zip', '7z.exe') : ['7zz', '7z'], version: /7-Zip.*?\s(\d+\.\d+)/i, min: 25.01 },
  tar: { at: WIN ? [system] : ['bsdtar'] },
  gnu: { at: ['tar'] },
};
const ORDER = { rar: ['unrar', '7z', 'tar'], '7z': ['7z', 'tar'], zip: ['7z', 'tar'], tar: WIN ? ['tar'] : ['gnu'] };

/** Programas instalados que saben abrir ese formato, del mejor al peor: [{ id, exe }]. */
async function findTools(kind) {
  const found = [];
  for (const id of ORDER[kind]) for (const exe of TOOLS[id].at) {
    if (WIN && !fs.existsSync(exe)) continue;
    const { version, min } = TOOLS[id];
    const r = await run(exe, version ? [] : ['--version'], {}).catch(() => null);
    if (!r || (version && !(+version.exec(r.out)?.[1] >= min))) continue;
    found.push({ id, exe });
    break;
  }
  return found;
}

function run(exe, args, { cwd, signal, input = 'ignore', text, onText }) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd, windowsHide: true, stdio: [text == null ? input : 'pipe', 'pipe', 'pipe'], signal });
    if (text != null) { p.stdin.on('error', () => {}); p.stdin.end(text); }
    let out = '', err = '';
    p.stdout.on('data', b => { out = (out + b).slice(-4000); onText?.(out); });
    p.stderr.on('data', b => { err = (err + b).slice(-4000); });
    p.on('error', e => { if (!signal?.aborted) reject(e); });
    p.on('close', code => signal?.aborted ? reject(signal.reason) : resolve({ code, out, err }));
  });
}

async function byTool(job, kind, volume = false) {
  // El tar del sistema da por bueno un RAR partido aunque solo saque una parte.
  const list = (await job.tools(kind)).filter(t => !(volume && t.id === 'tar'));
  if (!list.length) throw new ExtractError('Para abrir este formato hace falta 7-Zip 25.01 o posterior: instálalo y vuelve a intentarlo', 'tool');
  let first;
  for (const [i, tool] of list.entries()) {
    if (i) { await dropTemp(job.tmp); await fs.promises.mkdir(job.tmp); }
    try { return await use(job, tool, volume); } catch (e) {
      if (job.signal.aborted || e.code === 'password' || e.code === 'parts' || e.code === 'full') throw e;
      first ??= e;
    }
  }
  throw first;
}

/** ¿Es un RAR de los antiguos? Esos no saben decir si la contraseña es la buena. */
async function oldRar(file) {
  const fh = await fs.promises.open(file, 'r');
  try { return (await readAt(fh, 0, 7)).equals(Buffer.from('Rar!\x1a\x07\0', 'latin1')); } catch { return false; } finally { await fh.close(); }
}

async function use(job, { id, exe }, volume) {
  const { file, tmp, signal, password } = job;
  const onText = s => { const n = /(\d{1,3})%[^%]*$/.exec(s)?.[1]; if (n) job.progress(Math.min(100, +n) / 100); };
  const missing = () => new ExtractError('Falta alguna parte de este archivo comprimido', 'parts');
  let code;
  if (id === 'unrar') {
    // Por la entrada estándar no la ven otros programas, pero ahí las letras con acentos dependen de la consola.
    const typed = password && /^[ -~]+$/.test(password);
    ({ code } = await run(exe, ['x', '-idcdn', typed ? '-p' : '-p' + (password ?? '-'), '-ol-', '-o-', '-y', '--', file, tmp + path.sep], { signal, onText, text: typed ? password + '\n' : undefined }));
    if (!code) return;
    if (code === 11 || (code === 3 && password && await oldRar(file))) throw locked();
    if (code === 5) throw full();
    if (code === 6 && volume) throw missing();
    throw damaged();
  }
  if (id === '7z') {
    const r = await run(exe, ['x', '-y', '-p' + (password ?? ''), '-bsp1', '-bso0', '-bse2', '-o' + tmp, '--', file], { signal, onText });
    if (!r.code) return;
    if (/encrypted|wrong password/i.test(r.err)) throw locked();
    if (/missing volume|unexpected end/i.test(r.err) && volume) throw missing();
    throw damaged();
  }
  // Por la entrada estándar: el tar de Windows no abre rutas con letras de otros alfabetos.
  const fh = await fs.promises.open(file, 'r');
  try {
    const gnu = id === 'gnu', squeeze = /bz2?$/i.test(file) ? ['-j'] : /xz$/i.test(file) ? ['-J'] : /zst$/i.test(file) ? ['--zstd'] : /gz$/i.test(file) ? ['-z'] : [];
    const r = await run(exe, gnu ? ['-x', ...squeeze, '--no-same-owner', '-f', '-'] : ['-xf', '-'], { cwd: tmp, signal, input: fh.fd });
    if (/encrypt|passphrase/i.test(r.err)) throw new ExtractError('Este archivo tiene contraseña: para abrirlo hace falta WinRAR o 7-Zip 25.01 o posterior', 'tool');
    if (gnu && r.code) throw damaged();
    if (r.code || (!gnu && r.err.trim())) throw new ExtractError('El archivo está dañado o hace falta 7-Zip 25.01 o posterior para abrirlo', 'tool');
  } finally { await fh.close(); }
}
