import { call, ProviderError } from './http.js';

// API web de qBittorrent 5.x (con respaldo para los nombres de 4.x).
let session = { key: '', cookie: '' };

async function login(cfg) {
  const origin = new URL(cfg.url).origin;
  const r = await call(origin + '/api/v2/auth/login', {
    method: 'POST', headers: { Referer: origin }, body: new URLSearchParams({ username: cfg.user, password: cfg.password }),
  });
  const cookie = r.headers.getSetCookie()[0]?.split(';')[0]; // SID o QBT_SID_<puerto>, según versión
  if (!r.ok || !cookie) throw new ProviderError(r.status === 403 ? 'qBittorrent bloqueó el acceso por intentos fallidos' : 'Usuario o contraseña de qBittorrent incorrectos');
  session = { key: JSON.stringify(cfg), cookie };
}

async function api(cfg, path, body, retry = true) {
  const origin = new URL(cfg.url).origin;
  if (cfg.user && session.key !== JSON.stringify(cfg)) await login(cfg);
  const r = await call(`${origin}/api/v2/${path}`, {
    method: body ? 'POST' : 'GET', body, headers: { Referer: origin, ...(cfg.user && { Cookie: session.cookie }) },
  });
  if (r.status === 403 && cfg.user && retry) { session.key = ''; return api(cfg, path, body, false); }
  if (r.status === 403) throw new ProviderError('qBittorrent pide usuario y contraseña');
  return r;
}

const form = o => new URLSearchParams(o);
async function command(cfg, v5, v4, hash) {
  let r = await api(cfg, 'torrents/' + v5, form({ hashes: hash }));
  if (r.status === 404) r = await api(cfg, 'torrents/' + v4, form({ hashes: hash }));
  if (!r.ok) throw new ProviderError('qBittorrent rechazó la orden');
}

const stateOf = t => {
  if (/error|missing/i.test(t.state)) return 'error';
  if (t.progress >= 1) return 'done';
  if (/^(paused|stopped)/.test(t.state)) return 'paused';
  return /^queued/.test(t.state) ? 'queued' : 'active';
};

export const qbittorrent = {
  async list(cfg) {
    const r = await api(cfg, 'torrents/info');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).map(t => ({
      id: t.hash, name: t.name, total: t.size, done: Math.round(t.size * t.progress), speed: t.dlspeed, state: stateOf(t),
    }));
  },
  pause: (cfg, id) => command(cfg, 'stop', 'pause', id),
  resume: (cfg, id) => command(cfg, 'start', 'resume', id),
  async remove(cfg, id) {
    const r = await api(cfg, 'torrents/delete', form({ hashes: id, deleteFiles: 'false' }));
    if (!r.ok) throw new ProviderError('qBittorrent rechazó la orden');
  },
  async add(cfg, url) {
    const body = new FormData();
    body.set('urls', url);
    const r = await api(cfg, 'torrents/add', body);
    if (!r.ok) throw new ProviderError('qBittorrent no aceptó el enlace');
  },
};
