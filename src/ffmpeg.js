import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { HttpError, open } from './net.js';
import { isBusy } from './util.js';

const exec = promisify(execFile), WIN = process.platform === 'win32';

/**
 * FFmpeg une el vídeo y el audio. No viaja dentro de Raudal: se baja la primera vez que hace falta, de una
 * versión fija (licencia LGPL, https://github.com/BtbN/FFmpeg-Builds) y solo se usa si su suma coincide.
 */
const FROM = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n9.1-7-gb19b76de55-';
export const BUILDS = {
  'win32-x64': { url: FROM + 'win64-lgpl-shared-9.1.zip', sha256: '6a8af335105d39a89a4314b03d913e5e2d37a54301ba3c88e9d4a02b04fdced7', mb: 79 },
  'win32-arm64': { url: FROM + 'winarm64-lgpl-shared-9.1.zip', sha256: '91171f33f07b04caa67289f8b84f95f67f33ced6a508def30188d635eb081a8e', mb: 59 },
  'linux-x64': { url: FROM + 'linux64-lgpl-9.1.tar.xz', sha256: 'bf268ec74d429d326b1aabcce78012d463f383ada0a2d1c438f9343a753cb1d6', mb: 56 },
  'linux-arm64': { url: FROM + 'linuxarm64-lgpl-9.1.tar.xz', sha256: '73e935cda863b75a3b6d7ff9e4ce69c6a07620de345f6bca4d4a1052ae011f34', mb: 50 },
};

export class Ffmpeg {
  percent = null; // mientras se baja
  #found = null;
  #job = null;
  constructor({ dir, settings, build = BUILDS[`${process.platform}-${process.arch}`], system = 'ffmpeg' }) {
    Object.assign(this, { settings, build, system, dir: path.join(dir, 'ffmpeg') });
  }
  get #own() { return path.join(this.dir, this.build.sha256.slice(0, 12), 'bin', WIN ? 'ffmpeg.exe' : 'ffmpeg'); }

  /** Programa que se puede usar ya, o null: el de los ajustes, el del equipo o el que bajó Raudal. */
  async find() {
    const { ffmpeg } = this.settings, f = this.#found;
    if (f && f.wanted === ffmpeg && (!path.isAbsolute(f.cmd) || fs.existsSync(f.cmd))) return f.cmd;
    for (const cmd of [ffmpeg, this.system, this.build && this.#own]) {
      if (cmd && await works(cmd)) { this.#found = { wanted: ffmpeg, cmd }; return cmd; }
    }
    return null;
  }

  /** Lo busca y, si no está, lo baja. Varias descargas a la vez comparten el mismo trabajo. */
  async get() {
    const cmd = await this.find();
    if (cmd) return cmd;
    if (!this.build) throw new Error('Para guardar vídeo hace falta FFmpeg y no hay una versión para este equipo. Instálalo y reintenta la descarga.');
    this.ac ??= new AbortController();
    return this.#job ??= this.#install(this.ac.signal).finally(() => { this.#job = null; this.percent = null; });
  }

  async #install(signal) {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const { build } = this, id = build.sha256.slice(0, 12), file = path.join(this.dir, id + '.part'), tmp = path.join(this.dir, id + '.tmp');
    this.percent = 0;
    await this.#fetch(file, signal);
    const hash = crypto.createHash('sha256');
    for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20, signal })) hash.update(c);
    if (hash.digest('hex') !== build.sha256) {
      await fs.promises.rm(file, { force: true });
      throw new Error('El componente de vídeo descargado no coincide con su suma de verificación. Reintenta la descarga.');
    }
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await fs.promises.mkdir(tmp);
    // En Windows, el tar del sistema también abre archivos .zip.
    const tar = WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const want = WIN ? ['*/bin/ffmpeg.exe', '*/bin/*.dll', '*/LICENSE.txt'] : ['--wildcards', '*/bin/ffmpeg', '*/LICENSE.txt'];
    try { await exec(tar, ['-xf', file, '-C', tmp, '--strip-components=1', ...want], { windowsHide: true, signal }); } catch (e) {
      if (signal.aborted) throw e;
      throw new Error('No se pudo abrir el componente de vídeo. Comprueba el espacio libre del disco y reintenta la descarga.');
    }
    const home = path.dirname(path.dirname(this.#own));
    await fs.promises.rm(home, { recursive: true, force: true });
    for (let i = 0; ; i++) {
      try { await fs.promises.rename(tmp, home); break; } catch (e) { if (!isBusy(e) || i === 20) throw e; await sleep(300); }
    }
    await fs.promises.rm(file, { force: true });
    const cmd = await this.find();
    if (!cmd) throw new Error('El componente de vídeo no funciona en este equipo. Instala FFmpeg y reintenta la descarga.');
    return cmd;
  }

  /** Si se cortó, sigue donde estaba: la suma final decide si vale. */
  async #fetch(file, signal) {
    let n = (await fs.promises.stat(file).catch(() => null))?.size ?? 0;
    const headers = { 'User-Agent': 'Raudal', ...(n ? { Range: `bytes=${n}-` } : {}) };
    const { res } = await open(this.build.url, { headers, signal, proxy: this.settings.proxy });
    if (res.statusCode === 416) { res.destroy(); return; }
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      res.destroy();
      if (res.statusCode === 404) throw new Error('El componente de vídeo ya no está disponible. Actualiza Raudal o instala FFmpeg y reintenta la descarga.');
      throw new HttpError(res.statusCode, res.headers);
    }
    if (res.statusCode === 200) n = 0;
    const total = n + (+res.headers['content-length'] || this.build.mb * 1e6);
    const fh = await fs.promises.open(file, n ? 'a' : 'w');
    try {
      for await (const c of res) { await fh.writeFile(c); n += c.length; this.percent = Math.min(100, Math.floor(n / total * 100)); }
    } finally { await fh.close(); }
  }

  /** Lo que la ventana debe contar antes de bajar un vídeo. */
  async info() { return { ready: !!await this.find(), mb: this.build?.mb ?? 0 }; }
  close() { this.ac?.abort(); }
}

async function works(cmd) {
  if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) return false;
  try { return /ffmpeg version/.test((await exec(cmd, ['-version'], { windowsHide: true, timeout: 20000 })).stdout); } catch { return false; }
}
