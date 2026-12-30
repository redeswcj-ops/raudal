// Orden y grupos de la lista. Lo usan la ventana y el mando (web/public/mando/orden.js es una copia).
export const LIVE = ['active', 'joining', 'verifying', 'scanning'];
const STATES = ['En curso', 'En cola', 'Pausadas', 'Con error', 'Completadas'];
const KINDS = ['Video', 'Música', 'Imágenes', 'Documentos', 'Comprimidos', 'Programas', 'Otros'];
const DATES = ['Hoy', 'Ayer', 'Últimos 7 días', 'Últimos 30 días', 'Antes', 'Sin fecha'];
const NOWHERE = 'Sin sitio';

const stateOf = d => STATES[LIVE.includes(d.state) ? 0 : { queued: 1, paused: 2, error: 3, done: 4 }[d.state] ?? 1];
function dateOf(d, now) {
  if (!d.createdAt) return 'Sin fecha';
  const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime(); // así cuenta bien los días de 23 y 25 horas
  return DATES[[0, 1, 6, 29].findIndex(n => d.createdAt >= day(n))] ?? 'Antes';
}
export function siteOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

/**
 * Reparte la lista, que llega con lo más reciente primero, en grupos: [{ key, items }].
 * La clave es también el título: un texto por traducir o el nombre del sitio.
 */
export function organize(list, { group, sort }, lang, now = new Date()) {
  const names = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  const sorted = sort === 'old' ? [...list].reverse()
    : sort === 'name' ? [...list].sort((a, b) => names.compare(a.name || a.url || '', b.name || b.url || ''))
    : sort === 'size' ? [...list].sort((a, b) => (b.total ?? -1) - (a.total ?? -1)) : list;
  const of = { state: stateOf, kind: d => KINDS.includes(d.category) ? d.category : 'Otros', date: d => dateOf(d, now), site: d => d.site ?? (siteOf(d.url) || NOWHERE) }[group];
  if (!of) return [{ key: '', items: sorted }];
  const found = new Map();
  for (const d of sorted) { const k = of(d); if (found.has(k)) found.get(k).push(d); else found.set(k, [d]); }
  const order = { state: STATES, kind: KINDS, date: sort === 'old' ? [...DATES.slice(0, 5).reverse(), 'Sin fecha'] : DATES }[group]
    ?? [...found.keys()].filter(k => k !== NOWHERE).sort(names.compare).concat(NOWHERE);
  return order.filter(k => found.has(k)).map(key => ({ key, items: found.get(key) }));
}

/** Lo elegido se recuerda en este navegador. Por defecto, por estado: lo que está bajando queda arriba. */
export function choice(name, valid) {
  const read = () => { try { return JSON.parse(localStorage.getItem(name)) ?? {}; } catch { return {}; } };
  const saved = read(), pick = k => valid[k].includes(saved[k]) ? saved[k] : valid[k][0];
  const c = { group: pick('group'), sort: pick('sort'), closed: new Set(Array.isArray(saved.closed) ? saved.closed : []) };
  c.save = () => { try { localStorage.setItem(name, JSON.stringify({ group: c.group, sort: c.sort, closed: [...c.closed] })); } catch { /* sin sitio para guardar: vale hasta cerrar */ } };
  return c;
}
