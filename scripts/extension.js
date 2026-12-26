// Prepara los paquetes de la extensión para las tiendas: node scripts/extension.js
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.join(import.meta.dirname, '..'), SRC = path.join(ROOT, 'extension');

/** Archivos de la extensión para «chromium» (Chrome, Edge y Brave) o «firefox». */
export function files(target) {
  const out = {};
  for (const f of fs.readdirSync(SRC, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !/\.(js|json|html|png)$/.test(f.name)) continue;
    const full = path.join(f.parentPath, f.name);
    out[path.relative(SRC, full).replaceAll('\\', '/')] = fs.readFileSync(full);
  }
  const m = JSON.parse(out['manifest.json']);
  delete m.key; // la clave solo fija el ID de la copia que se carga a mano; cada tienda pone el suyo
  if (target === 'firefox') { delete m.minimum_chrome_version; delete m.background.service_worker; }
  else { delete m.browser_specific_settings; delete m.background.scripts; }
  out['manifest.json'] = Buffer.from(JSON.stringify(m, null, 2));
  return out;
}

export function zip(entries) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, data] of Object.entries(entries)) {
    const n = Buffer.from(name), z = zlib.deflateRawSync(data, { level: 9 }), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(0x21, 8); // fecha fija: 1-1-1980
    h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(z.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, z);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail, n);
    at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const dir = path.join(ROOT, 'dist', 'extension'), { version } = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json')));
  fs.mkdirSync(dir, { recursive: true });
  for (const t of ['chromium', 'firefox']) {
    const f = path.join(dir, `raudal-${t}-${version}.zip`);
    fs.writeFileSync(f, zip(files(t)));
    console.log(f);
  }
}
