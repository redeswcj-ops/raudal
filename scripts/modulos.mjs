// Módulos de Raudal (src/modulos.json).
//   node scripts/modulos.mjs firmar     escribe web/public/modulos.json, que las aplicaciones comprueban y descargan
//   node scripts/modulos.mjs comprobar  prueba cada módulo con su archivo público, sin bajarlo entero, o con los enlaces que se le den
// La clave privada no está en el repositorio: RAUDAL_MODULOS_CLAVE, o D:/Raudal-firma/modulos.pem.
// «comprobar» se usa a mano: las condiciones de estos sitios no admiten robots que los visiten por su cuenta.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { Modules, unseal } from '../src/modules.js';
import { probe } from '../src/net.js';

const src = new URL('../src/modulos.json', import.meta.url), out = new URL('../web/public/modulos.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(src, 'utf8'));
if (process.argv[2] === 'firmar') {
  if (fs.existsSync(out)) {
    const old = JSON.parse(JSON.parse(fs.readFileSync(out, 'utf8')).modulos);
    if (JSON.stringify(old) !== JSON.stringify(data) && data.version <= old.version) throw new Error(`Sube «version» en src/modulos.json: la firmada ya es la ${old.version}`);
  }
  const modulos = JSON.stringify(data), pem = fs.readFileSync(process.env.RAUDAL_MODULOS_CLAVE || 'D:/Raudal-firma/modulos.pem');
  const sealed = JSON.stringify({ modulos, firma: crypto.sign('sha256', Buffer.from(modulos), pem).toString('base64') });
  unseal(sealed);
  fs.writeFileSync(out, sealed + '\n');
  console.log(`Firmados los módulos, versión ${data.version}`);
} else if (process.argv[2] === 'comprobar') {
  const m = new Modules({ dir: os.tmpdir(), settings: {}, bundled: data });
  for (const url of process.argv.slice(3)) { const x = data.modules.find(x => x.id === m.match(url)?.module.id); if (x) x.test = url; else throw new Error('Ningún módulo reconoce ' + url); }
  for (const x of data.modules) try {
    if (!x.test) { console.log(`Sin enlace de prueba  ${x.name}: en ese sitio caducan; pásale uno con «comprobar <enlace>»`); continue; }
    const to = await m.resolve(x.test, { 'User-Agent': 'Raudal' }, AbortSignal.timeout(20000)), r = await probe(to.url, { headers: to.headers, timeout: 20000 });
    r.res.destroy();
    if (/html/i.test(r.type ?? '')) throw new Error('respondió con una página');
    console.log(`Bien   ${x.name}: ${r.total ?? '?'} bytes`);
  } catch (e) { console.log(`FALLA  ${x.name}: ${e.message}`); process.exitCode = 1; }
} else console.log('Uso: node scripts/modulos.mjs firmar | comprobar [enlace…]');
