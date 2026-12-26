// Descarga archivos de sitios reales y comprueba su contenido con la suma que publica cada sitio.
// Uso: node scripts/sitios.js <carpeta temporal> [--grandes] [--solo=texto]
// Cada descarga se interrumpe una vez a mitad cerrando el gestor, y sigue con otro nuevo sobre los mismos datos.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Manager } from '../src/manager.js';
import { report } from '../src/report.js';

const list = (url, name) => async () => new RegExp(`([a-f\\d]{32,128})[ *]+(?:\\./)?${name.replace(/[.+]/g, '\\$&')}\\s*$`, 'm').exec(await (await fetch(url)).text())?.[1];
/** Sin suma publicada: la de una copia bajada de otra forma, por HTTPS y de una vez. */
const copy = url => async () => { const h = crypto.createHash('sha256'); for await (const b of (await fetch(url)).body) h.update(b); return h.digest('hex'); };
const debian = 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/', arch = 'https://geo.mirror.pkgbuild.com/iso/latest/', ubuntu = 'https://releases.ubuntu.com/24.04/';
export const SITES = [
  ['Node.js', 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip', '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'],
  ['Go (Google)', 'https://go.dev/dl/go1.27.5.windows-amd64.zip', 'd32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847'],
  ['Rust (CDN)', 'https://static.rust-lang.org/dist/rust-1.90.0-x86_64-pc-windows-msvc.tar.xz', 'a2db311d0ac032a97717c9280d85fc31d6ccc34b330f8a095b63a1bc042744f6'],
  ['VLC (réplicas)', 'https://get.videolan.org/vlc/3.0.21/win64/vlc-3.0.21-win64.exe', '9742689a50e96ddc04d80ceff046b28da2beefd617be18166f8c5e715ec60c59'],
  ['GitHub (enlace firmado)', 'https://github.com/PowerShell/PowerShell/releases/download/v7.7.1/PowerShell-7.7.1-win-x64.zip', '8f4c3878c8da9a5a599c23294fd585ab3c4269a4ec140cf18b7904cdca132a48'],
  ['Kernel.org', 'https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-6.12.123.tar.xz', '392e4f76ff9c70efabf4dc6d35ed340934b8b8c58e1c02fe8e19c53d842d37d5'],
  ['Maven Central', 'https://repo1.maven.org/maven2/org/apache/spark/spark-core_2.13/3.5.3/spark-core_2.13-3.5.3.jar', '4f277748745f05f1422951f8d16714053e714af5'],
  ['GNU (FTP)', 'ftp://ftp.gnu.org/gnu/gcc/gcc-14.2.0/gcc-14.2.0.tar.xz', copy('https://ftp.gnu.org/gnu/gcc/gcc-14.2.0/gcc-14.2.0.tar.xz')],
  ['Alpine', 'https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/x86_64/alpine-standard-3.25.1-x86_64.iso', '13057c3b790989a1a37a7543818545152a78d6eb7e90c8cbe7b48e98fc19fbc9'],
  ['Debian', debian + 'debian-13.8.0-amd64-netinst.iso', list(debian + 'SHA256SUMS', 'debian-13.8.0-amd64-netinst.iso'), 'grande'],
  ['Hugging Face (enlace firmado)', 'https://huggingface.co/openai-community/gpt2/resolve/main/model.safetensors', '248dfc3911869ec493c76e65bf2fcf7f615828b0254c12b473182f0f81d3a707', 'grande'],
  ['Arch Linux', arch + 'archlinux-x86_64.iso', list(arch + 'sha256sums.txt', 'archlinux-x86_64.iso'), 'grande'],
  ['Ubuntu', ubuntu + 'ubuntu-24.04.5-live-server-amd64.iso', list(ubuntu + 'SHA256SUMS', 'ubuntu-24.04.5-live-server-amd64.iso'), 'grande'],
  ['LibreOffice', 'https://download.documentfoundation.org/libreoffice/stable/26.8.4/win/x86_64/LibreOffice_26.8.4_Win_x86-64.msi', 'ee44cbdb322e78eb730ccc4f6a3363443f71918b8ac7970dd3297a44da4588db'],
  ['Internet Archive (vídeo)', 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4', '3bdcef855ca17af11e96b8f8dbaeb4d3e54b996a'],
];
const ALGO = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' }, sleep = ms => new Promise(r => setTimeout(r, ms));
const digest = (file, algo) => new Promise((ok, no) => { const h = crypto.createHash(algo); fs.createReadStream(file, { highWaterMark: 1 << 20 }).on('data', b => h.update(b)).on('error', no).on('end', () => ok(h.digest('hex'))); });

const [, , base, ...flags] = process.argv, only = flags.find(f => f.startsWith('--solo='))?.slice(7).toLowerCase();
if (!base) throw new Error('Falta la carpeta temporal');
let bad = 0;
for (const [name, url, sum, big] of SITES) {
  if (only ? !name.toLowerCase().includes(only) : !!big !== flags.includes('--grandes')) continue;
  const dir = path.join(base, crypto.randomUUID()), t0 = performance.now();
  let m, x, cut = '';
  const open = () => { m = new Manager(path.join(dir, 'datos')); m.setSettings({ dir, useCategories: false }); };
  try {
    const want = typeof sum === 'function' ? await sum() : sum;
    open();
    const { id } = m.add({ url });
    x = m.get(id);
    while (!['done', 'error'].includes(x.d.state)) {
      if (!cut && x.d.total && x.done > x.d.total * 0.4) {
        await m.close(); open(); x = m.get(id);
        cut = `reanudada en ${Math.floor(x.done / x.d.total * 100)} %`;
        if (x.d.state !== 'done') m.resume(id);
      }
      if (performance.now() - t0 > 15 * 60e3) throw new Error('más de 15 minutos');
      await sleep(50);
    }
    const s = (performance.now() - t0) / 1000;
    if (x.d.state === 'error') throw new Error(x.d.error);
    const ok = want && await digest(x.d.path, ALGO[want.length]) === want;
    if (!ok) { bad++; console.log(`MAL  ${name}: ${want ? 'la suma no coincide' : 'no se encontró la suma publicada'}`); console.log(report({ mgr: m, version: 'sitios', item: x })); }
    else console.log(`bien ${name}: ${(x.d.total / 1e6).toFixed(0)} MB en ${s.toFixed(0)} s, ${ALGO[want.length]} correcta, ${cut || 'sin corte'}${x.d.log.length > 3 ? ', incidencias: ' + x.d.log.map(l => l.e).filter(e => !['inicio', 'pausa'].includes(e)).join(' | ') : ''}`);
  } catch (e) { bad++; console.log(`MAL  ${name}: ${e.message}`); if (x) console.log(report({ mgr: m, version: 'sitios', item: x })); }
  await m?.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
}
process.exit(bad ? 1 : 0);
