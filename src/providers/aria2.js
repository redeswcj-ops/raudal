import { setTimeout as sleep } from 'node:timers/promises';
import { call, ProviderError } from './http.js';

// JSON-RPC de aria2; Motrix lo incluye (puerto 16800 por defecto).
async function rpc(cfg, method, ...params) {
  if (cfg.password) params.unshift('token:' + cfg.password);
  const r = await call(cfg.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 'adm', method: 'aria2.' + method, params }) });
  const j = await r.json();
  if (j.error) throw new ProviderError(/unauthorized/i.test(j.error.message) ? 'La clave RPC de aria2 no es correcta' : 'aria2: ' + j.error.message);
  return j.result;
}
const STATES = { active: 'active', waiting: 'queued', paused: 'paused', error: 'error', complete: 'done', removed: 'done' };
const FROM = Symbol('origen'); // no viaja a la ventana: JSON ignora los símbolos
const toItem = t => ({
  [FROM]: { url: t.files?.[0]?.uris?.[0]?.uri, dir: t.dir },
  id: t.gid, name: t.bittorrent?.info?.name ?? (t.files?.[0]?.path || t.files?.[0]?.uris?.[0]?.uri || t.gid).split(/[\\/]/).pop().replace(/^\[METADATA]/, ''),
  total: +t.totalLength || null, done: +t.completedLength, speed: +t.downloadSpeed, state: t.status === 'active' && t.seeder === 'true' ? 'done' : STATES[t.status] ?? 'queued', note: t.errorMessage ?? '',
});

// Motrix borra de su motor cada descarga en cuanto termina o falla: consultando cada pocos segundos no se llega a ver.
// Por eso se escuchan los avisos del motor y se recuerda cómo acabó cada una hasta que el usuario la quite.
const KEEP = 500;
let live = null; // { url, password, ws, ready, seen: última lista, ended: terminadas recordadas, removed: quitadas aquí }
function stop() { const ws = live?.ws; live = null; ws?.close(); }
function watch(cfg) {
  if (live?.url !== cfg.url || live.password !== cfg.password) { stop(); live = { url: cfg.url, password: cfg.password, seen: new Map(), ended: new Map(), removed: new Set() }; }
  if (live.ws) return live.ready;
  const me = live, ws = me.ws = new WebSocket(cfg.url.replace(/^http/i, 'ws'));
  const ask = (method, ...params) => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 'adm', method: 'aria2.' + method, params: [...me.password ? ['token:' + me.password] : [], ...params] }));
  const end = (id, item) => {
    me.ended.delete(id); me.ended.set(id, { at: Date.now(), item });
    if (me.ended.size > KEEP) me.ended.delete(me.ended.keys().next().value);
  };
  ws.onmessage = ({ data }) => {
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m.result?.gid && !me.removed.has(m.result.gid)) {
      const t = m.result;
      if (t.followedBy?.length) me.ended.delete(t.gid);
      else if (['complete', 'error'].includes(t.status)) end(t.gid, toItem(t));
    }
    const state = { 'aria2.onDownloadComplete': 'done', 'aria2.onDownloadError': 'error' }[m.method];
    if (state) for (const { gid } of m.params ?? []) {
      const last = me.seen.get(gid);
      if (last && !me.removed.has(gid)) end(gid, { ...last, state, speed: 0, done: state === 'done' ? last.total ?? last.done : last.done });
      ask('tellStatus', gid);
    }
  };
  // El motor de Motrix solo avisa a quien ya ha usado la clave por este canal: se saluda y se espera la respuesta.
  ws.onopen = () => ask('getVersion');
  me.ready = new Promise(done => { ws.addEventListener('message', done, { once: true }); setTimeout(done, 2000).unref(); ws.onerror = ws.onclose = () => { if (me.ws === ws) me.ws = null; done(); }; });
  return me.ready;
}

export const aria2 = {
  stop,
  async list(cfg) {
    const start = Date.now();
    const all = await Promise.all([rpc(cfg, 'tellActive'), rpc(cfg, 'tellWaiting', 0, 500), rpc(cfg, 'tellStopped', 0, 500)]);
    // Un magnet acaba como «metadatos» y sigue en otra tarea: solo interesa la segunda. Un torrent ya completo sigue activo mientras comparte.
    const tasks = all.flat(), items = tasks.filter(t => t.status !== 'removed' && !(t.status === 'complete' && t.followedBy?.length)).map(toItem);
    watch(cfg);
    const { ended } = live, now = live.seen = new Map(items.map(i => [i.id, i]));
    for (const t of tasks) ended.delete(t.following);
    // Si el motor la conserva (aria2 normal), manda el motor; el segundo de margen es por si está a punto de borrarla.
    for (const [id, e] of ended) if (now.has(id) && e.at < start - 1000) ended.delete(id);
    return [...items.map(i => ended.get(i.id)?.item ?? i), ...[...ended].filter(([id]) => !now.has(id)).map(([, e]) => e.item)];
  },
  pause: (cfg, id) => rpc(cfg, 'pause', id),
  // aria2 no reanuda una descarga fallida: se vuelve a pedir en la misma carpeta y continúa lo que hubiera.
  async resume(cfg, id) {
    const old = live?.ended.get(id)?.item ?? live?.seen.get(id), { url, dir } = old?.[FROM] ?? {};
    if (old?.state !== 'error' || !url) return rpc(cfg, 'unpause', id);
    await rpc(cfg, 'addUri', [url], dir ? { dir } : {});
    await aria2.remove(cfg, id);
  },
  // Un torrent tarda en pararse (avisa a sus rastreadores) y hasta entonces aria2 no deja borrar su entrada.
  async remove(cfg, id) {
    const order = m => rpc(cfg, m, id).then(() => true, e => { if (!e.expected) throw e; return false; });
    live?.removed.add(id); live?.ended.delete(id);
    await order('remove');
    for (let i = 0; i < 12; i++) {
      if (await order('removeDownloadResult') || !await order('tellStatus')) return;
      if (i === 6) await order('forceRemove');
      await sleep(250);
    }
  },
  async add(cfg, url) {
    await watch(cfg); // una descarga pequeña puede acabar antes de la siguiente consulta
    return rpc(cfg, 'addUri', [url]);
  },
};
