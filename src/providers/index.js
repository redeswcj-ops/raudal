import { qbittorrent } from './qbittorrent.js';
import { jdownloader } from './jdownloader.js';
import { aria2 } from './aria2.js';
import { categoryOf } from '../util.js';

const impl = { qbittorrent, jdownloader, aria2 };
export const NAMES = { qbittorrent: 'qBittorrent', jdownloader: 'JDownloader 2', aria2: 'aria2 / Motrix' };

/** Consulta los gestores externos y guarda la última foto de cada uno. */
export class Providers {
  state = Object.fromEntries(Object.keys(impl).map(id => [id, { id, name: NAMES[id], enabled: false, online: false, items: [] }]));
  #busy = false;
  constructor(settings) { this.settings = settings; }

  async refresh() {
    if (this.#busy) return;
    this.#busy = true;
    await Promise.all(Object.keys(impl).map(async id => {
      const cfg = this.settings.providers[id], s = this.state[id];
      s.enabled = cfg.enabled;
      if (!cfg.enabled) impl[id].stop?.();
      if (!cfg.enabled) return Object.assign(s, { online: false, error: null, items: [] });
      try { Object.assign(s, { items: (await impl[id].list(cfg)).map(d => ({ ...d, category: categoryOf(d.name ?? '') })), online: true, error: null }); }
      catch (e) { Object.assign(s, { online: false, items: [], error: e.expected ? e.message : 'No responde. Comprueba que esté abierto y con su API activada.' }); }
    }));
    this.#busy = false;
  }

  /** Búsqueda de archivos con JDownloader; null si no está conectado. */
  async find(url, signal) {
    if (!this.settings.providers.jdownloader.enabled) return null;
    await this.refresh();
    return this.state.jdownloader.online ? jdownloader.find(this.settings.providers.jdownloader, url, { signal }) : null;
  }
  /** Baja los elegidos y quita del capturador los demás. */
  async settle(take, drop) {
    const cfg = this.settings.providers.jdownloader;
    await jdownloader.drop(cfg, drop);
    if (take.length) { await jdownloader.take(cfg, take); await this.refresh(); }
  }

  close() { for (const p of Object.values(impl)) p.stop?.(); }

  async act(id, action, arg) {
    const cfg = this.settings.providers[id];
    if (!cfg?.enabled || !['pause', 'resume', 'remove', 'add'].includes(action)) throw new Error('Gestor no conectado');
    await impl[id][action](cfg, String(arg));
    await this.refresh();
  }
}
