import path from 'node:path';
import fs from 'node:fs';
import { redact } from './vault.js';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Convierte un nombre remoto (no confiable) en un nombre de archivo seguro, sin rutas. */
export function safeName(raw) {
  let n = String(raw ?? '').replace(/\\/g, '/').split('/').pop();
  n = n.replace(/[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '').trim();
  if (!n || /^\.+$/.test(n)) n = 'descarga';
  if (RESERVED.test(n)) n = '_' + n;
  if (n.length > 180) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 180 - ext.length) + ext;
  }
  return n;
}

const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };

export function nameFromHeaders(headers, url) {
  const cd = headers['content-disposition'];
  if (cd) {
    const star = /filename\*\s*=\s*([\w-]+)'[^']*'([^;]+)/i.exec(cd);
    if (star) return safeName(decode(star[2].trim().replace(/^"|"$/g, '')));
    const plain = /filename\s*=\s*(?:"((?:\\.|[^"])*)"|([^;]+))/i.exec(cd);
    if (plain) {
      // Node entrega las cabeceras en latin1; muchos servidores envían UTF-8 crudo.
      const v = (plain[1] ?? plain[2]).trim().replace(/\\"/g, '"');
      const utf = Buffer.from(v, 'latin1').toString('utf8');
      return safeName(decode(utf.includes('\ufffd') ? v : utf));
    }
  }
  return nameFromUrl(url);
}

export function nameFromUrl(url) {
  try { return safeName(decode(new URL(url).pathname.split('/').pop())); } catch { return 'descarga'; }
}

export function uniquePath(dir, name, taken = () => false) {
  const { name: base, ext } = path.parse(name);
  for (let i = 0; ; i++) {
    const p = path.join(dir, i ? `${base} (${i})${ext}` : name);
    if (!fs.existsSync(p) && !fs.existsSync(p + '.part') && !taken(p)) return p;
  }
}

/** Extrae URLs de texto libre, listas .txt o exportaciones .ef2 de IDM; expande rangos [01-20]. */
export function parseUrls(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:(?:https?|ftp(?:s|es)?):\/\/|magnet:\?)[^\s<>"']+/gi)) {
    if (isMagnet(m[0])) out.add(m[0]);
    else for (const u of expandRange(m[0])) if (isLink(u)) out.add(u);
  }
  return [...out];
}

function expandRange(u) {
  const m = /\[(\d+)-(\d+)\]/.exec(u);
  if (!m) return [u];
  const a = +m[1], b = +m[2];
  if (b < a || b - a >= 1000) return [u];
  return Array.from({ length: b - a + 1 }, (_, i) =>
    u.replace(m[0], String(a + i).padStart(m[1].length, '0')));
}

export function isHttp(u) {
  try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; }
}

/** Todo lo que el motor sabe descargar. */
export function isLink(u) {
  try { return /^(https?|ftps?|ftpes):$/.test(new URL(u).protocol); } catch { return false; }
}

/** Enlace de torrent: no lo descarga el motor propio, solo qBittorrent, aria2 o Motrix. */
export const isMagnet = u => /^magnet:\?/i.test(u);

export const HASHES = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };
export function parseChecksum(s) {
  const v = String(s ?? '').trim().toLowerCase().replace(/^(md5|sha-?\d+)[:=]/, '');
  if (!v) return null;
  const algo = /^[0-9a-f]+$/.test(v) && HASHES[v.length];
  if (!algo) throw new Error('Suma de verificación no válida: usa MD5, SHA-1, SHA-256 o SHA-512');
  return { algo, value: v };
}

export const CATEGORIES = {
  Video: 'mp4 mkv avi mov webm wmv flv m4v ts mpg mpeg 3gp',
  Música: 'mp3 flac wav aac ogg m4a wma opus',
  Imágenes: 'jpg jpeg png gif webp svg bmp tif tiff heic avif psd',
  Documentos: 'pdf doc docx xls xlsx ppt pptx txt csv odt ods epub rtf',
  Comprimidos: 'zip rar 7z tar gz bz2 xz zst iso img',
  Programas: 'exe msi apk dmg pkg deb rpm appimage msix',
};
const EXT = new Map(Object.entries(CATEGORIES).flatMap(([c, l]) => l.split(' ').map(e => [e, c])));
export const categoryOf = name => EXT.get(path.extname(name).slice(1).toLowerCase()) ?? 'Otros';

export const isBusy = e => ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);
/** Escritura atómica: un corte de luz nunca deja el JSON a medias. */
export function writeJson(file, data, vault) {
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(data, vault?.replacer)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, file); } catch (e) { // un antivirus o una copia de seguridad puede tenerlo abierto un instante
      if (!isBusy(e) || i === 5) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}
export function readJson(file, fallback, vault) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8'), vault?.reviver); } catch (e) {
    if (e.code !== 'ENOENT') { try { fs.writeFileSync(file + '.corrupto', redact(fs.readFileSync(file, 'utf8')), { mode: 0o600 }); } catch {} }
    return fallback;
  }
}
