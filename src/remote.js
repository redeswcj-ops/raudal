import { Sesion, canal, esClave, nuevaClave } from './enlace.js';
import { siteOf } from '../public/orden.js';

export const RELAY = process.env.ADM_ENLACE || 'wss://enlace-raudal.wicer.app';
export const PAGE = process.env.ADM_MANDO || 'https://raudal.wicer.app/mando/';
const MAX_ITEMS = 100, MAX_TEXT = 40000;
const ACTIONS = ['pause', 'resume', 'restart', 'remove'];

/**
 * Mando a distancia: el PC abre una conexión saliente al repetidor y atiende a los móviles que tengan la clave.
 * Solo pueden ver la lista, añadir enlaces, y pausar, reanudar o quitar descargas.
 */
export class Remote {
  connected = false;
  #ws = null; #phones = new Map(); #retry = null; #tries = 0; #timers = []; #run = 0; #late = false;
  /** mgr: gestor; providers: gestores externos; api: las mismas operaciones que usa la ventana. */
  constructor({ mgr, providers, api, relay = RELAY, page = PAGE, wait = 2000 }) { Object.assign(this, { mgr, providers, api, relay, page, wait }); }

  get key() { const { enabled, password } = this.mgr.settings.remote; return enabled && esClave(password) ? password : ''; }
  get phones() { return [...this.#phones.values()].filter(p => p.ok).length; }
  get state() { return { on: !!this.key, connected: this.connected, phones: this.phones }; }
  get link() { return this.key && `${this.page}#${this.key}`; }

  /** 'on', 'off' o 'new' (cambia la clave: los móviles vinculados dejan de tener acceso). */
  set(what) {
    if (!['on', 'off', 'new'].includes(what)) throw new Error('Operación desconocida');
    if (what === 'on' && this.key) return;
    this.mgr.setRemote({ enabled: what !== 'off', password: what === 'off' ? '' : nuevaClave() });
    this.stop();
    this.start();
  }

  start() {
    if (!this.key || this.#timers.length) return;
    this.#timers = [setInterval(() => this.#push(), 1000), setInterval(() => this.#beat(), 30000)];
    this.#connect();
  }
  stop() {
    this.#run++;
    this.#timers.forEach(clearInterval);
    this.#timers = [];
    this.#drop();
    this.#tries = 0;
  }
  #drop() {
    clearTimeout(this.#retry);
    const ws = this.#ws;
    this.#ws = null;
    this.connected = this.#late = false;
    this.#phones.clear();
    try { ws?.close(); } catch {}
  }
  #again(slow) {
    this.#drop();
    const s = slow ? 300000 : Math.min(60000, this.wait * 2 ** this.#tries++);
    this.#retry = setTimeout(() => this.#connect(), s * (0.75 + Math.random() / 2));
  }

  async #connect() {
    const run = this.#run, id = await canal(this.key);
    if (run !== this.#run) return;
    let ws;
    try { ws = new WebSocket(`${this.relay}/${id}/pc`); } catch { return this.#again(); }
    this.#ws = ws;
    ws.binaryType = 'arraybuffer';
    const mine = f => e => { if (this.#ws === ws) f(e); };
    ws.onopen = mine(() => { this.connected = true; this.#tries = 0; });
    ws.onclose = mine(e => this.#again(e.code === 4001)); // 4001: otro equipo usa la misma clave
    ws.onerror = mine(() => this.#again());
    ws.onmessage = mine(e => {
      if (e.data === 'pong') this.#late = false;
      else if (typeof e.data !== 'string') this.#receive(e.data).catch(() => {});
      else try { this.#phones.delete(JSON.parse(e.data).fuera); } catch {}
    });
  }
  /** Tras una suspensión o un cambio de red la conexión puede parecer abierta sin estarlo. */
  #beat() {
    if (!this.connected) return;
    if (this.#late) return this.#again();
    this.#late = true;
    this.#ws.send('ping');
  }

  #send(n, bytes) {
    if (this.#ws?.readyState !== 1) return;
    const b = new Uint8Array(bytes.length + 4);
    new DataView(b.buffer).setUint32(0, n);
    b.set(bytes, 4);
    this.#ws.send(b);
  }
  async #reply(n, phone, value) {
    const bytes = await phone.session.cifrar(value);
    if (this.#phones.get(n) === phone) this.#send(n, bytes);
  }

  async #receive(data) {
    if (data.byteLength < 5) return;
    const n = new DataView(data).getUint32(0), b = new Uint8Array(data, 4);
    if (Sesion.esSaludo(b)) {
      if (this.#phones.size >= 20 && !this.#phones.has(n)) return;
      const phone = { session: new Sesion(this.key, 'pc'), ok: false, sent: new Map(), order: '', rest: '' };
      phone.ready = phone.session.acordar(b);
      this.#phones.set(n, phone);
      return this.#send(n, phone.session.saludo());
    }
    const phone = this.#phones.get(n);
    if (!phone) return;
    await phone.ready;
    let m;
    try { m = await phone.session.descifrar(b); } catch { return; }
    if (this.#phones.get(n) !== phone) return;
    // Hasta aquí no se le ha enviado nada: el primer mensaje bien cifrado demuestra que tiene la clave.
    if (!phone.ok) { phone.ok = true; this.providers.refresh(); }
    if (m?.do !== 'hola') {
      let error = '';
      try { await this.#act(m); } catch (e) { error = e.message; }
      await this.#reply(n, phone, { re: m?.n, error });
    }
    this.#push();
  }

  async #act(m) {
    const { do: what, src, id } = m ?? {};
    if (what === 'add') {
      if (typeof m.text !== 'string' || m.text.length > MAX_TEXT) throw new Error('Petición demasiado grande');
      return this.api(['downloads'], { text: m.text }); // ni carpeta ni otros ajustes: los del PC
    }
    if (what === 'all' && ['pause', 'resume'].includes(id)) return this.api(['downloads', 'all', id], {});
    if (!ACTIONS.includes(what) || typeof id !== 'string') throw new Error('Operación desconocida');
    if (src === 'own') return id === 'all' ? undefined : this.api(['downloads', id, what], {}); // nunca borra un archivo terminado
    if (what === 'restart') throw new Error('Operación desconocida');
    return this.api(['providers', src, what], { arg: id });
  }

  #items() {
    const own = [...this.mgr.items.values()].reverse().map(x => ({ x, state: x.d.state }));
    const other = Object.values(this.providers.state).flatMap(p => p.items.map(d => ({ src: p.id, by: p.name, ...d })));
    const all = [...own, ...other], live = d => d.state !== 'done';
    // Primero lo que queda por terminar. Los enlaces no se envían: pueden llevar claves.
    return [...all.filter(live), ...all.filter(d => !live(d))].slice(0, MAX_ITEMS).map(d => d.x ? { src: 'own', ...this.mgr.snapshot([d.x])[0] } : d).map(d => ({
      k: d.src + ':' + d.id, src: d.src, by: d.by, id: String(d.id), name: String(d.name || host(d.url)).slice(0, 160), state: d.state, total: d.total ?? null, done: d.done ?? 0,
      percent: d.percent ?? null, speed: Math.round(d.speed || 0), at: d.retryAt || undefined, cat: d.category, date: d.createdAt, site: siteOf(d.url),
      error: d.state === 'error' || d.retryAt ? String(d.error || d.note || '').slice(0, 200) : '', code: d.errorCode ?? '',
    }));
  }

  /** Manda a cada móvil solo lo que cambió desde su último envío. */
  #push() {
    if (!this.phones || this.#ws?.readyState !== 1) return;
    const list = this.#items(), order = JSON.stringify(list.map(d => d.k));
    const all = [...this.mgr.items.values()].map(x => x.d.state);
    const rest = { count: all.length + Object.values(this.providers.state).reduce((n, p) => n + p.items.length, 0), quotaUntil: this.mgr.quotaUntil ?? null, canPause: all.some(s => ['active', 'queued'].includes(s)), canResume: all.includes('paused') };
    for (const [n, p] of this.#phones) {
      if (!p.ok) continue;
      const items = list.filter(d => { const s = JSON.stringify(d); if (p.sent.get(d.k) === s) return false; p.sent.set(d.k, s); return true; });
      const r = JSON.stringify(rest);
      if (!items.length && p.order === order && p.rest === r) continue;
      const msg = { items, ...(p.order !== order && { order: list.map(d => d.k) }), ...(p.rest !== r && { rest }) };
      const keep = new Set(list.map(d => d.k));
      for (const k of p.sent.keys()) if (!keep.has(k)) p.sent.delete(k);
      Object.assign(p, { order, rest: r });
      this.#reply(n, p, msg).catch(() => {});
    }
  }
}

const host = u => { try { return new URL(u).hostname; } catch { return ''; } };
