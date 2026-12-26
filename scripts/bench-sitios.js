// Compara con IDM en sitios reales: mismo archivo, orden alterno y contenido verificado con la suma publicada.
// Uso: node scripts/bench-sitios.js <carpeta temporal> [repeticiones] [--solo=texto] [--sin-idm]
// IDM tiene que estar abierto y sin ventanas pendientes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { Manager } from '../src/manager.js';

const [, , base, n] = process.argv, RUNS = Number(n) || 3, solo = process.argv.includes('--sin-idm'), only = process.argv.find(a => a.startsWith('--solo='))?.slice(7).toLowerCase();
const IDM = process.env.IDM_PATH ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Internet Download Manager', 'IDMan.exe');
const SITES = [ // nombre, enlace, suma
  ['Node.js', 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip', '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'],
  ['Go', 'https://go.dev/dl/go1.27.5.windows-amd64.zip', 'd32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847'],
  ['Rust', 'https://static.rust-lang.org/dist/rust-1.90.0-x86_64-pc-windows-msvc.tar.xz', 'a2db311d0ac032a97717c9280d85fc31d6ccc34b330f8a095b63a1bc042744f6'],
  ['VLC', 'https://get.videolan.org/vlc/3.0.21/win64/vlc-3.0.21-win64.exe', '9742689a50e96ddc04d80ceff046b28da2beefd617be18166f8c5e715ec60c59'],
  ['GitHub', 'https://github.com/PowerShell/PowerShell/releases/download/v7.7.1/PowerShell-7.7.1-win-x64.zip', '8f4c3878c8da9a5a599c23294fd585ab3c4269a4ec140cf18b7904cdca132a48'],
  ['Kernel.org', 'https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-6.12.123.tar.xz', '392e4f76ff9c70efabf4dc6d35ed340934b8b8c58e1c02fe8e19c53d842d37d5'],
  ['Maven', 'https://repo1.maven.org/maven2/org/apache/spark/spark-core_2.13/3.5.3/spark-core_2.13-3.5.3.jar', '4f277748745f05f1422951f8d16714053e714af5'],
  ['Alpine', 'https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/x86_64/alpine-standard-3.25.1-x86_64.iso', '13057c3b790989a1a37a7543818545152a78d6eb7e90c8cbe7b48e98fc19fbc9'],
  ['LibreOffice', 'https://download.documentfoundation.org/libreoffice/stable/26.8.4/win/x86_64/LibreOffice_26.8.4_Win_x86-64.msi', 'ee44cbdb322e78eb730ccc4f6a3363443f71918b8ac7970dd3297a44da4588db'],
  ['Internet Archive', 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4', '3bdcef855ca17af11e96b8f8dbaeb4d3e54b996a'],
];
if (!base) throw new Error('Falta la carpeta temporal');
if (!solo && !fs.existsSync(IDM)) throw new Error('No encuentro IDM en ' + IDM);
const sleep = ms => new Promise(r => setTimeout(r, ms)), median = a => a.toSorted((x, y) => x - y)[a.length >> 1];
const idm = async (url, dir, name) => { spawn(IDM, ['/d', url, '/p', dir, '/f', name, '/n'], { stdio: 'ignore' }).unref(); };
const ours = async (url, dir, name) => {
  const m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, useCategories: false });
  m.add({ url, name });
  return () => m.close();
};
// El reloj va de la orden al archivo completo con su nombre final. IDM ya está abierto: no cuenta su arranque.
async function measure(start, url, sum) {
  const dir = path.join(base, crypto.randomUUID()), name = crypto.randomUUID().slice(0, 8) + path.extname(new URL(url).pathname), file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = performance.now(), stop = await start(url, dir, name);
  try {
    let last = -1;
    for (;;) {
      if (performance.now() - t0 > 120e3) throw new Error('no terminó en 2 minutos');
      const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? -1, s = (performance.now() - t0) / 1000;
      if (size > 0 && size !== last) { // tamaño nuevo: se comprueba la suma, que decide si está completo
        last = size;
        try {
          const h = crypto.createHash(sum.length === 40 ? 'sha1' : 'sha256');
          for await (const b of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(b);
          if (h.digest('hex') === sum) return { s, mb: size / 1e6 };
        } catch { last = -1; } // aún abierto
      }
      await sleep(50);
    }
  } finally { await stop?.(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
}
const CLOSE = fs.readFileSync(new URL('./bench-idm.js', import.meta.url), 'utf8').match(/const CLOSE = `([\s\S]*?)`;/)[1];
const close = () => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', CLOSE]);

const total = { IDM: 0, Raudal: 0 };
for (const [site, url, sum] of SITES.filter(s => !only || s[0].toLowerCase().includes(only))) {
  const r = { IDM: [], Raudal: [] };
  let mb = 0, err = '';
  for (let i = 0; i < RUNS; i++) {
    const pair = [['IDM', idm], ['Raudal', ours]].filter(([k]) => !solo || k !== 'IDM');
    for (const [k, f] of i % 2 ? pair.reverse() : pair) {
      try { const x = await measure(f, url, sum); r[k].push(x.s); mb = x.mb; } catch (e) { err += ` ${k}: ${e.message};`; }
      if (k === 'IDM') close();
      await sleep(500);
    }
  }
  const show = a => a.length ? `${median(a).toFixed(1)} s (${Math.min(...a).toFixed(1)} a ${Math.max(...a).toFixed(1)})` : 'sin medida';
  for (const k in r) if (r[k].length) total[k] += median(r[k]);
  console.log(`${site.padEnd(17)} ${mb.toFixed(0).padStart(4)} MB   IDM ${show(r.IDM).padEnd(24)} Raudal ${show(r.Raudal)}${err}`);
}
console.log(`Suma de medianas: IDM ${total.IDM.toFixed(1)} s, Raudal ${total.Raudal.toFixed(1)} s`);
process.exit(0);
