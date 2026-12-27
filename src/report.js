// Informe de diagnóstico para copiar y enviar. Solo contiene lo que se nombra aquí: ni enlaces completos,
// ni nombres de archivos o carpetas, ni usuarios, contraseñas o cookies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mb = n => n == null ? 'desconocido' : (n / 1048576).toFixed(1) + ' MB';
const when = t => t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : '-';
const yes = v => v ? 'sí' : 'no';
const list = o => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join('\n');

/** Quita de un texto libre (mensajes del sistema o de ffmpeg) todo lo que pueda identificar algo. */
export function clean(text, hide = []) {
  const s = String(text ?? '').replace(/\b(?!(?:file|node):)[a-z][\w+.-]*:\/\/[^\s'"»)]+/gi, '[enlace]')
    .replace(/(?:file:\/{2,3}|\\\\)?(?:[a-z]:)?(?:[\\/][^\\/:*?"<>|\n()]+)+[\\/]([\w.-]+\.(?:js|mjs))\b/gi, '$1')
    // Un nombre puede llevar espacios, comillas o paréntesis: no se sabe dónde acaba la ruta y se quita el resto de la línea.
    .replace(/(?:\b[a-z]:[\\/]|\\\\)[^\n]*/gi, '[ruta]').replace(/(^|[\s'"(=«]|file:\/\/)\/[^\s/][^\n]*/gm, '$1[ruta]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[correo]');
  return hide.filter(h => h && String(h).length > 2).sort((a, b) => b.length - a.length).reduce((x, h) => x.replaceAll(h, '[oculto]'), s).slice(0, 3000);
}
function place(dir) {
  try {
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const s = fs.statfsSync(dir);
    return `${mb(s.bavail * s.bsize)} libres de ${mb(s.blocks * s.bsize)}`;
  } catch (e) { return `no accesible (${e.code ?? 'error'})`; }
}
const ext = d => { try { return /\.[a-z\d]{1,5}$/i.exec(d.name || new URL(d.url).pathname)?.[0] ?? '-'; } catch { return '-'; } };
const host = u => { try { const x = new URL(u); return `${x.protocol}//${x.hostname}`; } catch { return '-'; } };

function one(x, settings) {
  const d = x.d, hide = [d.name, d.path && path.basename(d.path), settings.dir, d.dir, os.homedir(), os.userInfo().username];
  const segs = d.segments ?? [];
  return list({
    Estado: d.state + (d.retryAt ? `, reintento a las ${when(d.retryAt)}` : ''),
    Error: d.error ? `${clean(d.error, hide)} [${d.errorCode ?? '-'}${d.status ? ', HTTP ' + d.status : ''}]` : '-',
    Servidor: host(d.url), 'Servidor final': host(x.target?.url),
    Tipo: `${d.kind}, extensión ${ext(d)}, ${d.category ?? '-'}`,
    Tamaño: `${mb(x.done)} de ${mb(d.total)}`, 'Se puede reanudar': d.resumable == null ? 'sin saber' : yes(d.resumable),
    'Identificadores del archivo': `ETag ${yes(d.etag)}, fecha ${yes(d.modified)}`,
    Partes: `${segs.filter(s => s.pos < s.end).length} pendientes de ${segs.length}`,
    'Conexiones pedidas': d.connections || settings.connections, 'Creada': when(d.createdAt),
    Destino: place(d.path ? path.dirname(d.path) : d.dir || settings.dir),
  }) + '\nRegistro:\n' + ((d.log ?? []).map(l => `  ${when(l.t)}  ${clean(l.e, hide)}${l.at != null ? `, en ${mb(l.at)}` : ''}${l.n > 1 ? `, ${l.n} veces` : ''}`).join('\n') || '  vacío');
}

/** `item` limita el informe a una descarga; sin él resume todas y detalla las que fallaron. */
export function report({ mgr, version, providers, item }) {
  const s = mgr.settings, all = [...mgr.items.values()], count = {};
  for (const x of all) count[x.d.state] = (count[x.d.state] ?? 0) + 1;
  const show = item ? [item] : all.filter(x => x.d.state === 'error' || x.d.retryAt).slice(-10);
  let crashes = '';
  try { crashes = fs.readFileSync(path.join(mgr.dataDir, 'fallos.log'), 'utf8').slice(-3000); } catch {}
  const parts = ['Informe de Raudal ' + version, list({
    Fecha: when(Date.now()) + ' UTC', Sistema: `${process.platform} ${os.release()} ${process.arch}`, Node: process.version, Memoria: mb(process.memoryUsage().rss),
    'En marcha desde': when(Date.now() - process.uptime() * 1000), Ajustes: `conexiones ${s.connections}, a la vez ${s.maxActive}, reintentos ${s.retries}, límite ${s.limit || 'no'}, proxy ${yes(s.proxy)}, antivirus ${yes(s.antivirus)}, cuota ${s.quota.mb || 'no'}`,
    Carpeta: place(s.dir), Descargas: Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ') || 'ninguna', Aviso: mgr.warning ?? '-',
    Gestores: Object.values(providers?.state ?? {}).filter(p => p.enabled).map(p => `${p.id} ${p.online ? 'conectado' : 'sin conexión'}`).join(', ') || 'ninguno',
    Módulos: `reglas ${mgr.modules.set.version}` + Object.entries(mgr.modules.fails).map(([id, f]) => `, ${id} ${f.n} ${f.n > 1 ? 'fallos' : 'fallo'} (último ${when(f.at)})`).join(''),
  })];
  show.forEach((x, i) => parts.push(`Descarga ${i + 1}\n${one(x, s)}`));
  if (!item && crashes) parts.push('Fallos internos\n' + clean(crashes, [os.homedir(), os.userInfo().username]));
  return parts.join('\n\n') + '\n';
}

/** Apunta los fallos internos para el informe. Una promesa perdida no detiene el servicio; una excepción sí. */
export function watch(dir) {
  const file = path.join(dir, 'fallos.log');
  const write = e => {
    console.error(e);
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 1e5) fs.renameSync(file, file + '.1');
      fs.appendFileSync(file, `${new Date().toISOString()} ${e?.stack ?? e}\n`, { mode: 0o600 });
    } catch {}
  };
  process.on('unhandledRejection', write);
  process.on('uncaughtException', e => { write(e); process.exit(1); });
}
