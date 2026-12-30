import { t, setLang, lang, LANGS } from './i18n.js';
import { svg } from './qr.js';
import { icon } from './iconos.js';
import { LIVE, organize, choice } from './orden.js';

const $ = id => document.getElementById(id);
let S = { downloads: [], providers: [], settings: {} }, filter = 'all', source = 'own';
const rows = new Map();

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
}
async function post(path, body = {}) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { code: j.code });
  return j;
}
let toastTimer;
const note = $('toast');
function toast(m) {
  // Con un cuadro abierto, lo que queda detrás ni se ve bien ni lo leen los lectores de pantalla.
  const at = $('dlg').open ? $('dlg') : document.body;
  if (note.parentNode !== at) { note.textContent = ''; at.append(note); }
  setTimeout(() => { note.textContent = t(m); note.classList.add('on'); }, 30);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => note.classList.remove('on'), 6000);
}
const run = f => async (...a) => { try { await f(...a); } catch (e) { toast(e.message); } };
const act = (path, body) => run(() => post(path, body));

const size = n => { if (n == null) return '?'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toLocaleString(lang(), { maximumFractionDigits: i > 1 ? 1 : 0 }) + ' ' + u[i]; };
const time = s => s < 60 ? Math.ceil(s) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round(s % 3600 / 60) + ' min';

const FILTERS = [['all', 'Todas'], ['active', 'En curso'], ['queued', 'En cola'], ['paused', 'Pausadas'], ['error', 'Con error'], ['done', 'Completadas'],
  ...['Video', 'Música', 'Imágenes', 'Documentos', 'Comprimidos', 'Programas', 'Otros'].map(c => ['c:' + c, c])];
const match = (d, f) => f === 'all' || (f.startsWith('c:') ? d.category === f.slice(2) : f === 'active' ? LIVE.includes(d.state) : d.state === f);
const items = () => source === 'own' ? S.downloads : S.providers.find(p => p.id === source)?.items ?? [];

function describe(d, own) {
  const pct = d.percent ?? (d.total ? d.done / d.total * 100 : null);
  const prog = d.total ? t('{0} de {1} ({2} %)', size(d.done), size(d.total), Math.floor(pct)) : size(d.done) + (pct != null ? ` (${Math.floor(pct)} %)` : '');
  if (d.awaiting) return t('Esperando el enlace nuevo: vuelve a pulsar la descarga en tu navegador');
  switch (d.state) {
    case 'active': {
      const eta = d.total && d.speed > 0 ? ', ' + t('faltan {0}', time((d.total - d.done) / d.speed)) : '';
      return `${prog}, ${size(d.speed)}/s${eta}${own && d.active ? ', ' + t(d.active === 1 ? '{0} conexión' : '{0} conexiones', d.active) : ''}`;
    }
    case 'joining': return t(d.tool != null ? 'Descargando FFmpeg para unir el vídeo ({0} %)' : 'Uniendo vídeo y audio', d.tool);
    case 'verifying': return t('Comprobando la suma de verificación');
    case 'scanning': return t('Analizando con el antivirus');
    case 'done': return unpacked(d) ?? size(d.total) + (d.verified ? ', ' + t('suma verificada') : '') + (d.scan === 'clean' ? ', ' + t('sin virus') : d.scan === 'failed' ? ', ' + t('el antivirus no pudo analizarlo') : '') + (d.finishedAt ? ', ' + new Date(d.finishedAt).toLocaleString(lang()) + (d.unpack?.path ? ', ' + t('descomprimido en «{0}»', d.unpack.path.split(/[\\/]/).pop()) : '') : '');
    case 'error': return t(d.error || d.note || 'Error');
    case 'paused': return t('En pausa') + ', ' + prog + (own && d.done > 0 && d.resumable === false ? '. ' + t('El servidor no permite reanudar: empezará de nuevo') : '');
    default: {
      if (d.retryAt) return `${t(d.error)} ${t('Se reintentará solo a las {0}.', new Date(d.retryAt).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' }))}` + (d.done ? ' ' + prog : '');
      if (!own) return t('En cola') + (d.note ? ', ' + d.note : '') + (d.done ? ', ' + prog : ''); // La cuota y las colas son solo de nuestro motor.
      const q = S.settings.queues?.find(x => x.id === d.queue);
      return (S.quotaUntil ? t('En espera por la cuota de descarga') : !q ? t('En cola') : q.enabled ? t('Cola «{0}», de {1} a {2}', t(q.name), q.start, q.stop) : t('Cola «{0}», con el horario desactivado', t(q.name))) + (d.done ? ', ' + prog : '');
    }
  }
}
/** Lo que se cuenta de un comprimido mientras se abre o si no se pudo abrir. */
function unpacked({ unpack: u }) {
  if (u?.state === 'queued') return t('En espera para descomprimir');
  if (u?.state === 'running') return t('Descomprimiendo') + (u.percent == null ? '' : ` (${u.percent} %)`);
  if (u?.state === 'error') return t('No se pudo descomprimir: {0}', t(u.error));
}
function actions(d, own) {
  const b = (label, f) => h('button', { textContent: t(label), onclick: f });
  if (!own) {
    const p = (label, a) => b(label, act(`providers/${source}/${a}`, { arg: d.id }));
    return [d.state === 'done' ? null : ['paused', 'error'].includes(d.state) ? p('Reanudar', 'resume') : p('Pausar', 'pause'),
      b('Quitar', run(async () => { if (confirm(t('¿Quitar «{0}» de la lista? El archivo no se borra.', d.name))) await post(`providers/${source}/remove`, { arg: d.id }); }))];
  }
  const p = (label, a) => b(label, act(`downloads/${d.id}/${a}`));
  const out = [];
  if (d.state === 'done') {
    const u = d.unpack?.state;
    if (u === 'done') out.push(p('Ver archivos', 'extracted'));
    else if (['queued', 'running'].includes(u)) out.push(p('Cancelar', 'extract-skip'));
    else if (d.archive) out.push(u === 'error' && d.unpack.code === 'password' ? b('Escribir contraseña', () => archivePassword(d)) : p('Descomprimir', 'extract'));
    if (!d.unpack?.deleted) out.push(u === 'done' ? null : p('Abrir', 'open'), p('Carpeta', 'folder'));
  }
  if (LIVE.includes(d.state)) out.push(p('Pausar', 'pause'));
  if (d.state === 'queued') out.push(d.retryAt ? p('Reintentar ya', 'resume') : null, p('Pausar', 'pause'));
  if (d.state === 'paused') out.push(p('Reanudar', 'resume'));
  if (d.state === 'error' && d.errorCode === 'check') out.push(inBrowser(d.url)); // reintentar daría lo mismo
  else if (d.state === 'error' && d.errorCode !== 'virus') out.push(['checksum', 'changed'].includes(d.errorCode) ? p('Reiniciar', 'restart') : p('Reintentar', 'resume'));
  if (['paused', 'error'].includes(d.state) && ['http', 'video'].includes(d.kind) && d.errorCode !== 'virus') out.push(b('Renovar enlace', () => renew(d)));
  if (d.state === 'error' && d.errorCode === 'page' && !d.done) out.push(b('Buscar archivos', run(async () => { toast('Buscando archivos en la página'); fromPage(await searchPage(d.url), d.url, {}, () => post(`downloads/${d.id}/remove`)); })));
  if (d.state === 'error' || d.retryAt) out.push(b('Copiar informe', () => copyReport(`downloads/${d.id}/report`)));
  out.push(b('Quitar', () => removeDlg(d)));
  return out;
}

const kept = () => t(S.sealed ? 'Se guardan cifradas en este equipo y no salen de él.' : 'Se guardan sin cifrar en este equipo y no salen de él.');
function archivePassword(d) {
  dialog('Contraseña del archivo', [h('p', { textContent: t('Escribe la contraseña de «{0}». Suele estar en la página de donde lo bajaste.', d.name) }),
    field('Contraseña', 'pw', { required: true, maxLength: 200, autocomplete: 'off', spellcheck: false, autocapitalize: 'off' }),
    check('Guardarla y probarla con otros archivos', 'keep', true), h('p', { className: 'hint', textContent: kept() })],
  'Descomprimir', f => post(`downloads/${d.id}/extract`, { password: f.pw.value, remember: f.keep.checked }));
}
const inBrowser = url => h('a', { className: 'button', href: url, target: '_blank', rel: 'noreferrer', textContent: t('Abrir en el navegador') });
const copyReport = run(async p => {
  const { text } = await post(p);
  try { await navigator.clipboard.writeText(text); } catch {
    dialog('Copiar informe', [field('Selecciona el texto y cópialo', 'text', { rows: 14, value: text, readOnly: true })], 'Aceptar', () => {});
    return $('dlg').querySelector('textarea').select();
  }
  toast(t('Informe copiado. Pégalo donde quieras enviarlo.'));
});

/** Reutiliza los botones entre repintados: si se rehacen, quien usa el teclado pierde su sitio. */
function buttons(box, list) {
  const old = new Map([...box.children].map(e => [e.dataset.k, e]));
  let prev = null;
  for (const { k, text, note, pressed, title = '', sign, go } of list) {
    const e = old.get(k) ?? h('button', { 'data-k': k }, icon(sign), h('span'), ' ', h('small'));
    old.delete(k);
    set(e.querySelector('span'), text); set(e.querySelector('small'), String(note));
    e.setAttribute('aria-pressed', pressed);
    if (e.title !== title) e.title = title;
    e.onclick = go;
    const want = prev ? prev.nextSibling : box.firstChild;
    if (want !== e) box.insertBefore(e, want);
    prev = e;
  }
  for (const e of old.values()) e.remove();
}
const set = (e, text) => { if (e.textContent !== text) e.textContent = text; };
/** Rellena un aviso solo cuando cambia y lo lee en voz alta. */
function banner(id, sig, make) {
  const box = $(id);
  box.hidden = !sig;
  sig = sig ? sig + lang() : '';
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  if (!sig) return;
  if (make) box.replaceChildren(...[make()].flat());
  say(box.firstChild.textContent);
}

// Lo que oye quien usa un lector de pantalla. Varios avisos juntos se leen de una vez.
let saying = [], sayTimer;
function say(text) {
  saying.push(text);
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $('say').textContent = saying.join('. '); saying = []; }, 300);
}
function announce(old, now) {
  const ended = now.filter(d => ['done', 'error'].includes(d.state) && old.has(d.id) && old.get(d.id).state !== d.state);
  const done = ended.filter(d => d.state === 'done'), bad = ended.filter(d => d.state === 'error');
  if (ended.length > 3) return say([done.length && t('{0} descargas completadas', done.length), bad.length && t('{0} descargas con error', bad.length)].filter(Boolean).join(', '));
  for (const d of done) say(t('Completada: {0}', d.name || d.url));
  for (const d of now) if (old.has(d.id) && d.unpack && old.get(d.id).unpack?.state !== d.unpack.state) {
    if (d.unpack.state === 'done') say(t('Descomprimido: {0}', d.name)); else if (d.unpack.state === 'error') say(`${d.name}. ${unpacked(d)}`);
  }
  for (const d of bad) say(t('Error en {0}: {1}', d.name || d.url, t(d.error || 'Error')));
}

const PAGE = 200; // con miles de filas el navegador se atasca: el resto se pide con un botón
let shown = PAGE, view = '';
const order = choice('lista', Object.fromEntries(['group', 'sort'].map(k => [k, [...$(k).options].map(o => o.value)])));
function render() {
  const all = items(), own = source === 'own', q = $('search').value.trim().toLowerCase();
  const count = {};
  for (const d of S.downloads) { const a = LIVE.includes(d.state) ? 'active' : d.state; count[a] = (count[a] ?? 0) + 1; count['c:' + d.category] = (count['c:' + d.category] ?? 0) + 1; }
  count.all = S.downloads.length;
  buttons($('filters'), FILTERS.filter(([k]) => !k.startsWith('c:') || count[k] || filter === k).map(([k, label]) => ({ k, text: t(label), note: count[k] || '', sign: k.replace('c:', ''), pressed: own && filter === k, go: () => { source = 'own'; filter = k; render(); } })));
  buttons($('sources'), S.providers.map(p => ({ k: p.id, text: p.name, note: !p.enabled ? t('conectar') : p.online ? p.items.length : t('sin conexión'), title: t(p.error || ''), sign: 'manager', pressed: source === p.id, go: () => p.enabled ? (source = p.id, render()) : settings(p.id) })));

  const now = source + filter + q + order.group + order.sort;
  if (view !== now) { view = now; shown = PAGE; $('list').scrollTop = 0; }
  set($('view'), own ? t(FILTERS.find(([k]) => k === filter)[1]) : S.providers.find(p => p.id === source)?.name ?? '');
  const found = all.filter(d => (!own || match(d, filter)) && (!q || (d.name || d.url || '').toLowerCase().includes(q))).reverse();
  const groups = organize(found, order, lang()), show = []; // cabeceras y filas, en el orden en que se ven
  const plain = order.group === 'none' || own && (order.group === 'state' && filter !== 'all' && !filter.startsWith('c:') || order.group === 'kind' && filter.startsWith('c:')); // el título ya lo dice
  let open = 0, left = shown;
  for (const g of groups) {
    const id = order.group + ':' + g.key, closed = !plain && order.closed.has(id);
    if (!plain && (left || closed)) show.push({ head: id, closed, ...g });
    if (closed) continue;
    open += g.items.length;
    show.push(...g.items.slice(0, left));
    left = Math.max(0, left - g.items.length);
  }
  $('more').hidden = open <= shown;
  set($('moreText'), t('Se muestran {0} de {1}.', Math.min(shown, open), open));
  const seen = new Set(), around = lang() + S.quotaUntil + JSON.stringify(S.settings.queues);
  const focus = document.activeElement, focused = focus?.closest?.('#list>li'), place = focused ? [...$('list').children].indexOf(focused) : -1;
  let prev = null;
  for (const d of show) {
    const key = d.head ? 'head ' + d.head : source + d.id;
    seen.add(key);
    let r = rows.get(key);
    if (!r && d.head) rows.set(key, r = heading(d.head));
    if (!r) {
      r = { li: h('li', { className: 'row' }), name: h('div', { className: 'name' }), meta: h('div', { className: 'meta' }), acts: h('div', { className: 'acts' }), bar: h('div', { className: 'bar', role: 'progressbar' }), tile: h('div', { className: 'tile' }) };
      r.li.append(r.tile, r.name, r.acts, r.meta, r.bar);
      rows.set(key, r);
    }
    if (d.head) title(r, d);
    else if (r.d !== d || r.around !== around) { Object.assign(r, { d, around }); paint(r, d, own); }
    const want = prev ? prev.nextSibling : $('list').firstChild;
    if (want !== r.li) $('list').insertBefore(r.li, want);
    prev = r.li;
  }
  for (const [k, r] of rows) if (!seen.has(k)) { r.li.remove(); rows.delete(k); }
  // Una fila que cambia de grupo se mueve, y al moverla el navegador le quita el foco.
  if (focused?.isConnected && !focused.contains(document.activeElement)) (focus.isConnected ? focus : focused.querySelector('button'))?.focus({ preventScroll: true });
  // Al quitar la fila en la que estaba el teclado, sigue en la que ocupa su lugar.
  if (focused && !focused.isConnected) ($('list').children[Math.min(place, $('list').children.length - 1)]?.querySelector('button') ?? $('add')).focus();

  const prov = S.providers.find(p => p.id === source);
  $('empty').hidden = found.length > 0;
  set($('emptyText'), found.length ? '' : prov && !prov.online ? `${prov.name}: ${t(prov.error ?? 'sin conexión')}` : S.downloads.length || !own ? t('Nada que mostrar aquí.') : t('Pega un enlace con «Añadir enlaces» o instala la extensión para capturar las descargas del navegador.'));
  let speed = 0;
  for (const list of [S.downloads, ...S.providers.map(p => p.items)]) for (const d of list) if (d.state === 'active') speed += d.speed;
  set($('total'), t('Velocidad total: {0}', size(speed) + '/s'));
  document.title = (S.inbox ? `(${S.inbox}) ` : '') + (speed > 0 ? `${size(speed)}/s, Raudal` : 'Raudal');
  if (document.activeElement !== $('limit')) $('limit').value = (S.settings.limit ?? 0) / 1024;
  banner('inbox', S.inbox && String(S.inbox), () => [h('span', { textContent: t('Enlaces capturados: {0}', S.inbox) }),
    h('span', { className: 'acts' }, h('button', { textContent: t(S.inbox > 1 ? 'Elegir cuáles bajar' : 'Ver el enlace'), onclick: run(async () => { const { links } = await post('inbox'); links.length === 1 ? add(links[0].url) : pick(links); }) }), h('button', { textContent: t('Descartar'), onclick: act('inbox') }))]);
  banner('pair', S.pairing, () => {
    const answer = allow => act('pair', { allow, origin: S.pairing });
    return [h('span', { textContent: t('Una extensión del navegador quiere enviar descargas a esta aplicación. Permítelo solo si acabas de instalarla.') }),
      h('span', { className: 'acts' }, h('button', { textContent: t('Permitir'), onclick: answer(true) }), h('button', { textContent: t('Rechazar'), onclick: answer(false) }))];
  });
  banner('quota', source === 'own' && S.quotaUntil && String(S.quotaUntil), () => t('Cuota de {0} agotada. Las descargas siguen el {1}.', size(S.settings.quota.mb * 1048576), new Date(S.quotaUntil).toLocaleString(lang())));
  const offers = S.downloads.filter(d => d.unpack?.state === 'offer');
  banner('offer', offers.map(d => d.id).join(), () => [h('span', { textContent: offers.length > 1 ? t('{0} archivos comprimidos ya están descargados. ¿Descomprimirlos?', offers.length) : t('«{0}» ya está descargado. ¿Descomprimirlo?', offers[0].name) }),
    h('span', { className: 'acts' }, h('button', { textContent: t(offers.length > 1 ? 'Descomprimir todos' : 'Descomprimir'), onclick: act('downloads/all/extract') }), h('button', { textContent: t('Ahora no'), onclick: act('downloads/all/extract-skip') }))]);
  banner('lost', S.lost && 'sí');
  banner('warning', S.warning, () => t('No se pudo guardar la lista de descargas: {0}', t(S.warning)));
  updateBanner(S.update);
  if ($('linked')) set($('linked'), linkedText());
  if ($('remoteState')) set($('remoteState'), remoteState());
  if (S.grabbing && $('dlg').open && $('crawl')) set($('crawl'), S.grabbing.jd ? t('Buscando con JDownloader. Puede tardar un minuto.') : t('{0} páginas revisadas, {1} enlaces', S.grabbing.pages, S.grabbing.links ?? 0));
}
/** Título de un grupo: dice cuántas hay y las muestra u oculta. */
function heading(id) {
  const r = { name: h('span'), info: h('small') };
  r.button = h('button', { onclick: () => { order.closed.delete(id) || order.closed.add(id); order.save(); render(); } }, icon('fold'), r.name, ' ', r.info);
  r.li = h('li', { className: 'head' }, h('h3', {}, r.button));
  return r;
}
function title(r, g) {
  const total = g.items.reduce((n, d) => n + (d.total ?? 0), 0);
  set(r.name, t(g.key));
  set(r.info, g.items.length + (total ? ` (${size(total)})` : ''));
  r.button.setAttribute('aria-expanded', !g.closed);
}
function paint(r, d, own) {
  const name = d.name || d.url || '';
  set(r.name, name);
  if (r.name.title !== name) r.name.title = name;
  set(r.meta, describe(d, own));
  r.meta.classList.toggle('bad', d.state === 'error' || !!d.retryAt || d.unpack?.state === 'error');
  r.li.classList.toggle('done', d.state === 'done' && d.unpack?.state !== 'running');
  r.li.classList.toggle('paused', d.state === 'paused');
  r.li.classList.toggle('failed', d.state === 'error');
  const kind = d.category ?? 'Otros';
  if (r.tile.dataset.kind !== kind) { r.tile.dataset.kind = kind; r.tile.replaceChildren(icon(kind)); }
  const sig = d.state + d.errorCode + !!d.retryAt + d.archive + d.unpack?.state + d.unpack?.deleted + lang();
  if (r.sig !== sig) {
    r.sig = sig;
    const had = r.acts.contains(document.activeElement);
    r.acts.replaceChildren(...actions(d, own).filter(Boolean));
    if (had) r.acts.firstChild?.focus(); // «Pausar» pasa a ser «Reanudar» sin sacar de la fila a quien usa el teclado
    r.label = null;
  }
  if (r.label !== name) { r.label = name; for (const b of r.acts.children) b.setAttribute('aria-label', `${b.textContent}: ${name}`); r.bar.setAttribute('aria-label', name); }
  const open = d.unpack?.state === 'running' ? d.unpack.percent ?? 0 : null, pct = open ?? d.percent ?? (d.total ? d.done / d.total * 100 : null);
  if (pct == null) r.bar.removeAttribute('aria-valuenow'); else r.bar.setAttribute('aria-valuenow', Math.floor(pct));
  const segs = open != null ? [[0, open / 100, 1, 0]] : d.state === 'done' ? [] : d.segments?.length ? d.segments : [[0, (pct ?? 0) / 100, 1, 0]];
  while (r.bar.children.length > segs.length) r.bar.lastChild.remove();
  segs.forEach(([a, b, , live], i) => {
    const e = r.bar.children[i] ?? r.bar.appendChild(h('i'));
    e.className = live ? 'live' : ''; e.style.left = a * 100 + '%'; e.style.width = (b - a) * 100 + '%';
  });
}

function updateBanner(u) {
  const box = $('update'), sig = JSON.stringify([u, lang()]);
  box.hidden = !u;
  if (!u || box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const had = box.contains(document.activeElement);
  const text = u.status === 'downloading' ? t('Bajando Raudal {0}: {1} %', u.version, u.percent)
    : u.status === 'installing' ? t('Instalando Raudal {0}. La ventana se recarga al terminar y las descargas siguen donde estaban.', u.version)
    : u.error ? t('No se pudo actualizar: {0}', t(u.error)) : t('Hay una versión nueva: Raudal {0}.', u.version);
  if (box.dataset.said !== u.status + u.error) { box.dataset.said = u.status + u.error; say(text); } // el porcentaje no se lee cada vez
  box.replaceChildren(text, u.status ? '' : h('span', { className: 'acts' }, h('a', { href: u.page, target: '_blank', rel: 'noreferrer', textContent: t('Ver los cambios') }),
    u.installable ? h('button', { textContent: t(u.error ? 'Reintentar' : 'Actualizar'), onclick: act('update/install') }) : null));
  if (had) (box.querySelector('button') ?? $('add')).focus();
}

// Diálogos
function dialog(title, body, okText, onOk, onCancel) {
  const form = h('form', { method: 'dialog' }, h('h2', { id: 'dlgTitle', textContent: t(title) }), ...body.filter(x => x != null), h('p', { className: 'fail', role: 'alert' }),
    h('div', { className: 'end' }, h('button', { type: 'button', textContent: t('Cancelar'), onclick: () => $('dlg').close() }), h('button', { className: 'primary', textContent: t(okText) })));
  const ok = form.querySelector('.primary'), fail = form.querySelector('.fail');
  form.onsubmit = async e => {
    e.preventDefault(); ok.disabled = true; fail.textContent = '';
    try { if (await onOk(form.elements) !== false) $('dlg').close(); } catch (x) { fail.textContent = t(x.message); }
    ok.disabled = false;
    if (fail.textContent) ok.focus(); // al desactivarlo perdió el foco
  };
  $('dlg').onclose = onCancel ?? null;
  $('dlg').replaceChildren(form);
  if (!$('dlg').open) $('dlg').showModal(); else form.querySelector('input,select,textarea,button').focus();
}
const field = (label, name, props = {}, hint) => h('label', { className: 'field' }, h('span', { textContent: t(label) }), h(props.rows ? 'textarea' : 'input', { name, ...props }), hint ? h('p', { className: 'hint', textContent: t(hint) }) : null);
const check = (label, name, checked) => h('label', { className: 'check' }, h('input', { type: 'checkbox', name, checked }), t(label));
const select = (label, name, opts, value) => h('label', { className: 'field' }, h('span', { textContent: t(label) }), h('select', { name }, ...opts.map(([v, text]) => h('option', { value: v, textContent: t(text), selected: v === value }))));

/** «español», o «español (Comentarios)» si la pista trae un nombre que añade algo. */
function trackName({ lang: l, name }, ui) {
  let n = '';
  try { n = l && l !== 'und' ? new Intl.DisplayNames([ui], { type: 'language' }).of(l) : ''; } catch { n = l; }
  return !n ? name : !name || /^(stream|audio|text|track|sub\w*)?[-_ ]?\d*$/i.test(name) || [n, l].some(x => x.toLowerCase() === name.toLowerCase()) ? n : `${n} (${name})`;
}

/** Lo que se puede elegir de un vídeo antes de bajarlo. */
function videoChoice({ video: v, tool }) {
  const mbps = b => (b / 1e6).toLocaleString(lang(), { maximumFractionDigits: 1 }) + ' Mb/s', named = (x, i, all) => { const n = trackName(x, lang()); return [x.id, !n ? 'Sin nombre' : x.name && !n.includes(x.name) && all.some(y => y !== x && trackName(y, lang()) === n) ? `${n} (${x.name})` : n]; };
  const q = v.qualities.map(x => [x.id, x.height ? [`${x.height}p${x.fps > 30 ? Math.round(x.fps) : ''}${x.hdr ? ' HDR' : ''}`, x.size ? x.most ? t('hasta {0}', size(x.size)) : '≈ ' + size(x.size) : x.bandwidth ? mbps(x.bandwidth) : ''].filter(Boolean).join(', ') : x.bandwidth ? mbps(x.bandwidth) : 'Original']);
  if (v.audioOnly && q.length) q.push(['audio', 'Solo el audio']);
  return h('div', {},
    h('div', { className: 'two' }, q.length > 1 ? select('Calidad', 'vq', q, v.quality) : null, v.audios.length > 1 ? select('Audio', 'va', v.audios.map(named), v.audio) : null,
      v.subs.length ? select('Subtítulos', 'vs', [['', 'Sin subtítulos'], ...v.subs.map(named), ...(v.subs.length > 1 ? [['*', 'Todos']] : [])], '') : null),
    tool.ready ? null : h('p', { className: 'hint', textContent: tool.mb ? t('La primera vez se descarga también FFmpeg ({0} MB, de GitHub), que une el vídeo y el audio.', tool.mb) : t('Para guardar vídeo hace falta FFmpeg y no hay una versión para este equipo. Instálalo y reintenta la descarga.') }));
}

function add(text = '') {
  const info = h('p', { className: 'hint' }), choice = h('div');
  let video, page = '', asking, searching = false;
  const targets = [['own', 'Esta aplicación'], ...S.providers.filter(p => p.online).map(p => [p.id, p.name])];
  const file = h('input', { type: 'file', accept: '.txt,.ef2' });
  dialog('Añadir enlaces', [
    field('Enlaces', 'text', { rows: 5, value: text, required: true, placeholder: 'https://ejemplo.com/archivo.zip' }, 'Uno por línea. Para series usa rangos: foto[01-20].jpg'),
    info, choice,
    h('label', { className: 'field' }, h('span', { textContent: t('O carga una lista (.txt o exportación .ef2 de IDM)') }), file),
    h('div', { className: 'two' }, select('Descargar con', 'target', targets, 'own'), select('Cuándo', 'queue', [['main', 'Ahora'], ...S.settings.queues.map(q => [q.id, t('Cola «{0}»', t(q.name))])], 'main'),
      field('Nombre (opcional)', 'name'), field('Carpeta (opcional)', 'dir', { placeholder: S.settings.dir }),
      field('Conexiones', 'connections', { type: 'number', min: 1, max: 32, value: S.settings.connections }), field('Límite (KB/s)', 'limit', { type: 'number', min: 0, value: 0 }, '0 = sin límite')),
    field('Suma de verificación (opcional)', 'checksum', { placeholder: t('MD5, SHA-1, SHA-256 o SHA-512') }),
  ], 'Descargar', async f => {
    await Promise.race([asking, new Promise(r => setTimeout(r, 4000))]); // quizá se esté averiguando aún si es una página
    if (page && page === f.text.value.trim() && f.target.value === 'own' && !f.raw?.checked && !HTML.test(f.name.value)) {
      searching = true;
      const form = $('dlg').firstChild;
      try {
        info.id = 'crawl';
        const found = await searchPage(page);
        if ($('dlg').open && $('dlg').firstChild === form) { searching = false; fromPage(found, page, { queue: f.queue.value, dir: f.dir.value, connections: +f.connections.value, limit: f.limit.value * 1024 }); }
        return false;
      } finally { searching = false; info.id = ''; }
    }
    await post('downloads', { text: f.text.value, target: f.target.value, queue: f.queue.value, name: f.name.value, dir: f.dir.value, connections: +f.connections.value, limit: f.limit.value * 1024, checksum: f.checksum.value,
      video: video && { quality: f.vq?.value ?? video.quality, audio: f.va?.value ?? video.audio, subs: f.vs?.value === '*' ? video.subs.map(x => x.id) : f.vs?.value ? [f.vs.value] : [] } });
  }, () => { if (searching) post('grab/stop').catch(() => {}); });
  const ta = $('dlg').querySelector('textarea'), ok = $('dlg').querySelector('.primary');
  file.onchange = async () => { ta.value = await file.files[0].text(); };
  let asked;
  ta.onchange = () => { const u = ta.value.trim(); if (u !== asked) { asked = u; asking = ask(); } };
  ta.onpaste = () => setTimeout(() => ta.onchange()); // sin esperar a salir del campo
  const ask = async () => {
    const u = ta.value.trim();
    info.textContent = ''; choice.replaceChildren(); video = null; page = ''; ok.textContent = t('Descargar');
    const sel = $('dlg').querySelector('[name=target]'), torrent = targets.find(([id]) => ['qbittorrent', 'aria2'].includes(id));
    if (/^magnet:/i.test(u) && torrent && sel.value === 'own') sel.value = torrent[0];
    if (!/^(https?|ftp(s|es)?):\/\/\S+$/i.test(u) || /\[\d+-\d+\]/.test(u)) return;
    info.textContent = t('Consultando el archivo');
    try {
      const i = await post('probe', { url: u });
      if (ta.value.trim() !== u) return;
      if (i.video) { video = i.video; choice.replaceChildren(videoChoice(i)); info.textContent = i.name + (video.duration ? ', ' + time(video.duration) : ''); return; }
      if (/^(text\/html|application\/xhtml)/i.test(i.type ?? '')) {
        page = u; ok.textContent = t('Buscar archivos');
        info.textContent = t('Es una página web. Raudal buscará los archivos que contiene para que elijas cuáles bajar.');
        if (HTML.test(i.name)) choice.replaceChildren(check('Guardar solo la página web', 'raw', false));
        return;
      }
      info.textContent = `${i.name}, ${i.total == null ? t('tamaño desconocido') : size(i.total)}, ${t(i.resumable ? 'se puede reanudar' : 'el servidor no permite reanudar')}`;
    } catch (e) {
      if (ta.value.trim() !== u) return;
      info.textContent = t(e.message);
      if (e.code === 'check') choice.replaceChildren(h('p', {}, inBrowser(u)));
    }
  };
  ta.focus();
  if (text) ta.onchange();
}

const HTML = /\.(x|s)?html?$/i;
const searchPage = url => post('grab', { url, depth: 0 });
const TRY_JD = 'Si conectas JDownloader en Ajustes, Raudal también buscará con él.';
/** Ofrece lo encontrado en una página. Muchos servidores exigen saber de qué página viene el enlace. */
function fromPage(found, url, opts, after) {
  if (!found.links.length) throw new Error(found.by === 'off' ? t('No hay ningún archivo a la vista en esta página.') + ' ' + t(TRY_JD) : 'No hay ningún archivo a la vista en esta página. Quizá pida iniciar sesión o cree los enlaces con JavaScript: ábrela en el navegador, donde la extensión puede capturar la descarga.');
  pick(found.links, { ...opts, referrer: url }, after, found.by);
}

/** `opts`: lo que comparten las descargas elegidas; `after`: qué hacer una vez añadidas. */
function pick(links, opts = {}, after, by) {
  if (!links.length) return toast('No se encontraron enlaces');
  // Si hay algo más que imágenes, las imágenes suelen ser el adorno de la página.
  const files = links.some(l => !['Otros', 'Imágenes'].includes(l.category)), last = c => c === 'Otros' ? 2 : files && c === 'Imágenes' ? 1 : 0, first = (a, b) => last(a) - last(b);
  links = links.toSorted((a, b) => first(a.category, b.category));
  const cats = [...new Set(links.map(l => l.category))];
  const boxes = links.map(l => ({ l, box: h('input', { type: 'checkbox', checked: !last(l.category) }) }));
  const labels = boxes.map(({ l, box }) => h('label', { title: l.url }, box, l.name === 'descarga' ? l.url : l.name));
  let taken = false;
  dialog(t('{0} enlaces encontrados', links.length), [
    by === 'jdownloader' ? h('p', { className: 'hint', textContent: t('Los ha encontrado JDownloader y los bajará él, en su propia carpeta. Verás el progreso aquí.') }) : null,
    cats[0] === 'Otros' ? h('p', { className: 'hint', textContent: t('Ninguno parece un archivo. Si esperabas uno, abre la página en el navegador, donde la extensión puede capturar la descarga.') + (by === 'off' ? ' ' + t(TRY_JD) : '') }) : null,
    h('div', {}, ...cats.map(c => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: !last(c), onchange: e => boxes.forEach(b => { if (b.l.category === c) b.box.checked = e.target.checked; }) }), `${t(c)} (${links.filter(l => l.category === c).length})`))),
    h('div', { className: 'links', role: 'group', 'aria-label': t('Enlaces') }, ...labels),
  ], 'Descargar elegidos', async () => {
    const chosen = boxes.filter(b => b.box.checked).map(b => b.l);
    if (!chosen.length) throw new Error('Marca al menos un enlace');
    if (by === 'jdownloader') { await post('grab/take', { ids: chosen.map(l => l.jd) }); taken = true; }
    else await post('downloads', { ...opts, urls: chosen.map(l => l.url) });
    await after?.();
  }, () => { if (by === 'jdownloader' && !taken) post('grab/take', { ids: [] }).catch(() => {}); });
}
function renew(d) {
  dialog('Renovar enlace', [
    h('p', { textContent: t('Conserva lo ya descargado. Antes de continuar se comprueba que el enlace nuevo sea del mismo archivo.') }),
    field('Enlace nuevo', 'url', { type: 'url' }, 'Déjalo vacío para capturarlo con la extensión: vuelve a pulsar la descarga en tu navegador.'),
    d.referrer ? h('p', {}, h('a', { href: d.referrer, target: '_blank', rel: 'noreferrer', textContent: t('Abrir la página de origen') })) : null,
  ], 'Renovar', f => post(`downloads/${d.id}/${f.url.value ? 'update' : 'await'}`, { url: f.url.value }));
}
function removeDlg(d) {
  const done = d.state === 'done';
  dialog('Quitar descarga', [h('p', { textContent: done ? t('«{0}» saldrá de la lista.', d.name) : t('Se cancelará «{0}» y se borrará lo descargado hasta ahora.', d.name || d.url) }),
    done ? check('Borrar también el archivo del disco (no se puede deshacer)', 'del', false) : null], 'Quitar', f => post(`downloads/${d.id}/remove`, { deleteFile: !!f.del?.checked }));
}
const remoteState = () => !S.remote?.connected ? t('Conectando con el servicio del mando') : S.remote.phones ? t(S.remote.phones === 1 ? '{0} móvil conectado' : '{0} móviles conectados', S.remote.phones) : t('Listo. No hay ningún móvil conectado ahora.');
// Direcciones de la extensión en cada tienda. Vacía: todavía no está publicada.
const STORES = { Chrome: '', Edge: '', Firefox: '' };
const linkedText = () => S.pairing ? t('Un navegador pide permiso: cierra este cuadro y pulsa «Permitir».') : S.linked ? t('Extensión conectada.') : t('Esperando a que se conecte la extensión.');
function extension() {
  const stores = Object.entries(STORES).filter(([, url]) => url), step = text => h('li', { textContent: t(text) });
  dialog('Extensión del navegador', [
    h('p', { textContent: t('Con la extensión, lo que descargas en el navegador pasa a Raudal. Si Raudal está cerrado, descarga el navegador.') }),
    ...stores.map(([name, url]) => h('p', {}, h('a', { href: url, target: '_blank', rel: 'noreferrer', textContent: t('Instalar en {0}', name) }))),
    stores.length ? null : h('ol', {}, step('En Chrome, Edge o Brave, escribe chrome://extensions en la barra de direcciones.'), step('Activa el modo de desarrollador.'), step('Pulsa «Cargar descomprimida» y elige esta carpeta:')),
    stores.length ? null : h('p', { className: 'path', textContent: S.extensionDir }),
    stores.length ? null : h('p', {}, h('button', { type: 'button', textContent: t('Abrir la carpeta'), onclick: act('extension') })),
    h('p', { textContent: t('Después, acepta en la página que abre la extensión.') }),
    h('p', { id: 'linked', role: 'status', textContent: linkedText() }),
  ], 'Listo', () => {}, () => { if (!S.settings.guided) post('settings', { guided: true }).catch(() => {}); });
}
async function remote() {
  const { link } = await post('remote');
  const change = what => run(async () => { await post('remote/' + what); await remote(); });
  if (!link) return dialog('Mando a distancia', [
    h('p', { textContent: t('Mira, pausa y añade desde el móvil las descargas de este PC, estés donde estés. El PC tiene que estar encendido.') }),
    h('p', { className: 'hint', textContent: t('El móvil y el PC se comunican a través de un servidor de Raudal, que solo ve datos cifrados. El móvil no puede abrir archivos ni cambiar los ajustes.') }),
  ], 'Activar', async () => { await post('remote/on'); await remote(); return false; });
  const code = h('div', { className: 'qr', role: 'img', 'aria-label': t('Código QR del mando') });
  code.innerHTML = svg(link);
  dialog('Mando a distancia', [
    h('div', { className: 'remote' }, code, h('div', {},
      h('p', { textContent: t('Escanea el código con la cámara del móvil y abre el enlace. Queda vinculado para las próximas veces.') }),
      h('p', { id: 'remoteState', role: 'status', textContent: remoteState() }),
      h('p', { className: 'hint', textContent: t('No compartas este código: quien lo tenga puede manejar tus descargas. Si lo cambias, tendrás que vincular otra vez tus móviles.') }),
      h('p', { className: 'stack' }, h('button', { type: 'button', textContent: t('Copiar el enlace'), onclick: run(async () => { await navigator.clipboard.writeText(link); toast('Enlace copiado'); }) }),
        h('button', { type: 'button', textContent: t('Cambiar el código'), onclick: change('new') }), h('button', { type: 'button', textContent: t('Desactivar'), onclick: change('off') })))),
  ], 'Cerrar', () => {});
  $('dlg').querySelector('.end button').remove(); // con «Cerrar» basta
}
const group = (title, ...kids) => h('section', { className: 'group' }, h('h3', { textContent: title }), ...kids);
/** `at`: gestor sin conectar que se pulsó; los ajustes se abren en su grupo. */
function settings(at) {
  const s = S.settings, pr = s.providers;
  const queues = editor(s.queues, queueCard), logins = editor(s.logins, loginCard);
  const prov = (id, name, fields, hint) => group(name, check('Conectar', id + '_on', pr[id].enabled), field('Dirección', id + '_url', { value: pr[id].url }), ...fields, h('p', { className: 'hint', textContent: t(hint) }));
  const pass = id => field('Contraseña o clave', id + '_pw', { type: 'password', autocomplete: 'off', placeholder: pr[id].hasPassword ? t('Guardada; escribe para cambiarla') : '' });
  dialog('Ajustes', [
    group(t('General'), field('Carpeta de descargas', 'dir', { value: s.dir }), check('Ordenar en subcarpetas por tipo de archivo', 'cats', s.useCategories),
      select('Idioma', 'language', [['', 'El del sistema'], ...LANGS], s.language),
      check('Capturar los enlaces que copies en cualquier programa', 'clip', s.clipboard),
      h('p', { className: 'hint', textContent: t('Los ofrece en esta ventana para que elijas cuáles bajar. Lo demás que copies se ignora, y nada sale de tu equipo.') }),
      check('Avisar cuando haya una versión nueva', 'updates', s.checkUpdates),
      h('p', {}, h('button', { type: 'button', textContent: t('Buscar ahora'), onclick: run(async () => { const { version } = await post('update/check'); toast(version ? t('Hay una versión nueva: Raudal {0}.', version) : t('Ya tienes la última versión.')); }) }), ` Raudal ${S.version}`)),
    group(t('Descargas'), field('Conexiones por archivo', 'connections', { type: 'number', min: 1, max: 32, value: s.connections }), field('Descargas simultáneas', 'maxActive', { type: 'number', min: 1, max: 20, value: s.maxActive }),
      field('Reintentos', 'retries', { type: 'number', min: 0, max: 100, value: s.retries }), field('Proxy', 'proxy', { value: s.proxy, placeholder: 'http://servidor:puerto' }),
      select('Calidad de los vídeos si no la eliges', 'vq', [['0', 'La mejor'], ...[2160, 1440, 1080, 720, 480, 360].map(n => [String(n), t('Hasta {0}p', n)])], String(s.videoQuality)),
      h('p', { className: 'hint' }, t('El vídeo se une con FFmpeg, un programa aparte con licencia LGPL.'), ' ', h('a', { href: 'https://ffmpeg.org', target: '_blank', rel: 'noopener', textContent: 'ffmpeg.org' })),
      S.windows ? check('Analizar cada archivo con Microsoft Defender al terminar', 'av', s.antivirus === 'defender') : null,
      select('Al terminar de bajar un archivo comprimido', 'unpack', [['ask', 'Preguntar si se descomprime'], ['always', 'Descomprimirlo solo'], ['never', 'No hacer nada']], s.extract),
      h('p', { className: 'hint', textContent: t('ZIP, TAR y GZ se abren sin instalar nada. Para RAR y 7z se usa WinRAR, 7-Zip o el propio sistema.') }),
      check('Borrar el archivo comprimido después de descomprimirlo', 'unpackDel', s.extractDelete),
      check('Apagar el equipo al terminar todas las descargas (solo la próxima vez)', 'off', s.shutdownWhenDone)),
    group(t('Contraseñas de archivos comprimidos'), h('p', { className: 'hint' }, s.archivePasswords ? t('Contraseñas guardadas: {0}.', s.archivePasswords) + ' ' : '', t('Se prueban solas cuando un archivo pide contraseña.'), ' ', kept()),
      field('Añadir contraseñas, una por línea', 'pwAdd', { rows: 3, autocomplete: 'off', spellcheck: false, autocapitalize: 'off' }),
      s.archivePasswords ? check('Olvidar las guardadas', 'pwForget', false) : null),
    group(t('Cuota de descarga'), field('Máximo (MB)', 'quotaMb', { type: 'number', min: 0, value: s.quota.mb }, '0 = sin límite'), field('Cada (horas)', 'quotaHours', { type: 'number', min: 1, max: 720, value: s.quota.hours })),
    group(t('Colas con horario'), queues.box,
      h('button', { type: 'button', textContent: t('Añadir cola'), onclick: () => queues.add({ name: '', enabled: true, start: '01:00', stop: '07:00', days: [0, 1, 2, 3, 4, 5, 6], maxActive: 0, syncHours: 0 }) })),
    group(t('Sitios con contraseña'), h('p', { className: 'hint', textContent: S.sealed ? S.windows ? t('Las contraseñas se guardan cifradas con tu cuenta de Windows y solo se envían al servidor indicado.') : t('Las contraseñas se guardan cifradas con el llavero de tu sesión y solo se envían al servidor indicado.') : t('Las contraseñas se guardan sin cifrar en este equipo y solo se envían al servidor indicado.') }), logins.box,
      h('button', { type: 'button', textContent: t('Añadir sitio'), onclick: () => logins.add({ host: '', type: 'basic', user: '' }) })),
    prov('jdownloader', 'JDownloader 2', [], 'En JDownloader: Ajustes, Ajustes avanzados, busca «RemoteAPI» y activa «Deprecated Api». Reinicia JDownloader.'),
    prov('qbittorrent', 'qBittorrent', [field('Usuario', 'qbittorrent_user', { value: pr.qbittorrent.user, autocomplete: 'off' }), pass('qbittorrent')], 'En qBittorrent: Opciones, Interfaz web, activa el control remoto y define usuario y contraseña.'),
    prov('aria2', 'aria2 / Motrix', [pass('aria2')], 'Motrix usa http://127.0.0.1:16800/jsonrpc. La clave está en sus ajustes avanzados.'),
    group(t('Si algo falla'), h('p', { className: 'hint', textContent: t('El informe explica qué pasó sin incluir enlaces completos, nombres de archivos ni contraseñas.') }),
    h('p', {}, h('button', { type: 'button', textContent: t('Copiar informe'), onclick: () => copyReport('report') })),
      h('p', {}, h('button', { type: 'button', className: 'danger', textContent: t('Cerrar la aplicación y detener las descargas'), onclick: act('quit') }))),
  ], 'Guardar', f => post('settings', {
    dir: f.dir.value, useCategories: f.cats.checked, connections: f.connections.value, maxActive: f.maxActive.value, retries: f.retries.value, videoQuality: f.vq.value, proxy: f.proxy.value, shutdownWhenDone: f.off.checked,
    checkUpdates: f.updates.checked, clipboard: f.clip.checked, language: f.language.value, extract: f.unpack.value, extractDelete: f.unpackDel.checked, addPasswords: f.pwAdd.value, forgetPasswords: f.pwForget?.checked, antivirus: f.av?.checked ? 'defender' : '', quota: { mb: f.quotaMb.value, hours: f.quotaHours.value }, queues: queues.read(), logins: logins.read(),
    providers: Object.fromEntries(Object.keys(pr).map(id => [id, { enabled: f[id + '_on'].checked, url: f[id + '_url'].value, user: f[id + '_user']?.value, password: f[id + '_pw']?.value }])),
  }));
  if (at) { const on = $('dlg').querySelector(`[name=${at}_on]`); on.closest('.group').scrollIntoView(); on.focus({ preventScroll: true }); }
}

// Listas editables de los ajustes. Cada tarjeta devuelve { box, read }.
function editor(list, card) {
  const box = h('div'), cards = new Set();
  const add = o => {
    const c = card(o);
    c.box.append(h('button', { type: 'button', textContent: t('Quitar'), onclick: () => { cards.delete(c); c.box.remove(); } }));
    cards.add(c); box.append(c.box);
  };
  list.forEach(add);
  return { box, add: o => { add(o); box.lastChild.querySelector('input:not([type=checkbox])').focus(); }, read: () => [...cards].map(c => c.read()) };
}
const val = (box, name) => box.querySelector(`[name=${name}]`);
function queueCard(q) {
  const day = i => new Date(2023, 0, 1 + i).toLocaleDateString(lang(), { weekday: 'short' }); // 1-1-2023 fue domingo
  const days = [1, 2, 3, 4, 5, 6, 0].map(i => [i, h('input', { type: 'checkbox', checked: q.days.includes(i) })]);
  const box = h('fieldset', { 'aria-label': t('Cola') }, field('Nombre', 'q_name', { value: t(q.name), required: true, maxLength: 60 }), check('Usar este horario', 'q_on', q.enabled),
    h('div', { className: 'two' }, field('Empieza', 'q_start', { type: 'time', value: q.start, required: true }), field('Termina', 'q_stop', { type: 'time', value: q.stop, required: true })),
    h('div', { className: 'check', role: 'group', 'aria-label': t('Días') }, ...days.map(([i, c]) => h('label', {}, c, ' ' + day(i)))),
    h('div', { className: 'two' }, field('Descargas simultáneas en esta cola', 'q_max', { type: 'number', min: 0, max: 20, value: q.maxActive }, '0 = las generales'),
      field('Buscar versiones nuevas cada (horas)', 'q_sync', { type: 'number', min: 0, max: 8760, value: q.syncHours }, '0 = nunca. Vuelve a bajar los archivos que cambien.')));
  return { box, read: () => ({ id: q.id, name: val(box, 'q_name').value === t(q.name) ? q.name : val(box, 'q_name').value, enabled: val(box, 'q_on').checked, start: val(box, 'q_start').value, stop: val(box, 'q_stop').value,
    days: days.filter(([, c]) => c.checked).map(([i]) => i), maxActive: val(box, 'q_max').value, syncHours: val(box, 'q_sync').value }) };
}
function loginCard(l) {
  const secret = h('div', { className: 'two' }, field('Usuario', 'l_user', { value: l.user, autocomplete: 'off' }), field('Contraseña', 'l_pw', { type: 'password', autocomplete: 'off', placeholder: l.hasPassword ? t('Guardada; escribe para cambiarla') : '' }));
  const box = h('fieldset', { 'aria-label': t('Sitio con contraseña') }, h('div', { className: 'two' }, field('Servidor', 'l_host', { value: l.host, required: true, placeholder: 'ftp.ejemplo.com' }),
    select('Tipo', 'l_type', [['basic', 'Usuario y contraseña (web o FTP)'], ['ntlm', 'NTLM (DOMINIO\\usuario)'], ['windows', 'Mi sesión de Windows']], l.type)), secret);
  const type = val(box, 'l_type');
  (type.onchange = () => { secret.hidden = type.value === 'windows'; })();
  return { box, read: () => ({ host: val(box, 'l_host').value, type: type.value, user: val(box, 'l_user').value, password: val(box, 'l_pw').value }) };
}
function grabDlg() {
  let running = false;
  dialog('Extraer de una página', [
    field('Dirección de la página', 'url', { type: 'url', required: true }),
    h('div', { className: 'two' }, select('Alcance', 'depth', [['0', 'Solo esta página'], ['1', 'Un nivel de enlaces'], ['2', 'Dos niveles'], ['3', 'Tres niveles'], ['5', 'Cinco niveles']], '0'),
      field('Máximo de páginas', 'maxPages', { type: 'number', min: 1, max: 2000, value: 200 })),
    check('Sin salir de la carpeta de esa página', 'below', true),
    h('p', { className: 'hint', textContent: t('No sale del sitio, respeta su robots.txt y espera entre páginas.') }), h('p', { id: 'crawl', role: 'status' }),
  ], 'Buscar enlaces', async f => {
    running = true;
    try {
      const { links, by } = await post('grab', { url: f.url.value, depth: f.depth.value, maxPages: f.maxPages.value, below: f.below.checked });
      if (!$('dlg').open) return;
      running = false; pick(links, {}, null, by); return false;
    } finally { running = false; }
  }, () => { if (running) post('grab/stop').catch(() => {}); });
}

for (const e of document.querySelectorAll('[data-i]')) e.prepend(icon(e.dataset.i));
$('add').onclick = () => add();
$('settings').onclick = () => settings(); $('extension').onclick = extension; $('remote').onclick = run(remote);
$('grab').onclick = grabDlg;
$('pauseAll').onclick = act('downloads/all/pause'); $('resumeAll').onclick = act('downloads/all/resume'); $('clear').onclick = act('downloads/all/clear');
$('limit').onchange = run(() => post('settings', { limit: $('limit').value * 1024 }));
$('search').oninput = render;
for (const k of ['group', 'sort']) { $(k).value = order[k]; $(k).onchange = () => { order[k] = $(k).value; order.save(); render(); }; }
$('moreBtn').onclick = () => { const first = shown; shown += PAGE; render(); $('list').querySelectorAll('li.row')[first]?.querySelector('button')?.focus(); };
$('dlg').addEventListener('close', () => document.body.append(note));
const LINK = /(https?|ftp(s|es)?):\/\/|magnet:\?/i;
addEventListener('paste', e => { if ($('dlg').open || /INPUT|TEXTAREA/.test(e.target.tagName)) return; const s = e.clipboardData.getData('text'); if (LINK.test(s)) add(s); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); const s = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text'); if (LINK.test(s)) add(s); });

const es = new EventSource('/api/events');
let byId = new Map();
/** El primer mensaje trae la lista entera; los siguientes, solo lo que cambió. */
function receive({ downloads, changes = [], gone = [], ...rest }) {
  if (downloads) { const old = byId; byId = new Map(downloads.map(d => [d.id, d])); announce(old, downloads); }
  if (changes.length) { announce(byId, changes); for (const d of changes) byId.set(d.id, d); }
  for (const id of gone) byId.delete(id);
  S = { ...S, ...rest, downloads: downloads || changes.length || gone.length ? [...byId.values()] : S.downloads };
}
es.onmessage = e => { const v = S.version; receive(JSON.parse(e.data)); if (v && v !== S.version) return location.reload(); setLang(S.settings.language); $('offline').hidden = true; render(); if (!v && !S.settings.guided && !$('dlg').open) extension(); };
es.onerror = () => { if ($('offline').hidden) say($('offline').textContent); $('offline').hidden = false; };
