// Lo que se delega en herramientas que Windows trae de serie: FTP (curl) y la sesión de Windows (.NET).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';

const CURL = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe') : 'curl';
const q = v => '"' + String(v).replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** La configuración va por la entrada estándar: así las claves no se ven en la lista de procesos. */
function run(options, signal) {
  const p = spawn(CURL, ['-q', '-K', '-'], { windowsHide: true, signal });
  let err = '';
  p.stderr.on('data', b => { err = (err + b).slice(-500); });
  p.stdin.on('error', () => {});
  const exit = new Promise(r => { p.on('error', e => r(e)); p.on('close', code => r(code)); });
  p.stdin.end(['silent', 'show-error', 'globoff', 'connect-timeout = 30', ...options].join('\n') + '\n');
  return { p, async check(statusOf = {}) {
    const code = await exit;
    if (code === 0) return;
    if (code instanceof Error) throw code.code === 'ENOENT' ? new Error('No se encontró curl, necesario para este enlace') : code;
    const e = new Error(CODES[code] ?? 'La conexión falló: ' + (err.trim().replace(/^curl: \(\d+\) /, '') || code));
    e.status = statusOf[code] ?? statusOf.any;
    if (code === 6) e.code = 'ENOTFOUND';
    if (code === 7) e.code = 'ECONNREFUSED';
    if ([18, 28, 35, 52, 55, 56].includes(code)) e.code = 'lost';
    throw e;
  } };
}
const CODES = { 9: 'El servidor FTP no da acceso a esa carpeta. Revisa la dirección y el usuario.', 28: 'El servidor no responde. Comprueba tu conexión a Internet o inténtalo más tarde.', 60: 'El certificado del servidor no es válido, así que no se descarga por seguridad. Comprueba la fecha y la hora del equipo; si están bien, el problema es del sitio.', 67: 'El servidor FTP rechazó el usuario o la contraseña. Revísalos en «Sitios con contraseña».', 78: 'El archivo ya no existe en el servidor. Busca un enlace nuevo en la página de origen.' };

function stream(job, first, statusOf) {
  const r = Readable.from((async function* () {
    if (first?.length) yield first;
    for await (const c of job.p.stdout) yield c;
    await job.check(statusOf);
  })(), { objectMode: false });
  const destroy = r.destroy.bind(r);
  r.destroy = e => { job.p.kill(); return destroy(e); };
  r.on('error', () => {});
  return r;
}

export const isFtp = u => /^ftp(s|es)?:/i.test(u);

function ftpOptions(url, login, proxy) {
  const u = new URL(url), explicit = u.protocol === 'ftpes:';
  const name = decodeURIComponent(u.username) || login?.user, pass = u.username ? decodeURIComponent(u.password) : login?.password;
  return ['proto = "=ftp,ftps"', 'url = ' + q(url.replace(/^ftpes:/i, 'ftp:').replace(/^(ftps?:\/\/)[^/@]*@/i, '$1')),
    ...(explicit ? ['ssl-reqd'] : []), ...(name ? ['user = ' + q(`${name}:${pass ?? ''}`)] : []),
    ...(proxy ? ['proxy = ' + q(proxy), 'proxytunnel'] : [])];
}

/** Tamaño y fecha de un archivo FTP. */
export async function ftpInfo(url, { login, signal, proxy } = {}) {
  const job = run([...ftpOptions(url, login, proxy), 'head', 'max-time = 60'], signal);
  let out = '';
  job.p.stdout.on('data', b => { out += b; });
  await job.check({ 67: 401, 78: 404, 9: 404 });
  const get = n => new RegExp(`^${n}: *(.+?)\\r?$`, 'im').exec(out)?.[1];
  const len = get('Content-Length');
  return { total: len == null ? null : +len, validator: get('Last-Modified') ?? null, resumable: len != null && /bytes/i.test(get('Accept-ranges') ?? '') };
}

export function ftpOpen(url, { range, login, signal, proxy } = {}) {
  const job = run([...ftpOptions(url, login, proxy), ...(range ? [`range = "${range[0]}-${range[1]}"`] : [])], signal);
  // La consulta previa ya entró: un rechazo ahora suele ser el tope de conexiones del servidor.
  const res = stream(job, null, { 78: 404, 9: 404, 8: 503, 67: 503, 28: 503 });
  res.statusCode = range ? 206 : 200;
  res.headers = range ? { 'content-range': `bytes ${range[0]}-${range[1]}/*` } : {};
  return res;
}

// El curl de Windows no incluye NTLM y sin dominio no puede usar la sesión; el cliente .NET cubre los dos casos.
// El guion es fijo: la dirección y las cabeceras llegan como JSON por la entrada estándar.
const SCRIPT = `$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object Text.UTF8Encoding $false
$o=[Console]::In.ReadToEnd()|ConvertFrom-Json
Add-Type -AssemblyName System.Net.Http
$h=New-Object Net.Http.HttpClientHandler
$h.UseDefaultCredentials=$true;$h.AllowAutoRedirect=$false;$h.UseCookies=$false
if($o.proxy){$h.Proxy=New-Object Net.WebProxy $o.proxy}
$c=New-Object Net.Http.HttpClient $h
$c.Timeout=[Threading.Timeout]::InfiniteTimeSpan
$q=New-Object Net.Http.HttpRequestMessage 'GET',$o.url
foreach($p in $o.headers.PSObject.Properties){[void]$q.Headers.TryAddWithoutValidation($p.Name,[string]$p.Value)}
try{$r=$c.SendAsync($q,'ResponseHeadersRead').GetAwaiter().GetResult()}catch{[Console]::Error.Write($_.Exception.GetBaseException().Message);exit 7}
$t='HTTP/1.1 '+[int]$r.StatusCode+[char]13+[char]10
foreach($l in @($r.Headers)+@($r.Content.Headers)){$t+=$l.Key+': '+($l.Value -join ', ')+[char]13+[char]10}
$b=[Text.Encoding]::UTF8.GetBytes($t+[char]13+[char]10)
$s=[Console]::OpenStandardOutput();$s.Write($b,0,$b.Length);$s.Flush()
$r.Content.CopyToAsync($s).GetAwaiter().GetResult();$s.Flush()`;

/** Petición HTTP autenticada con la sesión de Windows (Kerberos, o NTLM si el servidor no lo ofrece). */
export async function negotiate(u, { headers, signal, proxy, timeout = 30000 }) {
  if (process.platform !== 'win32') throw new Error('La sesión de Windows solo está disponible en Windows');
  const p = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, signal });
  let err = '';
  p.stderr.on('data', b => { err = (err + b).slice(-500); });
  p.stdin.on('error', () => {});
  const exit = new Promise(r => { p.on('error', r); p.on('close', r); });
  const check = async () => {
    const code = await exit;
    if (code === 0) return;
    if (code instanceof Error) throw code;
    throw Object.assign(new Error('La conexión falló: ' + (err.trim() || code)), code === 7 ? { code: 'ECONNREFUSED' } : {});
  };
  p.stdin.end(JSON.stringify({ url: u.href, headers, proxy: proxy || null }));
  const timer = setTimeout(() => p.kill(), timeout);
  try {
    let buf = Buffer.alloc(0), end;
    const it = p.stdout[Symbol.asyncIterator]();
    while ((end = buf.indexOf('\r\n\r\n')) < 0) {
      const { value, done } = await it.next();
      if (done) { await check(); throw new Error('El servidor no responde. Comprueba tu conexión a Internet o inténtalo más tarde.'); }
      buf = Buffer.concat([buf, value]);
    }
    const [first, ...lines] = buf.toString('utf8', 0, end).split('\r\n'), h = {};
    for (const l of lines) { const i = l.indexOf(':'); h[l.slice(0, i).toLowerCase()] ??= l.slice(i + 1).trim(); }
    const res = stream({ p: { stdout: { [Symbol.asyncIterator]: () => it }, kill: () => p.kill() }, check }, buf.subarray(end + 4));
    return Object.assign(res, { statusCode: +first.split(' ')[1], headers: h });
  } finally { clearTimeout(timer); }
}
