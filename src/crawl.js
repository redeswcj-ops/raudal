import { setTimeout as sleep } from 'node:timers/promises';
import { HttpError, isCheck, open } from './net.js';
import { categoryOf, isHttp } from './util.js';
import { isVideo } from './manifest.js';

const AGENT = 'Mozilla/5.0 Raudal';
const PAGE = /(\/|\/[^./]*|\.(html?|php|aspx?|jsp|cgi))$/i;
const PAUSE_MS = 200; // cortesía entre páginas

export function linksIn(html, base) {
  const b = /<base\s[^>]*href\s*=\s*["']?([^"'\s>]+)/i.exec(html);
  if (b) try { base = new URL(b[1], base).href; } catch {}
  const found = new Set();
  for (const m of html.matchAll(/\b(?:href|src|poster|data-(?:src|href|url|file|link|download(?:-url)?))\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi)) {
    try {
      const u = new URL((m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, '&'), base);
      u.hash = '';
      if (isHttp(u.href)) found.add(u.href);
    } catch {}
  }
  // Muchas páginas llevan el archivo en un guion o en el texto y no en un enlace: valen las direcciones que acaban en un tipo conocido.
  for (const m of html.replace(/\\u002f|\\\//gi, '/').replace(/\\u0026|&amp;/gi, '&').matchAll(/\bhttps?:\/\/[^\s"'<>\\`]+/gi)) {
    try {
      const u = new URL(m[0].replace(/&quot;.*|[).,;:!?\]}]+$/g, ''));
      u.hash = '';
      if (categoryOf(u.pathname) !== 'Otros' || isVideo(u.href)) found.add(u.href);
    } catch {}
  }
  return [...found];
}

/** Reglas de robots.txt para todos los agentes: gana la regla más larga; a igualdad, permitir. */
export function robotsRules(text) {
  const rules = [];
  let ours = false, inRules = true;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const key = m[1].toLowerCase(), v = m[2].trim();
    if (key === 'user-agent') { if (inRules) ours = false; inRules = false; ours ||= v === '*'; continue; }
    inRules = true;
    if (ours && v) rules.push({ allow: key === 'allow', len: v.length, re: new RegExp('^' + v.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$')) });
  }
  return p => {
    const hit = rules.filter(r => r.re.test(p)).sort((a, b) => b.len - a.len || b.allow - a.allow)[0];
    return !hit || hit.allow;
  };
}

/** Contenido de una página; html es null si la dirección lleva a otra cosa. */
export async function text(url, net, signal) {
  const r = await open(url, { ...net, signal, headers: { 'User-Agent': AGENT, ...net?.headers } });
  if (isCheck(r.res.headers)) { r.res.destroy(); throw new HttpError(r.res.statusCode, r.res.headers); }
  if (r.res.statusCode !== 200) { r.res.destroy(); throw Object.assign(new Error('La página respondió HTTP ' + r.res.statusCode), { status: r.res.statusCode }); }
  if (!/html|text\/plain|^$/.test(r.res.headers['content-type'] ?? '')) { r.res.destroy(); return { url: r.url, html: null }; }
  let html = '';
  r.res.setEncoding('utf8');
  for await (const c of r.res) { html += c; if (html.length > 5e6) break; }
  return { url: r.url, html };
}

/**
 * Recorre un sitio por niveles, sin salir de su servidor y respetando robots.txt.
 * depth 0 = solo la página indicada. `progress` se actualiza sobre la marcha.
 */
export async function crawl(start, { depth = 0, maxPages = 200, below = false, net, signal, progress = {} } = {}) {
  if (!isHttp(start)) throw new Error('Escribe una dirección web completa');
  const found = new Set(), seen = new Set([start]);
  const first = await text(start, net, signal);
  const origin = new URL(first.url).origin, folder = first.url.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
  seen.add(first.url);
  const allowed = depth ? await text(origin + '/robots.txt', net, signal).then(r => robotsRules(r.html ?? ''), () => () => true) : null;
  let level = [first.url], cached = first;
  progress.pages = 0;
  for (let d = 0; d <= depth && level.length; d++) {
    const next = [];
    for (const url of level) {
      if (signal?.aborted || progress.pages >= maxPages || found.size >= 5000) break;
      let page = cached; cached = null;
      if (!page) {
        await sleep(PAUSE_MS);
        try { page = await text(url, net, signal); } catch { continue; }
      }
      progress.pages++;
      if (page.html == null || new URL(page.url).origin !== origin) continue;
      for (const l of linksIn(page.html, page.url)) {
        found.add(l);
        const u = new URL(l);
        if (seen.has(l) || u.origin !== origin || !PAGE.test(u.pathname) || (below && !l.startsWith(folder)) || !allowed?.(u.pathname + u.search)) continue;
        seen.add(l); next.push(l);
      }
      progress.links = found.size;
    }
    level = next;
  }
  return [...found].slice(0, 5000);
}
