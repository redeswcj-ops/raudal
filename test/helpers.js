import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'adm-'));
export const sha = b => crypto.createHash('sha256').update(b).digest('hex');
/** El margen es amplio porque, con toda la batería a la vez, cada volcado al disco puede tardar segundos. */
export async function until(f, ms = 45000) {
  const t = Date.now();
  while (!await f()) { if (Date.now() - t > ms) throw new Error('tiempo agotado'); await sleep(20); }
}
export async function listen(handler) {
  const s = http.createServer(handler);
  s.on('upgrade', (q, sock) => { if (s.listenerCount('upgrade') === 1) sock.destroy(); }); // sin WebSocket salvo que la prueba lo ponga
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  return { s, url: `http://127.0.0.1:${s.address().port}`, close: () => { s.close(); s.closeAllConnections(); } };
}
/** Servidor de archivos con rangos. o: { data, etag, ranges, rate(n) bytes/s, maxConns, hook } */
export async function fileServer(o) {
  o.log = []; o.open = 0; o.peak = 0; let n = 0;
  const srv = await listen(async (req, res) => {
    const id = n++;
    o.log.push({ url: req.url, headers: req.headers });
    if (await o.hook?.(req, res, id)) return;
    if (o.maxConns && o.open >= o.maxConns) { res.writeHead(503); return res.end(); }
    o.open++; o.peak = Math.max(o.peak, o.open);
    let counted = true;
    const leave = () => { if (counted) { counted = false; o.open--; } };
    res.on('close', leave);
    const m = o.ranges !== false && /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const ok = m && (!req.headers['if-range'] || req.headers['if-range'] === o.etag);
    const a = ok ? +m[1] : 0, b = ok && m[2] ? +m[2] + 1 : o.data.length;
    const h = { 'Content-Length': b - a, ...(o.etag && { ETag: o.etag }), ...o.headers };
    if (ok) h['Content-Range'] = `bytes ${a}-${b - 1}/${o.data.length}`;
    res.writeHead(ok ? 206 : 200, h);
    const rate = o.rate?.(id), step = rate ? Math.max(1024, Math.floor(rate / 50)) : 65536;
    for (let p = a; p < b && !res.destroyed; p += step) {
      if (o.cut?.(id, p - a)) return res.destroy();
      if (!res.write(o.data.subarray(p, Math.min(b, p + step)))) await new Promise(r => { const f = () => { res.off('drain', f); res.off('close', f); r(); }; res.on('drain', f); res.on('close', f); });
      if (rate) await sleep(step / rate * 1000);
    }
    res.end();
  });
  return Object.assign(o, srv);
}

/** Servidor FTP mínimo. o: { data, user, pass, mdtm, rate, maxConns } */
export async function ftpServer(o) {
  o.log = []; o.open = 0; o.peak = 0;
  const all = new Set();
  const s = net.createServer(c => {
    all.add(c); c.on('close', () => { all.delete(c); if (c.in) o.open--; }); c.on('error', () => {});
    const say = m => c.write(m + '\r\n');
    let user = '', rest = 0, data;
    say('220 listo');
    let buf = '';
    c.on('data', async b => {
      buf += b;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const [, cmd, arg = ''] = /^(\w+) ?(.*)$/.exec(buf.slice(0, i)) ?? [, ''];
        buf = buf.slice(i + 2);
        o.log.push(`${cmd} ${arg}`);
        switch (cmd.toUpperCase()) {
          case 'USER': user = arg; say('331 clave'); break;
          case 'PASS':
            if (o.user && (user !== o.user || arg !== o.pass)) { say('530 no'); break; }
            if (o.maxConns && o.open >= o.maxConns) { say('530 demasiadas conexiones'); break; }
            c.in = true; o.open++; o.peak = Math.max(o.peak, o.open); say('230 bien'); break;
          case 'PWD': say('257 "/"'); break;
          case 'CWD': case 'TYPE': say('200 bien'); break;
          case 'SIZE': say(arg.includes('falta') ? '550 no existe' : '213 ' + o.data.length); break;
          case 'MDTM': say('213 ' + (o.mdtm ?? '20260101000000')); break;
          case 'REST': rest = +arg; say('350 sigue'); break;
          case 'EPSV': {
            const d = net.createServer(); data = new Promise(r => d.once('connection', x => { d.close(); x.on('error', () => {}); r(x); }));
            await new Promise(r => d.listen(0, '127.0.0.1', r));
            say(`229 modo (|||${d.address().port}|)`); break;
          }
          case 'RETR': {
            if (arg.includes('falta')) { say('550 no existe'); break; }
            say('150 va');
            const x = await data, step = o.rate ? Math.max(1024, o.rate / 50) : 65536;
            for (let p = rest; p < o.data.length && !x.destroyed; p += step) {
              if (!x.write(o.data.subarray(p, p + step))) await new Promise(r => { x.once('drain', r); x.once('close', r); });
              if (o.rate) await sleep(20);
            }
            x.end(); rest = 0; say('226 hecho'); break;
          }
          case 'QUIT': say('221 adiós'); c.end(); break;
          default: say('502 no');
        }
      }
    });
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  return Object.assign(o, { host: `127.0.0.1:${s.address().port}`, url: `ftp://127.0.0.1:${s.address().port}`, close: () => { s.close(); for (const c of all) c.destroy(); } });
}
