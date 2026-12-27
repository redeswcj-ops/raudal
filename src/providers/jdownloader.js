import { setTimeout as sleep } from 'node:timers/promises';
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

  /** Archivos que JDownloader encuentra en una página. Los deja en su capturador, sin empezar, hasta que se use take o drop. */
  async find(cfg, url, { signal, waitMs = 60000 } = {}) {
    const { id } = await api(cfg, 'linkgrabberv2/addLinks', { links: url, autostart: false, deepDecrypt: true, assignJobID: true }) ?? {};
    if (!id) throw new ProviderError('JDownloader rechazó la orden');
    const until = Date.now() + waitMs;
    const query = () => api(cfg, 'linkgrabberv2/queryLinks', { jobUUIDs: [id], url: true, host: true, bytesTotal: true, availability: true, maxResults: -1, startAt: 0 });
    const stop = async () => { await api(cfg, 'linkgrabberv2/abort', id); await sleep(500); }; // lo que tenía a medias aún tarda un instante en aparecer
    try {
      let quiet = 0;
      while (quiet < 2 && Date.now() < until) {
        await sleep(500, undefined, { signal });
        const job = (await api(cfg, 'linkgrabberv2/queryLinkCrawlerJobs', { jobIds: [id], collectorInfo: true }))?.[0];
        quiet = job?.crawling || job?.checking ? 0 : quiet + 1; // entre buscar y comprobar hay un instante en que parece parado
      }
      if (quiet < 2) await stop();
    } catch (e) {
      await stop().then(query).then(l => this.drop(cfg, (l ?? []).map(x => String(x.uuid)))).catch(() => {});
      throw e;
    }
    const all = await query() ?? [], gone = all.filter(l => l.availability === 'OFFLINE');
    if (gone.length) await this.drop(cfg, gone.map(l => String(l.uuid)));
    return all.filter(l => !gone.includes(l)).map(l => ({ jd: String(l.uuid), url: l.url ?? '', name: l.name, total: l.bytesTotal > 0 ? l.bytesTotal : null }));
  },
  async take(cfg, ids) {
    await api(cfg, 'linkgrabberv2/moveToDownloadlist', ids.map(uuid), []);
    await api(cfg, 'downloadcontroller/start');
  },
  async drop(cfg, ids) { if (ids.length) await api(cfg, 'linkgrabberv2/removeLinks', ids.map(uuid), []); },
};
