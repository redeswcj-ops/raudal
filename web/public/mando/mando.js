import { t, setLang, lang } from './i18n.js';
import { Sesion, canal, esClave } from './enlace.js';
import { LIVE as VIVAS, organize, choice } from './orden.js';

const $ = id => document.getElementById(id), GUARDADA = 'mando';
const RELAY = document.querySelector('meta[name=enlace]').content;
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const size = n => { if (n == null) return '?'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toLocaleString(lang(), { maximumFractionDigits: i > 1 ? 1 : 0 }) + ' ' + u[i]; };
const time = s => s < 60 ? Math.ceil(s) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round(s % 3600 / 60) + ' min';
let notaT;
const nota = m => { $('nota').textContent = t(m); $('nota').classList.add('on'); clearTimeout(notaT); notaT = setTimeout(() => $('nota').classList.remove('on'), 4000); };

let clave = '', ws = null, sesion = null, listo = false, estado = '', intentos = 0, reintento, vigia, latido, espera = false, turno = 0, numero = 0;
let datos = new Map(), orden = [], resto = null;
const pedidos = new Map(), filas = new Map();

// Vinculación: la clave llega en la parte del enlace que el navegador no envía a ningún servidor.
const leer = s => { const k = s.trim().split('#').pop(); return esClave(k) ? k : ''; };
function vincular(k) { if (k !== clave) { clave = k; localStorage.setItem(GUARDADA, k); datos = new Map(); orden = []; resto = null; } conectar(); }
function desdeEnlace() {
  const k = leer(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname);
  return k;
}

function cortar() {
  turno++;
  clearTimeout(reintento); clearTimeout(vigia); clearInterval(latido);
  const v = ws;
  ws = sesion = null; listo = espera = false;
  for (const p of pedidos.values()) p(new Error('Se cortó la conexión con el PC'));
  pedidos.clear();
  try { v?.close(); } catch {}
}
function otraVez(e, s = Math.min(30, 2 ** intentos++)) {
  cortar();
  estado = e;
  if (!document.hidden) reintento = setTimeout(conectar, s * 1000);
  pintar();
}
async function conectar() {
  cortar();
  if (!clave) return pintar();
  if (!estado) estado = 'Conectando';
  pintar();
  const yo = turno, id = await canal(clave);
  if (yo !== turno) return;
  const w = ws = new WebSocket(`${RELAY}/${id}/mando`);
  w.binaryType = 'arraybuffer';
  const mio = f => e => { if (ws === w) f(e); };
  w.onclose = mio(e => e.code === 4002 ? otraVez('Hay demasiados móviles conectados', 30) : otraVez('Sin conexión'));
  w.onmessage = mio(e => typeof e.data === 'string' ? control(e.data) : recibir(new Uint8Array(e.data)));
  vigia = setTimeout(() => otraVez('Sin conexión'), 15000);
  latido = setInterval(() => { if (espera) return otraVez('Sin conexión'); if (w.readyState === 1) { espera = true; w.send('ping'); } }, 25000);
}
function control(texto) {
  espera = false;
  if (texto === 'pong') return;
  clearTimeout(vigia);
  sesion = null; listo = false;
  if (JSON.parse(texto).pc) {
    sesion = new Sesion(clave, 'movil');
    ws.send(sesion.saludo());
    vigia = setTimeout(() => otraVez('PC desconectado'), 10000);
  } else { estado = 'PC desconectado'; intentos = 0; }
  pintar();
}
async function recibir(b) {
  const s = sesion, w = ws;
  if (!s) return;
  if (Sesion.esSaludo(b)) {
    await s.acordar(b);
    const m = await s.cifrar({ do: 'hola' });
    if (sesion === s) w.send(m);
    return;
  }
  let v;
  try { v = await s.descifrar(b); } catch { return; }
  if (sesion !== s) return;
  if (!listo) { clearTimeout(vigia); listo = true; estado = ''; intentos = 0; datos = new Map(); }
  if (v.re) { pedidos.get(v.re)?.(v.error && new Error(v.error)); pedidos.delete(v.re); return pintar(); }
  for (const d of v.items ?? []) datos.set(d.k, d);
  if (v.order) { orden = v.order; const hay = new Set(orden); for (const k of datos.keys()) if (!hay.has(k)) datos.delete(k); }
  if (v.rest) resto = v.rest;
  pintar();
}
async function pedir(que) {
  const s = sesion, w = ws;
  if (!listo) throw new Error('Se cortó la conexión con el PC');
  const n = ++numero, m = await s.cifrar({ n, ...que });
  if (m.length > 60000) throw new Error('Petición demasiado grande');
  if (sesion !== s) throw new Error('Se cortó la conexión con el PC');
  return new Promise((ok, no) => {
    const fin = setTimeout(() => { pedidos.delete(n); no(new Error('El PC no respondió')); }, 20000);
    pedidos.set(n, e => { clearTimeout(fin); e ? no(e) : ok(); });
    w.send(m);
  });
}
const orden1 = que => async e => { const b = e.currentTarget; if (b.ariaDisabled) return; b.ariaDisabled = 'true'; try { await pedir(que); } catch (x) { nota(x.message); } b.ariaDisabled = null; pintar(); }; // con disabled se perdería el foco

function describir(d) {
  const pct = d.percent ?? (d.total ? d.done / d.total * 100 : null);
  const va = d.total ? t('{0} de {1} ({2} %)', size(d.done), size(d.total), Math.floor(pct)) : size(d.done) + (pct != null ? ` (${Math.floor(pct)} %)` : '');
  switch (d.state) {
    case 'active': return `${va}, ${size(d.speed)}/s` + (d.total && d.speed > 0 ? ', ' + t('faltan {0}', time((d.total - d.done) / d.speed)) : '');
    case 'joining': return t(d.tool != null ? 'Descargando FFmpeg para unir el vídeo ({0} %)' : 'Uniendo vídeo y audio', d.tool);
    case 'verifying': return t('Comprobando la suma de verificación');
    case 'scanning': return t('Analizando con el antivirus');
    case 'done': return t('Completada') + ', ' + size(d.total ?? d.done);
    case 'error': return t(d.error || 'Error') + (/«Renovar enlace»/.test(d.error) ? ' ' + t('Ese botón está en la ventana del PC.') : '');
    case 'paused': return t('En pausa') + ', ' + va;
    default: return d.at ? `${t(d.error)} ${t('Se reintentará solo a las {0}.', new Date(d.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}` : t(resto?.quotaUntil && d.src === 'own' ? 'En espera por la cuota de descarga' : 'En cola') + (d.done ? ', ' + va : '');
  }
}
function botones(d) {
  const b = (texto, accion) => h('button', { textContent: t(texto), ariaLabel: `${t(texto)}: ${d.name}`, onclick: orden1({ do: accion, src: d.src, id: d.id }) }), r = [];
  if (VIVAS.includes(d.state) || d.state === 'queued') r.push(b('Pausar', 'pause'));
  if (d.at) r.push(b('Reintentar ya', 'resume'));
  if (d.state === 'paused') r.push(b('Reanudar', 'resume'));
  if (d.state === 'error' && d.code !== 'virus') r.push(['checksum', 'changed'].includes(d.code) ? b('Reiniciar', 'restart') : b('Reintentar', 'resume'));
  const quitar = orden1({ do: 'remove', src: d.src, id: d.id }), pregunta = () => d.state === 'done' || d.src !== 'own' ? t('¿Quitar «{0}» de la lista? El archivo no se borra.', d.name) : t('Se cancelará «{0}» y se borrará lo descargado hasta ahora.', d.name);
  return [...r, h('button', { textContent: t('Quitar'), ariaLabel: `${t('Quitar')}: ${d.name}`, onclick: e => { if (confirm(pregunta())) quitar(e); } })];
}

const SELECTORES = { group: 'grupo', sort: 'criterio' };
const como = choice('orden', Object.fromEntries(Object.entries(SELECTORES).map(([k, id]) => [k, [...$(id).options].map(o => o.value)])));
for (const [k, id] of Object.entries(SELECTORES)) { $(id).value = como[k]; $(id).onchange = () => { como[k] = $(id).value; como.save(); pintar(); }; }
function cabecera(clave) {
  const f = { titulo: h('span'), cuantas: h('small') };
  f.boton = h('button', { onclick: () => { como.closed.delete(clave) || como.closed.add(clave); como.save(); pintar(); } }, f.titulo, ' ', f.cuantas);
  f.li = h('li', { className: 'grupo' }, h('h2', {}, f.boton));
  return f;
}
/** Cabeceras y descargas, en el orden en que se ven. */
function ordenadas(lista) {
  const r = [];
  for (const g of organize(lista.map(d => ({ ...d, category: d.cat, createdAt: d.date, site: d.site || 'Sin sitio' })), como, lang())) {
    const clave = como.group + ':' + g.key, cerrado = !!g.key && como.closed.has(clave);
    if (g.key) r.push({ k: 'grupo ' + clave, clave, titulo: g.key, cuantas: g.items.length, cerrado });
    if (!cerrado) r.push(...g.items);
  }
  return r;
}

function pintarFila(f, d) {
  f.nombre.textContent = d.name;
  f.dato.textContent = (d.by ? d.by + ', ' : '') + describir(d);
  f.dato.style.color = d.state === 'error' ? 'var(--mal)' : '';
  f.barra.hidden = d.state === 'done';
  f.barra.value = d.percent ?? (d.total ? d.done / d.total * 100 : 0);
  f.barra.setAttribute('aria-label', d.name);
  const firma = d.state + d.code + d.name;
  if (f.firma !== firma) { f.firma = firma; const foco = f.botones.contains(document.activeElement); f.botones.replaceChildren(...botones(d)); if (foco) f.botones.firstChild.focus(); }
  f.botones.inert = !listo;
}

function pintar() {
  $('vincular').hidden = !!clave;
  $('mando').hidden = document.querySelector('footer').hidden = !clave;
  if (!clave) { $('estado').textContent = ''; return; }
  const lista = orden.map(k => datos.get(k)).filter(Boolean), velocidad = lista.reduce((n, d) => n + (d.state === 'active' ? d.speed : 0), 0);
  $('estado').textContent = listo ? velocidad ? size(velocidad) + '/s' : t('Conectado') : t(estado || 'Conectando');
  const ayuda = listo || !estado || estado === 'Conectando' ? '' : estado === 'PC desconectado' ? 'Tu PC no está conectado. Comprueba que está encendido y con Raudal abierto. Si cambiaste el código, escanéalo otra vez.' : estado === 'Sin conexión' ? 'No hay conexión. Se vuelve a intentar sola.' : 'Hay demasiados móviles conectados a la vez. Cierra el mando en alguno.';
  if ($('aviso').textContent !== (ayuda && t(ayuda))) $('aviso').textContent = ayuda && t(ayuda);
  $('anadir').disabled = !listo;
  $('pausar').ariaDisabled = listo && resto?.canPause ? null : 'true';
  $('reanudar').ariaDisabled = listo && resto?.canResume ? null : 'true';
  $('vacia').textContent = !resto ? '' : !lista.length ? t('No hay descargas. Pulsa «Añadir enlaces» para empezar una.') : resto.count > lista.length ? t('Se muestran {0} de {1}.', lista.length, resto.count) : '';
  document.querySelector('.organizar').hidden = !lista.length;
  const activo = document.activeElement, fila = activo?.closest('#lista>li');
  let anterior = null;
  const vistas = new Set();
  for (const d of ordenadas(lista)) {
    vistas.add(d.k);
    let f = filas.get(d.k);
    if (!f && d.clave) filas.set(d.k, f = cabecera(d.clave));
    if (!f) {
      f = { li: h('li'), nombre: h('div', { className: 'nombre' }), dato: h('div', { className: 'dato' }), barra: h('progress', { max: 100 }), botones: h('div', { className: 'botones' }) };
      f.li.append(f.nombre, f.dato, f.barra, f.botones);
      filas.set(d.k, f);
    }
    if (d.clave) {
      if (f.titulo.textContent !== t(d.titulo)) f.titulo.textContent = t(d.titulo);
      if (f.cuantas.textContent !== String(d.cuantas)) f.cuantas.textContent = d.cuantas;
      f.boton.setAttribute('aria-expanded', !d.cerrado);
    } else pintarFila(f, d);
    const sitio = anterior ? anterior.nextSibling : $('lista').firstChild;
    if (sitio !== f.li) $('lista').insertBefore(f.li, sitio);
    anterior = f.li;
  }
  for (const [k, f] of filas) if (!vistas.has(k)) {
    if (f.li.contains(document.activeElement)) ((f.li.nextSibling ?? f.li.previousSibling)?.querySelector('button') ?? $('anadir')).focus();
    f.li.remove(); filas.delete(k);
  }
  // Una fila que cambia de grupo se mueve, y al moverla pierde el foco.
  if (fila?.isConnected && !fila.contains(document.activeElement)) (activo.isConnected ? activo : fila.querySelector('button'))?.focus({ preventScroll: true });
}

$('pegar').onsubmit = e => {
  e.preventDefault();
  const k = leer($('enlace').value);
  $('mal').textContent = k ? '' : t('Ese enlace no es del mando. Copia el que muestra Raudal en el PC.');
  if (k) { $('enlace').value = ''; vincular(k); }
};
$('pausar').onclick = orden1({ do: 'all', id: 'pause' });
$('reanudar').onclick = orden1({ do: 'all', id: 'resume' });
$('anadir').onclick = () => { $('fallo').textContent = ''; $('dlg').showModal(); };
$('cancelar').onclick = () => $('dlg').close();
$('nuevo').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter ?? $('nuevo').querySelector('.fuerte');
  b.disabled = true;
  try { await pedir({ do: 'add', text: $('texto').value }); $('texto').value = ''; $('dlg').close(); nota('Tu PC ya lo está descargando.'); } catch (x) { $('fallo').textContent = t(x.message); }
  b.disabled = false;
};
$('desvincular').onclick = () => {
  if (!confirm(t('¿Desvincular este móvil? Para volver a usarlo tendrás que escanear el código otra vez.'))) return;
  localStorage.removeItem(GUARDADA);
  clave = estado = ''; datos = new Map(); orden = []; resto = null;
  cortar(); pintar();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) cortar(); else { intentos = 0; conectar(); } });
addEventListener('online', () => { intentos = 0; conectar(); });
addEventListener('hashchange', () => { const k = desdeEnlace(); if (k) vincular(k); });

setLang('');
const guardada = desdeEnlace() || leer(localStorage.getItem(GUARDADA) ?? '');
if (guardada) vincular(guardada); else pintar();
