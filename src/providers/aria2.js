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

export const aria2 = {
  async list(cfg) {
    const all = await Promise.all([rpc(cfg, 'tellActive'), rpc(cfg, 'tellWaiting', 0, 500), rpc(cfg, 'tellStopped', 0, 500)]);
    return all.flat().filter(t => t.status !== 'removed').map(t => ({
      id: t.gid, name: t.bittorrent?.info?.name ?? (t.files?.[0]?.path || t.files?.[0]?.uris?.[0]?.uri || t.gid).split(/[\\/]/).pop(),
      total: +t.totalLength || null, done: +t.completedLength, speed: +t.downloadSpeed, state: STATES[t.status] ?? 'queued', note: t.errorMessage ?? '',
    }));
  },
  pause: (cfg, id) => rpc(cfg, 'pause', id),
  resume: (cfg, id) => rpc(cfg, 'unpause', id),
  remove: (cfg, id) => rpc(cfg, 'remove', id).catch(() => {}).then(() => rpc(cfg, 'removeDownloadResult', id).catch(() => {})),
  add: (cfg, url) => rpc(cfg, 'addUri', [url]),
};
