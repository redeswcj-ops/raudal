// Repetidor del mando a distancia (Cloudflare Workers). Une el PC y sus móviles, que se conectan los dos hacia fuera.
// Solo pasa mensajes ya cifrados de un lado a otro: no tiene la clave, no guarda nada y no anota direcciones.
const MAX_MOVILES = 5, MAX_MOVIL = 65536, MAX_PC = 262144;

export default {
  async fetch(req, env) {
    const m = /^\/([\w-]{22})\/(pc|mando)$/.exec(new URL(req.url).pathname);
    if (!m) return new Response('Repetidor del mando a distancia de Raudal. https://raudal.wicer.app\n', { status: 404 });
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Se esperaba un WebSocket\n', { status: 426 });
    if (m[2] === 'mando' && req.headers.get('Origin') !== env.WEB) return new Response('Origen no permitido\n', { status: 403 });
    const cupo = await env.LIMITE?.limit({ key: req.headers.get('CF-Connecting-IP') ?? '' });
    if (cupo && !cupo.success) return new Response('Demasiadas conexiones\n', { status: 429 });
    return env.CANAL.get(env.CANAL.idFromName(m[1])).fetch(req);
  },
};

export class Canal {
  constructor(ctx) {
    this.ctx = ctx;
    // Los latidos se contestan sin despertar al objeto: un PC conectado y sin móviles no consume nada.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  #abiertos(lado, menos) { return this.ctx.getWebSockets(lado).filter(w => w !== menos && w.readyState === 1); }

  async fetch(req) {
    const lado = new URL(req.url).pathname.split('/')[2], { 0: fuera, 1: ws } = new WebSocketPair();
    const pcs = this.#abiertos('pc'), moviles = this.#abiertos('mando');
    this.ctx.acceptWebSocket(ws, [lado]);
    if (lado === 'pc') {
      for (const v of pcs) cerrar(v, 4001, 'sustituido'); // la conexión nueva del PC manda sobre una que quedó colgada
      for (const v of moviles) enviar(v, '{"pc":true}');
    } else if (moviles.length >= MAX_MOVILES) cerrar(ws, 4002, 'demasiados');
    else {
      ws.serializeAttachment(crypto.getRandomValues(new Uint32Array(1))[0]);
      enviar(ws, JSON.stringify({ pc: pcs.length > 0 }));
    }
    return new Response(null, { status: 101, webSocket: fuera });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg === 'string') return;
    const pc = this.ctx.getTags(ws)[0] === 'pc';
    if (msg.byteLength > (pc ? MAX_PC : MAX_MOVIL)) return cerrar(ws, 1009, 'demasiado grande');
    if (pc) { // [número del móvil, 4 bytes][mensaje]
      if (msg.byteLength < 5) return;
      const n = new DataView(msg).getUint32(0);
      const v = this.#abiertos('mando').find(w => w.deserializeAttachment() === n);
      if (v) enviar(v, msg.slice(4));
    } else {
      const n = ws.deserializeAttachment();
      if (n == null) return; // rechazado por exceso de móviles
      const b = new Uint8Array(msg.byteLength + 4);
      new DataView(b.buffer).setUint32(0, n);
      b.set(new Uint8Array(msg), 4);
      for (const v of this.#abiertos('pc')) enviar(v, b);
    }
  }
  webSocketClose(ws) {
    if (this.ctx.getTags(ws)[0] === 'pc') { if (!this.#abiertos('pc', ws).length) for (const v of this.#abiertos('mando')) enviar(v, '{"pc":false}'); }
    else for (const v of this.#abiertos('pc')) enviar(v, JSON.stringify({ fuera: ws.deserializeAttachment() }));
    cerrar(ws, 1000, '');
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}

const enviar = (ws, m) => { try { ws.send(m); } catch {} };
const cerrar = (ws, c, m) => { try { ws.close(c, m); } catch {} };
