// Compara estrategias contra un servidor local que limita cada conexión, como hacen muchos sitios.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Manager } from '../src/manager.js';
import { fileServer, sha, tmp, until } from '../test/helpers.js';

const MB = 1024 * 1024, data = crypto.randomBytes(24 * MB);
const SCENES = {
  'Conexiones parejas (1 MB/s c/u)': () => MB,
  'Conexiones desiguales (1 de cada 4 a 0,15 MB/s)': id => (id % 4 === 1 ? 0.15 : 1) * MB,
  'Sin límite por conexión': null,
};
const MODES = { '1 conexión': [1, false], '16 conexiones, reparto fijo': [16, true], '16 conexiones, reparto dinámico': [16, false] };

async function measure(rate, [connections, fixed]) {
  const srv = await fileServer({ data, etag: '"b"', rate }), dir = tmp();
  const m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, connections });
  m.ctx.staticSplit = fixed;
  const t = performance.now(), d = m.add({ url: srv.url + '/bench.bin' });
  await until(() => ['done', 'error'].includes(d.state), 120000);
  const s = (performance.now() - t) / 1000;
  if (d.state !== 'done' || sha(fs.readFileSync(d.path)) !== sha(data)) throw new Error('descarga dañada: ' + d.error);
  await m.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true });
  return s;
}

const show = (scene, times) => {
  console.log('\n' + scene);
  Object.keys(MODES).forEach((k, i) => console.log(`  ${k.padEnd(34)} ${times[i].toFixed(1).padStart(6)} s  ${(24 / times[i]).toFixed(1).padStart(6)} MB/s`));
};
// Las escenas con límite apenas usan CPU y van a la vez; la que no tiene límite se mide a solas.
const limited = Object.entries(SCENES).filter(([, r]) => r);
const all = await Promise.all(limited.map(([, r]) => Promise.all(Object.values(MODES).map(m => measure(r, m)))));
limited.forEach(([k], i) => show(k, all[i]));
const free = [];
for (const m of Object.values(MODES)) free.push(await measure(null, m));
show('Sin límite por conexión', free);
