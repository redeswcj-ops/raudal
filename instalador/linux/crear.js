// Crea dist/Instalar-Raudal-<versión>.sh con el Node.js que ejecuta este archivo. Uso: node instalador/linux/crear.js [--salida carpeta] [--version x.y.z] [--rapido]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { execFileSync, spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({ options: { salida: { type: 'string' }, version: { type: 'string' }, rapido: { type: 'boolean' } } });
const aqui = import.meta.dirname, raiz = path.join(aqui, '..', '..');
if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Se crea en Linux x64, con el Node.js que llevará dentro');
const ficha = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
ficha.version = o.version ?? ficha.version;
const salida = path.resolve(o.salida ?? path.join(raiz, 'dist')), final = path.join(salida, `Instalar-Raudal-${ficha.version}.sh`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-crear-'));
try {
  const carga = path.join(tmp, 'carga');
  fs.mkdirSync(carga);
  for (const c of ['bin', 'src', 'public', 'extension']) fs.cpSync(path.join(raiz, c), path.join(carga, c), { recursive: true, filter: f => !/(^|[\\/])(desktop\.ini|Thumbs\.db)$/i.test(f) });
  fs.copyFileSync(path.join(raiz, 'LICENSE'), path.join(carga, 'LICENSE.txt'));
  fs.copyFileSync(path.join(raiz, 'instalador', 'NODE-LICENSE.txt'), path.join(carga, 'NODE-LICENSE.txt'));
  fs.writeFileSync(path.join(carga, 'package.json'), JSON.stringify(ficha, null, 2) + '\n');
  fs.copyFileSync(path.join(aqui, 'raudal'), path.join(carga, 'raudal'));
  fs.copyFileSync(process.execPath, path.join(carga, 'node'));
  const archivos = fs.readdirSync(carga, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(carga, path.join(e.parentPath, e.name))).sort();
  fs.writeFileSync(path.join(carga, 'archivos.txt'), archivos.join('\n') + '\n');
  execFileSync('chmod', ['-R', 'u=rwX,go=rX', carga]);
  execFileSync('chmod', ['755', path.join(carga, 'node'), path.join(carga, 'raudal')]);

  const guion = fs.readFileSync(path.join(aqui, 'instalar.sh'), 'utf8');
  const cabeza = guion + `CARGA=${guion.split('\n').length + 2}\ninstalar "$@"; exit\n`; // la carga empieza justo después de estas dos líneas
  fs.mkdirSync(salida, { recursive: true });
  fs.writeFileSync(final, cabeza, { mode: 0o755 });
  const tar = spawn('tar', ['-cf', '-', '--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-C', carga, '.'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const fin = new Promise((ok, no) => { tar.on('error', no); tar.on('close', c => c ? no(new Error('tar falló')) : ok()); });
  await Promise.all([pipeline(tar.stdout, zlib.createGzip({ level: o.rapido ? 1 : 9 }), fs.createWriteStream(final, { flags: 'a' })), fin]);
  fs.chmodSync(final, 0o755);
  const b = fs.readFileSync(final);
  console.log(`${final}  ${(b.length / 1048576).toFixed(1)} MB  SHA-256 ${crypto.createHash('sha256').update(b).digest('hex')}`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
