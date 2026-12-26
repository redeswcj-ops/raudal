// Ejecuta el repetidor de verdad (enlace/worker.js) en Node, con lo justo de Cloudflare simulado.
import http from 'node:http';
import crypto from 'node:crypto';
import worker, { Canal } from '../enlace/worker.js';

/** Extremo WebSocket mínimo sobre un socket: mensajes enteros, sin fragmentar. */
class Punto {
  readyState = 1; #dato = null;
  constructor() { this.espera = []; }
  serializeAttachment(v) { this.#dato = structuredClone(v); }
  deserializeAttachment() { return this.#dato; }
  send(m) { this.#trama(typeof m === 'string' ? 1 : 2, Buffer.from(m instanceof ArrayBuffer ? new Uint8Array(m) : m)); }
  close(code = 1000, why = '') {
    if (this.readyState !== 1) return;
    const b = Buffer.alloc(2 + Buffer.byteLength(why)); b.writeUInt16BE(code); b.write(why, 2);
    this.#trama(8, b); this.readyState = 2;
  }
  #trama(op, b) {
    if (this.readyState !== 1) throw new Error('cerrado');
    const h = b.length < 126 ? Buffer.from([0x80 | op, b.length]) : b.length < 65536 ? Buffer.from([0x80 | op, 126, b.length >> 8, b.length & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), u32(b.length)]);
    const t = Buffer.concat([h, b]);
    if (this.socket) this.socket.write(t); else this.espera.push(t);
  }
  conectar(socket, recibir, fin) {
    this.socket = socket;
    for (const t of this.espera) socket.write(t);
    let b = Buffer.alloc(0), hecho = false;
    const cerrar = () => { if (hecho) return; hecho = true; this.readyState = 3; fin(); };
    socket.on('data', d => {
      b = Buffer.concat([b, d]);
      for (;;) {
        if (b.length < 6) return;
        let n = b[1] & 127, i = 2;
        if (n === 126) { n = b.readUInt16BE(2); i = 4; } else if (n === 127) { if (b.length < 14) return; n = b.readUInt32BE(6); i = 10; }
        if (b.length < i + 4 + n) return;
        const mask = b.subarray(i, i + 4), datos = Buffer.from(b.subarray(i + 4, i + 4 + n)), op = b[0] & 15;
        for (let j = 0; j < n; j++) datos[j] ^= mask[j & 3];
        b = b.subarray(i + 4 + n);
        if (op === 8) { try { this.close(); } catch {} cerrar(); socket.end(); return; }
        if (op === 1) recibir(datos.toString());
        if (op === 2) recibir(datos.buffer.slice(datos.byteOffset, datos.byteOffset + n));
      }
    });
    socket.on('close', cerrar); socket.on('error', cerrar);
  }
}
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

globalThis.WebSocketPair = class { constructor() { this[1] = new Punto(); this[0] = this[1]; } };
globalThis.WebSocketRequestResponsePair = class { constructor(a, b) { this.a = a; this.b = b; } };
class Respuesta extends Response { constructor(b, o) { if (o?.status === 101) { super(null); this.ws = o.webSocket; } else super(b, o); } }

export async function repetidor(web = 'https://raudal.wicer.app') {
  const canales = new Map(), trafico = [];
  const crear = id => {
    const abiertos = new Map(); let auto;
    const ctx = { setWebSocketAutoResponse: p => { auto = p; }, acceptWebSocket: (w, tags) => abiertos.set(w, tags), getTags: w => abiertos.get(w), getWebSockets: t => [...abiertos].filter(([, x]) => x.includes(t)).map(([w]) => w) };
    const o = new Canal(ctx);
    o.unir = (w, s) => w.conectar(s, m => {
      trafico.push({ id, m });
      if (m === auto.a) w.send(auto.b); else o.webSocketMessage(w, m);
    }, () => { o.webSocketClose(w); abiertos.delete(w); });
    return o;
  };
  const env = { WEB: web, CANAL: { idFromName: n => n, get: n => { if (!canales.has(n)) canales.set(n, crear(n)); return canales.get(n); } } };
  const s = http.createServer((q, r) => { r.writeHead(426); r.end(); }), sockets = new Set();
  s.on('upgrade', async (q, socket) => {
    sockets.add(socket); socket.on('error', () => {});
    const antes = globalThis.Response; globalThis.Response = Respuesta;
    let r;
    try { r = await worker.fetch(new Request('http://x' + q.url, { headers: { Upgrade: 'websocket', ...(q.headers.origin && { Origin: q.headers.origin }) } }), env); } finally { globalThis.Response = antes; }
    if (!r.ws) return socket.end(`HTTP/1.1 ${r.status} No\r\nConnection: close\r\n\r\n`);
    const ok = crypto.createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${ok}\r\n\r\n`);
    canales.get(q.url.split('/')[1]).unir(r.ws, socket);
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const cortar = () => { for (const x of sockets) x.destroy(); sockets.clear(); };
  return { url: `ws://127.0.0.1:${s.address().port}`, trafico, cortar, close: () => { cortar(); s.close(); } };
}
