import { t, setLang, lang, LANGS } from './i18n.js';
import { svg } from './qr.js';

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
  if (!r.ok) throw new Error(j.error);
  return j;
}
let toastTimer;
function toast(m) { $('toast').textContent = t(m); $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4000); }
const run = f => async (...a) => { try { await f(...a); } catch (e) { toast(e.message); } };
const act = (path, body) => run(() => post(path, body));

const size = n => { if (n == null) return '?'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toLocaleString(lang(), { maximumFractionDigits: i > 1 ? 1 : 0 }) + ' ' + u[i]; };
const time = s => s < 60 ? Math.ceil(s) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round(s % 3600 / 60) + ' min';

const FILTERS = [['all', 'Todas'], ['active', 'En curso'], ['queued', 'En cola'], ['paused', 'Pausadas'], ['error', 'Con error'], ['done', 'Completadas'],
  ...['Video', 'Música', 'Imágenes', 'Documentos', 'Comprimidos', 'Programas', 'Otros'].map(c => ['c:' + c, c])];
const match = (d, f) => f === 'all' || (f.startsWith('c:') ? d.category === f.slice(2) : f === 'active' ? LIVE.includes(d.state) : d.state === f);
const LIVE = ['active', 'joining', 'verifying', 'scanning'];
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
    case 'done': return size(d.total) + (d.verified ? ', ' + t('suma verificada') : '') + (d.scan === 'clean' ? ', ' + t('sin virus') : d.scan === 'failed' ? ', ' + t('el antivirus no pudo analizarlo') : '') + (d.finishedAt ? ', ' + new Date(d.finishedAt).toLocaleString(lang()) : '');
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
function actions(d, own) {
  const b = (label, f) => h('button', { textContent: t(label), onclick: f });
  if (!own) {
    const p = (label, a) => b(label, act(`providers/${source}/${a}`, { arg: d.id }));
    return [d.state === 'done' ? null : ['paused', 'error'].includes(d.state) ? p('Reanudar', 'resume') : p('Pausar', 'pause'),
      b('Quitar', run(async () => { if (confirm(t('¿Quitar «{0}» de la lista? El archivo no se borra.', d.name))) await post(`providers/${source}/remove`, { arg: d.id }); }))];
  }
  const p = (label, a) => b(label, act(`downloads/${d.id}/${a}`));
  const out = [];
  if (d.state === 'done') out.push(p('Abrir', 'open'), p('Carpeta', 'folder'));
  if (LIVE.includes(d.state)) out.push(p('Pausar', 'pause'));
  if (d.state === 'queued') out.push(d.retryAt ? p('Reintentar ya', 'resume') : null, p('Pausar', 'pause'));
  if (d.state === 'paused') out.push(p('Reanudar', 'resume'));
  if (d.state === 'error') if (d.errorCode !== 'virus') out.push(['checksum', 'changed'].includes(d.errorCode) ? p('Reiniciar', 'restart') : p('Reintentar', 'resume'));
  if (['paused', 'error'].includes(d.state) && ['http', 'video'].includes(d.kind) && d.errorCode !== 'virus') out.push(b('Renovar enlace', () => renew(d)));
  if (d.state === 'error' || d.retryAt) out.push(b('Copiar informe', () => copyReport(`downloads/${d.id}/report`)));
  out.push(b('Quitar', () => removeDlg(d)));
  return out;
}

const copyReport = run(async p => {
  const { text } = await post(p);
  try { await navigator.clipboard.writeText(text); } catch {
    dialog('Copiar informe', [field('Selecciona el texto y cópialo', 'text', { rows: 14, value: text, readOnly: true })], 'Aceptar', () => {});
    return $('dlg').querySelector('textarea').select();
  }
  toast(t('Informe copiado. Pégalo donde quieras enviarlo.'));
});

function render() {
  const all = items(), own = source === 'own', q = $('search').value.trim().toLowerCase();
  $('filters').replaceChildren(...FILTERS.map(([k, label]) => {
    const n = S.downloads.filter(d => match(d, k)).length;
    return k.startsWith('c:') && !n && filter !== k ? null : h('button', { 'aria-pressed': own && filter === k, onclick: () => { source = 'own'; filter = k; render(); } }, t(label), h('small', { textContent: n || '' }));
  }).filter(Boolean));
  $('sources').replaceChildren(...S.providers.map(p => h('button', {
    'aria-pressed': source === p.id, title: t(p.error || ''), onclick: () => p.enabled ? (source = p.id, render()) : settings(),
  }, p.name, h('small', { textContent: !p.enabled ? t('conectar') : p.online ? p.items.length : t('sin conexión') }))));

  const show = all.filter(d => (!own || match(d, filter)) && (!q || (d.name || d.url || '').toLowerCase().includes(q))).reverse();
  const seen = new Set();
  let prev = null;
  for (const d of show) {
    const key = source + d.id;
    seen.add(key);
    let r = rows.get(key);
    if (!r) {
      r = { li: h('li', { className: 'row' }), name: h('div', { className: 'name' }), meta: h('div', { className: 'meta' }), acts: h('div', { className: 'acts' }), bar: h('div', { className: 'bar', role: 'progressbar' }) };
      r.li.append(r.name, r.acts, r.meta, r.bar);
      rows.set(key, r);
    }
    r.name.textContent = r.name.title = d.name || d.url;
    r.meta.textContent = describe(d, own);
    r.meta.classList.toggle('bad', d.state === 'error' || !!d.retryAt);
    r.li.classList.toggle('done', d.state === 'done');
    const sig = d.state + d.errorCode + !!d.retryAt;
    if (r.sig !== sig) { r.sig = sig; r.acts.replaceChildren(...actions(d, own).filter(Boolean)); }
    const pct = d.percent ?? (d.total ? d.done / d.total * 100 : 0);
    r.bar.setAttribute('aria-valuenow', Math.floor(pct));
    r.bar.replaceChildren(...(d.segments?.length ? d.segments : [[0, pct / 100, 1, 0]]).map(([a, b, , live]) => h('i', { className: live ? 'live' : '', style: `left:${a * 100}%;width:${(b - a) * 100}%` })));
    const want = prev ? prev.nextSibling : $('list').firstChild;
    if (want !== r.li) $('list').insertBefore(r.li, want);
    prev = r.li;
  }
  for (const [k, r] of rows) if (!seen.has(k)) { r.li.remove(); rows.delete(k); }

  const prov = S.providers.find(p => p.id === source);
  $('empty').textContent = show.length ? '' : prov && !prov.online ? `${prov.name}: ${t(prov.error ?? 'sin conexión')}` : S.downloads.length || !own ? t('Nada que mostrar aquí.') : t('Pega un enlace con «Añadir enlaces» o instala la extensión para capturar las descargas del navegador.');
  const speed = [...S.downloads, ...S.providers.flatMap(p => p.items)].reduce((n, d) => n + (d.state === 'active' ? d.speed : 0), 0);
  $('total').textContent = t('Velocidad total: {0}', size(speed) + '/s');
  document.title = speed > 0 ? `${size(speed)}/s, Raudal` : 'Raudal';
  if (document.activeElement !== $('limit')) $('limit').value = (S.settings.limit ?? 0) / 1024;
  $('inbox').hidden = !S.inbox;
  if (S.inbox) $('inbox').replaceChildren(t('El navegador envió {0} enlaces.', S.inbox), h('button', { textContent: t('Elegir cuáles bajar'), onclick: run(async () => pick((await post('inbox')).links)) }));
  $('pair').hidden = !S.pairing;
  if (S.pairing && $('pair').dataset.origin !== S.pairing) {
    const answer = allow => act('pair', { allow, origin: S.pairing });
    $('pair').replaceChildren(t('Una extensión del navegador quiere enviar descargas a esta aplicación. Permítelo solo si acabas de instalarla.'),
      h('span', { className: 'acts' }, h('button', { textContent: t('Permitir'), onclick: answer(true) }), h('button', { textContent: t('Rechazar'), onclick: answer(false) })));
  }
  $('pair').dataset.origin = S.pairing ?? '';
  $('quota').hidden = !S.quotaUntil || source !== 'own';
  if (S.quotaUntil) $('quota').textContent = t('Cuota de {0} agotada. Las descargas siguen el {1}.', size(S.settings.quota.mb * 1048576), new Date(S.quotaUntil).toLocaleString(lang()));
  $('lost').hidden = !S.lost;
  $('warning').hidden = !S.warning;
  if (S.warning) $('warning').textContent = t('No se pudo guardar la lista de descargas: {0}', t(S.warning));
  updateBanner(S.update);
  if ($('linked')) $('linked').textContent = linkedText();
  if ($('remoteState')) $('remoteState').textContent = remoteState();
  if (S.grabbing && $('dlg').open && $('crawl')) $('crawl').textContent = t('{0} páginas revisadas, {1} enlaces', S.grabbing.pages, S.grabbing.links ?? 0);
}

function updateBanner(u) {
  const box = $('update'), sig = JSON.stringify([u, lang()]);
  box.hidden = !u;
  if (!u || box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const text = u.status === 'downloading' ? t('Bajando Raudal {0}: {1} %', u.version, u.percent)
    : u.status === 'installing' ? t('Instalando Raudal {0}. La ventana se recarga al terminar y las descargas siguen donde estaban.', u.version)
    : u.error ? t('No se pudo actualizar: {0}', t(u.error)) : t('Hay una versión nueva: Raudal {0}.', u.version);
  box.replaceChildren(text, u.status ? '' : h('span', { className: 'acts' }, h('a', { href: u.page, target: '_blank', rel: 'noreferrer', textContent: t('Ver los cambios') }),
    u.installable ? h('button', { textContent: t(u.error ? 'Reintentar' : 'Actualizar'), onclick: act('update/install') }) : null));
}

// Diálogos
function dialog(title, body, okText, onOk, onCancel) {
  const form = h('form', { method: 'dialog' }, h('h2', { textContent: t(title) }), ...body.filter(x => x != null),
    h('div', { className: 'end' }, h('button', { type: 'button', textContent: t('Cancelar'), onclick: () => $('dlg').close() }), h('button', { className: 'primary', textContent: t(okText) })));
  const ok = form.querySelector('.primary');
  form.onsubmit = async e => { e.preventDefault(); ok.disabled = true; try { if (await onOk(form.elements) !== false) $('dlg').close(); } catch (x) { toast(x.message); } ok.disabled = false; };
  $('dlg').onclose = onCancel ?? null;
  $('dlg').replaceChildren(form);
  if (!$('dlg').open) $('dlg').showModal();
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
  let video;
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
    await post('downloads', { text: f.text.value, target: f.target.value, queue: f.queue.value, name: f.name.value, dir: f.dir.value, connections: +f.connections.value, limit: f.limit.value * 1024, checksum: f.checksum.value,
      video: video && { quality: f.vq?.value ?? video.quality, audio: f.va?.value ?? video.audio, subs: f.vs?.value === '*' ? video.subs.map(x => x.id) : f.vs?.value ? [f.vs.value] : [] } });
  });
  const ta = $('dlg').querySelector('textarea');
  file.onchange = async () => { ta.value = await file.files[0].text(); };
  ta.onchange = async () => {
    const u = ta.value.trim();
    info.textContent = ''; choice.replaceChildren(); video = null;
    if (!/^(https?|ftp(s|es)?):\/\/\S+$/i.test(u) || /\[\d+-\d+\]/.test(u)) return;
    info.textContent = t('Consultando el archivo');
    try {
      const i = await post('probe', { url: u });
      if (ta.value.trim() !== u) return;
      if (i.video) { video = i.video; choice.replaceChildren(videoChoice(i)); info.textContent = i.name + (video.duration ? ', ' + time(video.duration) : ''); return; }
      info.textContent = `${i.name}, ${i.total == null ? t('tamaño desconocido') : size(i.total)}, ${t(i.resumable ? 'se puede reanudar' : 'el servidor no permite reanudar')}`;
    } catch (e) { info.textContent = t(e.message); }
  };
  ta.focus();
  if (text) ta.onchange();
}

function pick(links) {
  if (!links.length) return toast('No se encontraron enlaces');
  const cats = [...new Set(links.map(l => l.category))].sort((a, b) => (a === 'Otros') - (b === 'Otros'));
  const boxes = links.map(l => ({ l, box: h('input', { type: 'checkbox', checked: l.category !== 'Otros' }) }));
  const labels = boxes.map(({ l, box }) => h('label', { title: l.url }, box, l.name === 'descarga' ? l.url : l.name));
  dialog(t('{0} enlaces encontrados', links.length), [
    h('div', {}, ...cats.map(c => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: c !== 'Otros', onchange: e => boxes.forEach(b => { if (b.l.category === c) b.box.checked = e.target.checked; }) }), `${t(c)} (${links.filter(l => l.category === c).length})`))),
    h('div', { className: 'links' }, ...labels),
  ], 'Descargar elegidos', async () => {
    const urls = boxes.filter(b => b.box.checked).map(b => b.l.url);
    if (!urls.length) throw new Error('Marca al menos un enlace');
    await post('downloads', { urls });
  });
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
function settings() {
  const s = S.settings, pr = s.providers;
  const queues = editor(s.queues, queueCard), logins = editor(s.logins, loginCard);
  const prov = (id, name, fields, hint) => [h('h3', { textContent: name }), check('Conectar', id + '_on', pr[id].enabled), field('Dirección', id + '_url', { value: pr[id].url }), ...fields, h('p', { className: 'hint', textContent: t(hint) })];
  const pass = id => field('Contraseña o clave', id + '_pw', { type: 'password', autocomplete: 'off', placeholder: pr[id].hasPassword ? t('Guardada; escribe para cambiarla') : '' });
  dialog('Ajustes', [
    field('Carpeta de descargas', 'dir', { value: s.dir }), check('Ordenar en subcarpetas por tipo de archivo', 'cats', s.useCategories),
    h('div', { className: 'two' }, field('Conexiones por archivo', 'connections', { type: 'number', min: 1, max: 32, value: s.connections }), field('Descargas simultáneas', 'maxActive', { type: 'number', min: 1, max: 20, value: s.maxActive }),
      field('Reintentos', 'retries', { type: 'number', min: 0, max: 100, value: s.retries }), field('Proxy', 'proxy', { value: s.proxy, placeholder: 'http://servidor:puerto' })),
    select('Calidad de los vídeos si no la eliges', 'vq', [['0', 'La mejor'], ...[2160, 1440, 1080, 720, 480, 360].map(n => [String(n), t('Hasta {0}p', n)])], String(s.videoQuality)),
    h('p', { className: 'hint' }, t('El vídeo se une con FFmpeg, un programa aparte con licencia LGPL.'), ' ', h('a', { href: 'https://ffmpeg.org', target: '_blank', rel: 'noopener', textContent: 'ffmpeg.org' })),
    select('Idioma', 'language', [['', 'El del sistema'], ...LANGS], s.language),
    S.windows ? check('Analizar cada archivo con Microsoft Defender al terminar', 'av', s.antivirus === 'defender') : null,
    check('Avisar cuando haya una versión nueva', 'updates', s.checkUpdates),
    h('p', {}, h('button', { type: 'button', textContent: t('Buscar ahora'), onclick: run(async () => { const { version } = await post('update/check'); toast(version ? t('Hay una versión nueva: Raudal {0}.', version) : t('Ya tienes la última versión.')); }) }), ` Raudal ${S.version}`),
    h('h3', { textContent: t('Cuota de descarga') }),
    h('div', { className: 'two' }, field('Máximo (MB)', 'quotaMb', { type: 'number', min: 0, value: s.quota.mb }, '0 = sin límite'), field('Cada (horas)', 'quotaHours', { type: 'number', min: 1, max: 720, value: s.quota.hours })),
    h('h3', { textContent: t('Colas con horario') }), queues.box,
    h('button', { type: 'button', textContent: t('Añadir cola'), onclick: () => queues.add({ name: '', enabled: true, start: '01:00', stop: '07:00', days: [0, 1, 2, 3, 4, 5, 6], maxActive: 0, syncHours: 0 }) }),
    h('h3', { textContent: t('Sitios con contraseña') }), h('p', { className: 'hint', textContent: S.sealed ? t('Las contraseñas se guardan cifradas con tu cuenta de Windows y solo se envían al servidor indicado.') : t('Las contraseñas se guardan sin cifrar en este equipo y solo se envían al servidor indicado.') }), logins.box,
    h('button', { type: 'button', textContent: t('Añadir sitio'), onclick: () => logins.add({ host: '', type: 'basic', user: '' }) }),
    check('Apagar el equipo al terminar todas las descargas (solo la próxima vez)', 'off', s.shutdownWhenDone),
    ...prov('jdownloader', 'JDownloader 2', [], 'En JDownloader: Ajustes, Ajustes avanzados, busca «RemoteAPI» y activa «Deprecated Api». Reinicia JDownloader.'),
    ...prov('qbittorrent', 'qBittorrent', [field('Usuario', 'qbittorrent_user', { value: pr.qbittorrent.user, autocomplete: 'off' }), pass('qbittorrent')], 'En qBittorrent: Opciones, Interfaz web, activa el control remoto y define usuario y contraseña.'),
    ...prov('aria2', 'aria2 / Motrix', [pass('aria2')], 'Motrix usa http://127.0.0.1:16800/jsonrpc. La clave está en sus ajustes avanzados.'),
    h('h3', { textContent: t('Si algo falla') }), h('p', { className: 'hint', textContent: t('El informe explica qué pasó sin incluir enlaces completos, nombres de archivos ni contraseñas.') }),
    h('p', {}, h('button', { type: 'button', textContent: t('Copiar informe'), onclick: () => copyReport('report') })),
    h('p', {}, h('button', { type: 'button', textContent: t('Cerrar la aplicación y detener las descargas'), onclick: act('quit') })),
  ], 'Guardar', f => post('settings', {
    dir: f.dir.value, useCategories: f.cats.checked, connections: f.connections.value, maxActive: f.maxActive.value, retries: f.retries.value, videoQuality: f.vq.value, proxy: f.proxy.value, shutdownWhenDone: f.off.checked,
    checkUpdates: f.updates.checked, language: f.language.value, antivirus: f.av?.checked ? 'defender' : '', quota: { mb: f.quotaMb.value, hours: f.quotaHours.value }, queues: queues.read(), logins: logins.read(),
    providers: Object.fromEntries(Object.keys(pr).map(id => [id, { enabled: f[id + '_on'].checked, url: f[id + '_url'].value, user: f[id + '_user']?.value, password: f[id + '_pw']?.value }])),
  }));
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
  const box = h('fieldset', {}, field('Nombre', 'q_name', { value: t(q.name), required: true, maxLength: 60 }), check('Usar este horario', 'q_on', q.enabled),
    h('div', { className: 'two' }, field('Empieza', 'q_start', { type: 'time', value: q.start, required: true }), field('Termina', 'q_stop', { type: 'time', value: q.stop, required: true })),
    h('div', { className: 'check' }, ...days.map(([i, c]) => h('label', {}, c, ' ' + day(i)))),
    h('div', { className: 'two' }, field('Descargas simultáneas en esta cola', 'q_max', { type: 'number', min: 0, max: 20, value: q.maxActive }, '0 = las generales'),
      field('Buscar versiones nuevas cada (horas)', 'q_sync', { type: 'number', min: 0, max: 8760, value: q.syncHours }, '0 = nunca. Vuelve a bajar los archivos que cambien.')));
  return { box, read: () => ({ id: q.id, name: val(box, 'q_name').value === t(q.name) ? q.name : val(box, 'q_name').value, enabled: val(box, 'q_on').checked, start: val(box, 'q_start').value, stop: val(box, 'q_stop').value,
    days: days.filter(([, c]) => c.checked).map(([i]) => i), maxActive: val(box, 'q_max').value, syncHours: val(box, 'q_sync').value }) };
}
function loginCard(l) {
  const secret = h('div', { className: 'two' }, field('Usuario', 'l_user', { value: l.user, autocomplete: 'off' }), field('Contraseña', 'l_pw', { type: 'password', autocomplete: 'off', placeholder: l.hasPassword ? t('Guardada; escribe para cambiarla') : '' }));
  const box = h('fieldset', {}, h('div', { className: 'two' }, field('Servidor', 'l_host', { value: l.host, required: true, placeholder: 'ftp.ejemplo.com' }),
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
      const { links } = await post('grab', { url: f.url.value, depth: f.depth.value, maxPages: f.maxPages.value, below: f.below.checked });
      if (!$('dlg').open) return;
      running = false; pick(links); return false;
    } finally { running = false; }
  }, () => { if (running) post('grab/stop').catch(() => {}); });
}

$('add').onclick = () => add();
$('settings').onclick = settings; $('extension').onclick = extension; $('remote').onclick = run(remote);
$('grab').onclick = grabDlg;
$('pauseAll').onclick = act('downloads/all/pause'); $('resumeAll').onclick = act('downloads/all/resume'); $('clear').onclick = act('downloads/all/clear');
$('limit').onchange = run(() => post('settings', { limit: $('limit').value * 1024 }));
$('search').oninput = render;
const LINK = /(https?|ftp(s|es)?):\/\//i;
addEventListener('paste', e => { if ($('dlg').open || /INPUT|TEXTAREA/.test(e.target.tagName)) return; const s = e.clipboardData.getData('text'); if (LINK.test(s)) add(s); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); const s = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text'); if (LINK.test(s)) add(s); });

const es = new EventSource('/api/events');
es.onmessage = e => { const v = S.version; S = JSON.parse(e.data); if (v && v !== S.version) return location.reload(); if (setLang(S.settings.language)) { for (const r of rows.values()) r.sig = null; } $('offline').hidden = true; render(); if (!v && !S.settings.guided && !$('dlg').open) extension(); };
es.onerror = () => { $('offline').hidden = false; };
