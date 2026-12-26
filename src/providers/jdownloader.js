import { call, ProviderError } from './http.js';

// API local de JDownloader 2 (Ajustes avanzados → RemoteAPI: Deprecated Api). Sin pasar por my.jdownloader.org.
async function api(cfg, path, ...params) {
  const q = params.map(p => encodeURIComponent(JSON.stringify(p))).join('&');
  const r = await call(`${new URL(cfg.url).origin}/${path}${q && '?' + q}`);
  if (!r.ok) throw new ProviderError(`JDownloader rechazó la orden (HTTP ${r.status})`);
  const text = await r.text();
  if (!text) return null;
  const j = JSON.parse(text);
  return j && typeof j === 'object' && 'data' in j ? j.data : j;
}

const uuid = id => { if (!/^\d+$/.test(id)) throw new ProviderError('Identificador no válido'); return Number(id); };

export const jdownloader = {
  async list(cfg) {
    const links = await api(cfg, 'downloadsV2/queryLinks', {
      bytesLoaded: true, bytesTotal: true, enabled: true, eta: true, finished: true, running: true, speed: true, status: true, maxResults: -1, startAt: 0,
    });
    // JDownloader omite los campos falsos: una descarga en pausa llega sin «enabled».
    return (links ?? []).map(l => ({
      id: String(l.uuid), name: l.name, total: l.bytesTotal > 0 ? l.bytesTotal : null, done: l.bytesLoaded ?? 0, speed: l.speed ?? 0,
      state: l.finished ? 'done' : l.running ? 'active' : l.enabled ? 'queued' : 'paused', note: l.status ?? '',
    }));
  },
  pause: (cfg, id) => api(cfg, 'downloadsV2/setEnabled', false, [uuid(id)], []),
  async resume(cfg, id) {
    await api(cfg, 'downloadsV2/setEnabled', true, [uuid(id)], []);
    await api(cfg, 'downloadcontroller/start');
  },
  remove: (cfg, id) => api(cfg, 'downloadsV2/removeLinks', [uuid(id)], []),
  add: (cfg, url) => api(cfg, 'linkgrabberv2/addLinks', { links: url, autostart: true }),
};
