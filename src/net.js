import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { ftpInfo, ftpOpen, isFtp, negotiate } from './curl.js';
import { type1, type3, parseType2 } from './ntlm.js';

const CHECK = 'El sitio quiere comprobar que no eres un robot, y eso solo puedes hacerlo tú. Abre el enlace en el navegador y baja el archivo desde allí, o copia la dirección de la descarga y añádela a Raudal.';
/** ¿La respuesta es una comprobación de Cloudflare? Solo la resuelve una persona en su navegador. */
export const isCheck = headers => headers?.['cf-mitigated'] === 'challenge';

export class HttpError extends Error {
  constructor(status, headers = {}) {
    super(isCheck(headers) ? CHECK : `El servidor respondió HTTP ${status}`);
    this.status = status;
    if (isCheck(headers)) this.code = 'check';
    const ra = Number(headers['retry-after']);
    if (ra > 0) this.retryAfter = Math.min(ra, 300) * 1000;
  }
}

/** Fallo de la red, no del archivo: merece otro intento. */
export class LostError extends Error { code = 'lost'; }

/** Respuesta mal formada: repetirla no la arregla. */
class BadReply extends Error { code = 'reply'; constructor() { super('El servidor envió una respuesta que Raudal no puede leer. Abre el enlace en el navegador.'); } }

const NETWORK = /^(lost|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|ENETRESET|EHOSTUNREACH|EHOSTDOWN|EADDRNOTAVAIL|ETIMEDOUT|ECONN\w+|EPIPE|EPROTO|HPE_\w+|Z_\w+|ERR_STREAM_PREMATURE_CLOSE)$/;
export const isNetwork = e => NETWORK.test(e.code ?? '');
/** ¿Puede arreglarse solo con esperar? */
export const isTransient = e => e.code !== 'check' && (isNetwork(e) || e.status === 408 || e.status === 429 || (e.status >= 500 && e.status !== 501 && e.status !== 505));

const agents = new Map();
function newAgent(protocol, proxy, opts) {
  if (proxy) opts.proxyEnv = { HTTP_PROXY: proxy, HTTPS_PROXY: proxy };
  return new (protocol === 'https:' ? https : http).Agent({ keepAlive: true, ...opts });
}
function agentFor(protocol, proxy) {
  const key = protocol + '|' + (proxy || '');
  if (!agents.has(key)) agents.set(key, newAgent(protocol, proxy, { maxSockets: Infinity, maxFreeSockets: 32 }));
  return agents.get(key);
}

/** Opciones de red que salen de los ajustes. */
export const via = s => ({ proxy: s.proxy, logins: s.logins });
/** Acceso guardado para ese servidor exacto; nunca se usa en otro. */
export const loginFor = (url, logins = []) => {
  const u = new URL(url);
  return logins.find(l => l.host === u.host.toLowerCase()) ?? logins.find(l => l.host === u.hostname.toLowerCase());
};

/** Añade a la petición las cookies que da el servidor al redirigir, como hace un navegador (SharePoint las exige). */
function keepCookies(h, set) {
  if (!set?.length) return h;
  const old = Object.keys(h).find(k => /^cookie$/i.test(k)), { [old]: sent = '', ...rest } = h, jar = new Map();
  for (const c of [...sent.split(';'), ...set.map(s => s.split(';')[0])]) {
    const i = c.indexOf('=');
    if (i > 0) jar.set(c.slice(0, i).trim(), c.slice(i + 1).trim());
  }
  return { ...rest, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
}

/** GET con redirecciones. Cookie/Authorization no viajan a otro origen. */
export async function open(url, { headers = {}, signal, proxy, logins, timeout = 30000, body } = {}) {
  if (isFtp(url)) {
    const m = /bytes=(\d+)-(\d+)/.exec(headers.Range ?? '');
    return { res: ftpOpen(url, { range: m && [+m[1], +m[2]], login: loginFor(url, logins), signal, proxy }), url, headers };
  }
  let h = { 'Accept-Encoding': 'identity', Accept: '*/*', ...headers };
  for (let i = 0; i <= 10; i++) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Solo se admiten enlaces HTTP, HTTPS y FTP');
    const res = body && !i ? await once(u, h, signal, proxy, timeout, undefined, body) : await request(u, h, signal, proxy, timeout, loginFor(u, logins));
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      const next = new URL(res.headers.location, u);
      res.destroy();
      if (next.origin === u.origin) h = keepCookies(h, res.headers['set-cookie']);
      else {
        h = Object.fromEntries(Object.entries(h).filter(([k]) => !/^(cookie|authorization)$/i.test(k)));
      }
      url = next.href;
      continue;
    }
    return { res: plain(res, u), url: u.href, headers: h };
  }
  throw new Error('Demasiadas redirecciones: el enlace no lleva a ningún archivo. Ábrelo en el navegador para comprobarlo.');
}

const DECODERS = { gzip: 'createGunzip', 'x-gzip': 'createGunzip', deflate: 'createInflate', br: 'createBrotliDecompress', zstd: 'createZstdDecompress' };
/** Hay servidores que comprimen aunque se les pida que no: se descomprime, salvo si el archivo ya es un comprimido. */
function plain(res, u) {
  const make = zlib[DECODERS[res.headers['content-encoding']?.trim().toLowerCase()]];
  if (!make || res.statusCode >= 300 || /\.(gz|tgz|br|zst|svgz)$/i.test(u.pathname) || /gzip/i.test(res.headers['content-type'] ?? '')
    || /\.(gz|tgz)["']?\s*(;|$)/i.test(res.headers['content-disposition'] ?? '')) return res;
  const { 'content-encoding': _, 'content-length': _l, 'content-range': _r, ...headers } = res.headers;
  const out = pipeline(res, make(), () => {});
  out.on('error', () => {});
  return Object.assign(out, { statusCode: 200, headers });
}

async function request(u, h, signal, proxy, timeout, login) {
  if (login?.type === 'basic') {
    const auth = 'Basic ' + Buffer.from(`${login.user}:${login.password ?? ''}`).toString('base64');
    return once(u, { ...h, Authorization: auth }, signal, proxy, timeout);
  }
  if (login?.type === 'windows') return negotiate(u, { headers: h, signal, proxy, timeout });
  if (login?.type !== 'ntlm') return once(u, h, signal, proxy, timeout);
  // NTLM autentica la conexión, no la petición: las dos vueltas van por el mismo socket.
  const agent = newAgent(u.protocol, proxy, { maxSockets: 1 });
  try {
    let res = await once(u, { ...h, Authorization: 'NTLM ' + type1() }, signal, proxy, timeout, agent);
    const c = res.statusCode === 401 && /(?:^|,\s*)NTLM\s+([\w+/=]+)/i.exec(res.headers['www-authenticate'] ?? '');
    const challenge = c && parseType2(c[1]);
    if (challenge) {
      for await (const _ of res); // vaciar para reutilizar el socket
      res = await once(u, { ...h, Authorization: 'NTLM ' + type3(login, challenge) }, signal, proxy, timeout, agent);
    }
    res.on('close', () => agent.destroy());
    return res;
  } catch (e) { agent.destroy(); throw e; }
}

async function once(u, headers, signal, proxy, timeout, agent, body) {
  try { return await send(u, headers, signal, proxy, timeout, agent ?? agentFor(u.protocol, proxy), false, body); }
  catch (e) {
    if (agent || !malformed(e)) throw e;
    // Hay servidores con cabeceras mal terminadas que los navegadores aceptan. Se leen con tolerancia, en una conexión que no se reutiliza.
    const own = newAgent(u.protocol, proxy, { keepAlive: false });
    try { return await send(u, headers, signal, proxy, timeout, own, true, body); }
    catch (x) { throw malformed(x) ? new BadReply() : x; }
  }
}
/** Un corte a media cabecera también da un error HPE, pero ese sí es de la red. */
const malformed = e => /^HPE_(?!INVALID_EOF_STATE)/.test(e.code ?? '');

function send(u, headers, signal, proxy, timeout, agent, insecureHTTPParser = false, body) {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      headers, signal, agent, insecureHTTPParser, method: body ? 'POST' : 'GET',
    });
    const t = setTimeout(() => req.destroy(new LostError('El servidor no responde. Comprueba tu conexión a Internet o inténtalo más tarde.')), timeout);
    req.on('response', res => { clearTimeout(t); res.on('error', () => {}); resolve(res); });
    req.on('error', e => { clearTimeout(t); reject(e); });
    req.end(body);
  });
}

export function contentRange(headers) {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(headers['content-range'] ?? '');
  return m && { start: +m[1], end: +m[2] + 1, total: m[3] === '*' ? null : +m[3] };
}

/** Consulta tamaño, nombre y soporte de reanudación sin bajar el archivo. */
export async function probe(url, opts = {}) {
  if (isFtp(url)) {
    const info = await ftpInfo(url, { ...opts, login: loginFor(url, opts.logins) });
    return { res: { headers: {}, destroy() {} }, url, headers: opts.headers ?? {}, type: '', ...info };
  }
  let r = await open(url, { ...opts, headers: { ...opts.headers, Range: 'bytes=0-' } });
  // No entiende los rangos, o el archivo está vacío.
  if ([400, 416, 501].includes(r.res.statusCode)) { r.res.destroy(); r = await open(url, opts); }
  const { res } = r;
  if (res.statusCode !== 200 && res.statusCode !== 206) { res.destroy(); throw new HttpError(res.statusCode, res.headers); }
  return { ...r, ...describe(res) };
}

export function describe(res) {
  const cr = res.statusCode === 206 ? contentRange(res.headers) : null;
  const len = res.headers['content-length'];
  const etag = res.headers.etag;
  return {
    resumable: !!cr?.total,
    etag: etag ?? null, modified: res.headers['last-modified'] ?? null,
    total: cr?.total ?? (res.statusCode === 200 && len != null ? +len : null),
    type: (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(),
    // Las ETag débiles no garantizan igualdad byte a byte y no valen para If-Range.
    validator: etag && !etag.startsWith('W/') ? etag : res.headers['last-modified'] ?? null,
  };
}
