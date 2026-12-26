import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { nameFromUrl, uniquePath } from './util.js';

export const isHls = (url, type = '') => /\.m3u8($|\?)/i.test(url) || /mpegurl/i.test(type);

/** Une un stream HLS sin protección en un MP4 con ffmpeg (sin recodificar). No admite DRM. */
export async function runHls(dl, signal) {
  const { d } = dl, { settings } = dl.ctx;
  if (!d.path) {
    const dir = d.dir || (settings.useCategories ? path.join(settings.dir, 'Video') : settings.dir);
    await fs.promises.mkdir(dir, { recursive: true });
    const base = path.parse(d.name || nameFromUrl(d.url)).name;
    d.path = uniquePath(dir, base + '.mp4', dl.ctx.taken);
    d.name = path.basename(d.path);
  }
  Object.assign(d, { category: 'Video', resumable: false, received: 0, percent: null, total: null });

  const headers = Object.entries(dl.headers()).map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]/g, '')}\r\n`).join('');
  const args = ['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'http,https,tcp,tls,crypto,httpproxy',
    '-headers', headers, ...(settings.proxy ? ['-http_proxy', settings.proxy] : []),
    '-i', d.url, '-c', 'copy', '-f', 'mp4', '-progress', 'pipe:1', dl.part];
  await new Promise((resolve, reject) => {
    const p = spawn(settings.ffmpeg || 'ffmpeg', args, { windowsHide: true, signal });
    let err = '', duration = 0, last = [performance.now(), 0];
    p.stderr.on('data', b => {
      err = (err + b).slice(-4000);
      const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
      if (m && !duration) duration = +m[1] * 3600 + +m[2] * 60 + +m[3];
    });
    p.stdout.on('data', b => {
      const s = String(b), size = /total_size=(\d+)/.exec(s), t = /out_time_us=(\d+)/.exec(s);
      if (size) {
        const now = performance.now();
        dl.ctx.count(Math.max(0, +size[1] - (d.received ?? 0)));
        d.received = +size[1];
        if (now > last[0]) dl.speed = Math.max(0, ((d.received - last[1]) / (now - last[0])) * 1000);
        last = [now, d.received];
      }
      if (t && duration) d.percent = Math.min(100, +t[1] / 1e4 / duration);
    });
    p.on('error', e => reject(e.code === 'ENOENT' ? new Error('Para guardar vídeo HLS hace falta ffmpeg. Instálalo y reintenta la descarga.') : e));
    p.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg no pudo guardar el vídeo: ' + (err.trim().split('\n').pop() || code))));
  });
  d.total = (await fs.promises.stat(dl.part)).size;
  delete d.received; delete d.percent;
}
