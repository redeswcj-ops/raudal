import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HttpError, open } from './net.js';

export const REPO = process.env.ADM_VERSIONES || 'https://github.com/redeswcj-ops/raudal';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINUX = process.platform === 'linux', MAX = 400 * 1048576;

export function newer(a, b) {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Busca versiones nuevas en GitHub y, si la aplicación se instaló con su instalador, la actualiza. */
export class Updater {
  state = null; // { version, page, installable, status: '' | 'downloading' | 'installing', percent, error }
  #ac = new AbortController();
  constructor({ version, dir, settings, repo = REPO, name = LINUX ? 'Instalar-Raudal-Linux.sh' : 'Instalar-Raudal.exe', installed = (LINUX || process.platform === 'win32') && fs.existsSync(path.join(ROOT, 'archivos.txt')), run = launch }) {
    Object.assign(this, { version, settings, repo, name, installed, run, dir: path.join(dir, 'actualizacion') });
    this.#clean();
  }

  #clean() { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch {} } // el instalador anterior aún puede estar abierto
  #get(url) { return open(url, { headers: { 'User-Agent': 'Raudal' }, proxy: this.settings.proxy, signal: this.#ac.signal }); }

  async check() {
    if (this.state?.status) return this.state;
    // La página «latest» redirige a la última versión publicada; no gasta el cupo de la API de GitHub.
    const { res, url } = await this.#get(this.repo + '/releases/latest');
    res.destroy();
    if (res.statusCode !== 200) throw new HttpError(res.statusCode);
    const v = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(url)?.[1];
    this.state = v && newer(v, this.version) ? { version: v, page: `${this.repo}/releases/tag/v${v}`, installable: this.installed, status: '', percent: 0, error: '' } : null;
    return this.state;
  }

  async install() {
    const s = this.state;
    if (!s?.installable) throw new Error('No hay ninguna versión nueva que instalar');
    if (s.status) return;
    Object.assign(s, { status: 'downloading', percent: 0, error: '' });
    try {
      const file = await this.#download(s);
      s.status = 'installing';
      await this.run(file); // si todo va bien, el instalador cierra este servicio antes de terminar
      s.status = '';
    } catch (e) {
      this.#clean();
      Object.assign(s, { status: '', error: e.message });
    }
  }

  async #download(s) {
    const base = `${this.repo}/releases/download/v${s.version}/${this.name}`;
    const sum = await this.#get(base + '.sha256');
    if (sum.res.statusCode !== 200) { sum.res.destroy(); throw new HttpError(sum.res.statusCode); }
    let text = '';
    for await (const c of sum.res) { text += c; if (text.length > 4096) break; }
    const want = /^\s*([\da-f]{64})\b/i.exec(text)?.[1].toLowerCase();
    if (!want) throw new Error('La versión nueva no trae una suma de verificación válida');

    const { res } = await this.#get(base);
    if (res.statusCode !== 200) { res.destroy(); throw new HttpError(res.statusCode); }
    const total = +res.headers['content-length'] || 0, hash = crypto.createHash('sha256');
    this.#clean();
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, this.name), fh = await fs.promises.open(file, 'w');
    let n = 0;
    try {
      for await (const c of res) {
        n += c.length;
        if (n > MAX) throw new Error('El instalador es demasiado grande');
        hash.update(c);
        await fh.writeFile(c);
        if (total) s.percent = Math.floor(n / total * 100);
      }
    } finally { await fh.close(); }
    if (hash.digest('hex') !== want) throw new Error('El instalador descargado no coincide con su suma de verificación');
    return file;
  }

  close() { this.#ac.abort(); }
}

function launch(file) {
  return new Promise((ok, no) => {
    const p = spawn(LINUX ? 'sh' : file, LINUX ? [file, '--silencioso'] : ['/silencioso', '/segundo-plano'], { detached: true, stdio: 'ignore' });
    p.on('error', no);
    p.on('close', code => code ? no(new Error('El instalador no pudo terminar')) : ok());
    p.unref();
  });
}
