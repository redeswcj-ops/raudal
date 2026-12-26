/** Lectura de listas de vídeo HLS y DASH: qué calidades y pistas ofrecen y qué trozos hay que bajar. Sin red ni disco. */

export const isHls = (url, type = '') => /\.m3u8($|[?#])/i.test(url) || (/mpegurl/i.test(type) && !/\.m3u($|[?#])/i.test(url));
export const isDash = (url, type = '') => /\.mpd($|[?#])/i.test(url) || /dash\+xml/i.test(type);
export const isVideo = (url, type) => isHls(url, type) || isDash(url, type);

export class VideoError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const drm = () => new VideoError('drm', 'Este vídeo está protegido contra copia (DRM) y no se puede guardar.');
const live = () => new VideoError('live', 'Es una emisión en directo. Se podrá guardar cuando termine y el sitio publique el vídeo completo.');
const unknown = () => new VideoError('manifest', 'La dirección no contiene un vídeo que se pueda guardar. Puede haber caducado: vuelve a abrir la página del vídeo.');

const abs = (u, base) => new URL(u, base).href;
const AUDIO = /^(mp4a|ac-3|ec-3|ac-4|opus|vorbis|flac|alac|mp3|dts)/i;
const list = s => (s ?? '').split(',').map(c => c.trim()).filter(Boolean);
const onlyAudio = codecs => codecs.length > 0 && codecs.every(c => AUDIO.test(c));

/**
 * Devuelve lo que ofrece el vídeo. `text` es el contenido de la dirección `url`.
 * videos: [{ id, height, bandwidth, fps, hdr, codecs }], audios y subs: [{ id, lang, name, default }]
 */
export function parse(text, url) {
  if (/^\uFEFF?\s*#EXTM3U/.test(text)) return hls(text, url);
  if (/<MPD[\s>]/.test(text)) return dash(text, url);
  throw unknown();
}

const same = (a, b) => a.id === b.id;
const unique = xs => xs.filter((x, i) => xs.findIndex(y => same(x, y)) === i);
/** De mejor a peor; a igual altura, primero lo que se ve en cualquier equipo. */
const order = (a, b) => (b.height ?? 0) - (a.height ?? 0) || !!a.hdr - !!b.hdr || (b.fps ?? 0) - (a.fps ?? 0) || common(b) - common(a) || b.bandwidth - a.bandwidth;
const common = v => +(!v.codecs.length || v.codecs.some(c => /^avc/i.test(c)));

/** Elige las pistas: lo que pidió la persona o, si no dijo nada, la mejor calidad que no pase de `max`. */
export function choose(info, want = {}, max = 0) {
  const { videos, audios, subs } = info;
  let video = null;
  if (want.quality !== 'audio' || !info.audioOnly) {
    const height = +/^(\d+)/.exec(want.quality ?? '')?.[1] || 0;
    video = videos.find(v => v.id === want.quality) ?? (height ? videos.find(v => v.height === height) : null)
      ?? (max ? videos.find(v => v.height && v.height <= max) ?? videos.at(-1) : videos[0]) ?? null;
  }
  const audio = audios.find(a => a.id === want.audio) ?? audios.find(a => a.default) ?? audios[0] ?? null;
  return { video, audio, subs: subs.filter(s => want.subs?.includes(s.id)) };
}

/* ---------- HLS ---------- */

function attrs(s) {
  const o = {};
  for (const m of s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) o[m[1]] = m[2].replace(/^"|"$/g, '');
  return o;
}

function hls(text, url) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const base = { format: 'hls', duration: null, audios: [], subs: [], audioOnly: false };
  if (!lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
    if (!lines.some(l => l.startsWith('#EXTINF'))) throw unknown();
    const { duration } = hlsMedia(text, url); // aquí se descubren también el directo y el DRM
    return { ...base, duration, videos: [{ id: 'original', height: null, bandwidth: 0, codecs: [], uri: url }], text };
  }
  if (lines.some(l => l.startsWith('#EXT-X-SESSION-KEY') && isDrm(attrs(l)))) throw drm();
  const media = [], variants = [];
  lines.forEach((l, i) => {
    if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(l);
      media.push({
        id: `${a.LANGUAGE ?? ''}|${a.NAME ?? ''}`, lang: a.LANGUAGE ?? '', name: a.NAME ?? '', default: a.DEFAULT === 'YES',
        type: a.TYPE, group: a['GROUP-ID'], uri: a.URI && abs(a.URI, url),
      });
    } else if (l.startsWith('#EXT-X-STREAM-INF:')) {
      const uri = lines.slice(i + 1).find(x => !x.startsWith('#'));
      if (!uri) return;
      const a = attrs(l), [w, h] = (a.RESOLUTION ?? '').split('x').map(Number);
      variants.push({
        height: h ? Math.min(w, h) : null, bandwidth: +a.BANDWIDTH || 0, average: +a['AVERAGE-BANDWIDTH'] || 0, fps: Math.round(+a['FRAME-RATE']) || null,
        hdr: /PQ|HLG/.test(a['VIDEO-RANGE'] ?? ''), codecs: list(a.CODECS), audio: a.AUDIO, subs: a.SUBTITLES, uri: abs(uri, url),
      });
    }
  });
  for (const v of variants) v.id = `${v.height ?? 0}p@${v.bandwidth}${v.codecs.length ? '/' + v.codecs.join('+') : ''}`;
  let videos = unique(variants.filter(v => v.height || !onlyAudio(v.codecs))).sort(order);
  const sound = variants.filter(v => !v.height && onlyAudio(v.codecs)).sort((a, b) => b.bandwidth - a.bandwidth);
  const audios = media.filter(m => m.type === 'AUDIO'), subs = media.filter(m => m.type === 'SUBTITLES' && m.uri);
  if (!videos.length) videos = sound;
  if (!videos.length) throw unknown();
  return {
    ...base, videos, audios: unique(audios), subs: unique(subs), media, sound,
    audioOnly: videos !== sound && (sound.length > 0 || audios.some(a => a.uri)),
  };
}

const isDrm = k => k.METHOD && k.METHOD !== 'NONE' && (k.METHOD !== 'AES-128' || (k.KEYFORMAT && k.KEYFORMAT !== 'identity'));

/** Trozos de una lista HLS sencilla. Cada grupo empieza donde cambian la cabecera o los tiempos. */
export function hlsMedia(text, url) {
  if (!/^\uFEFF?\s*#EXTM3U/.test(text)) throw unknown();
  const parts = [];
  let n = 0, dur = 0, range = null, key = null, map = null, group = 0, fresh = true, at = {}, duration = 0, ended = false;
  const bytes = (s, uri) => {
    const [len, off] = s.split('@').map(Number);
    const start = Number.isFinite(off) ? off : at[uri] ?? 0;
    at[uri] = start + len;
    return [start, start + len];
  };
  for (const l of text.split(/\r?\n/).map(l => l.trim())) {
    if (!l) continue;
    const v = l.slice(l.indexOf(':') + 1);
    if (l.startsWith('#EXTINF:')) dur = parseFloat(v) || 0;
    else if (l.startsWith('#EXT-X-BYTERANGE:')) range = v;
    else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) n = +v || 0;
    else if (l.startsWith('#EXT-X-PLAYLIST-TYPE:')) ended ||= v === 'VOD';
    else if (l === '#EXT-X-ENDLIST') ended = true;
    else if (l === '#EXT-X-DISCONTINUITY') { if (!fresh) { group++; fresh = true; } }
    else if (l.startsWith('#EXT-X-KEY:')) {
      const a = attrs(v);
      if (isDrm(a)) throw drm();
      key = a.METHOD === 'AES-128' ? { url: abs(a.URI, url), iv: a.IV ? a.IV.replace(/^0x/i, '').padStart(32, '0') : null } : null;
    } else if (l.startsWith('#EXT-X-MAP:')) {
      const a = attrs(v), uri = abs(a.URI, url);
      const next = { url: uri, range: a.BYTERANGE ? bytes(a.BYTERANGE.includes('@') ? a.BYTERANGE : a.BYTERANGE + '@0', uri) : null, key: key?.iv ? key : null, dur: 0, init: true };
      if (map && (map.url !== next.url || String(map.range) !== String(next.range)) && !fresh) { group++; fresh = true; }
      map = next;
    } else if (!l.startsWith('#')) {
      const uri = abs(l, url);
      if (fresh && map) parts.push({ ...map, group });
      fresh = false;
      parts.push({ url: uri, range: range ? bytes(range, uri) : null, key: key && { url: key.url, iv: key.iv ?? n.toString(16).padStart(32, '0') }, dur, group });
      n++; duration += dur; range = null;
    }
  }
  if (!parts.length) throw unknown();
  if (!ended) throw live();
  return { parts, duration };
}

/** Listas que hay que leer para bajar lo elegido: [{ type, uri, lang, name, codecs }] */
function hlsTracks(info, { video, audio, subs }) {
  const pick = (m, group) => info.media.find(x => x.type === m.type && same(x, m) && x.group === group) ?? m;
  const tracks = [];
  if (!video) {
    const best = audio && info.media.filter(m => m.type === 'AUDIO' && same(m, audio) && m.uri).at(-1);
    const s = best ?? info.sound[0];
    return [{ type: 'audio', uri: s.uri, lang: s.lang, name: s.name, codecs: s.codecs?.length ? s.codecs : [] }];
  }
  const a = audio && video.audio ? pick(audio, video.audio) : null;
  const apart = a?.uri && a.uri !== video.uri;
  tracks.push({ type: onlyAudio(video.codecs) ? 'audio' : 'video', uri: video.uri, codecs: video.codecs, muxed: !apart, height: video.height, lang: apart ? '' : a?.lang });
  if (apart) tracks.push({ type: 'audio', uri: a.uri, lang: a.lang, name: a.name, codecs: video.codecs.filter(c => AUDIO.test(c)) });
  for (const s of subs) { const m = video.subs ? pick(s, video.subs) : s; tracks.push({ type: 'subs', uri: m.uri, lang: m.lang, name: m.name, format: 'vtt', codecs: [] }); }
  return tracks;
}

/* ---------- DASH ---------- */

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = s => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENT[n] ?? m);
/** Lector de XML mínimo: etiquetas, atributos y texto; los prefijos de espacio de nombres se ignoran. */
export function xml(text) {
  const root = { tag: '', at: {}, kids: [], text: '' }, stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of text.matchAll(re)) {
    const top = stack.at(-1);
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const node = { tag: m[3].replace(/^.*:/, ''), at: {}, kids: [], text: '' };
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.at[a[1]] = plain(a[2] ?? a[3]);
      top.kids.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) {
      const s = plain(m[6]);
      top.text += s;
      top.kids.push({ tag: '#', at: {}, kids: [], text: s });
    }
  }
  return root;
}
const kids = (n, tag) => n?.kids.filter(k => k.tag === tag) ?? [];
const kid = (n, tag) => n?.kids.find(k => k.tag === tag);
const seconds = s => {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(s ?? '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : null;
};

function dash(text, url) {
  const mpd = kid(xml(text), 'MPD');
  if (!mpd) throw unknown();
  if (mpd.at.type === 'dynamic') throw live();
  const base = (n, from) => { const b = kid(n, 'BaseURL')?.text.trim(); return b ? abs(b, from) : from; };
  const root = base(mpd, url), total = seconds(mpd.at.mediaPresentationDuration);
  const nodes = kids(mpd, 'Period');
  let clock = 0, hidden = false;
  const periods = nodes.map((p, i) => {
    const start = seconds(p.at.start) ?? clock, next = seconds(nodes[i + 1]?.at.start);
    const duration = seconds(p.at.duration) ?? (next != null ? next - start : total != null ? total - start : null);
    clock = start + (duration ?? 0);
    const from = base(p, root), reps = [];
    for (const set of kids(p, 'AdaptationSet')) {
      if (kids(set, 'EssentialProperty').some(e => /trickmode|thumbnail/i.test(e.at.schemeIdUri ?? ''))) continue;
      const setBase = base(set, from);
      for (const r of kids(set, 'Representation')) {
        const g = k => r.at[k] ?? set.at[k], mime = g('mimeType') ?? '', codecs = list(g('codecs'));
        const kind = /^(video|audio|text)$/.exec(set.at.contentType ?? '')?.[1] ?? (/^(video|audio|text)\//.exec(mime)?.[1] ?? (/ttml/.test(mime) ? 'text' : null));
        if (!kind) continue;
        if (kid(set, 'ContentProtection') || kid(r, 'ContentProtection')) { hidden = true; continue; }
        const format = kind !== 'text' ? null : /vtt/.test(mime) ? 'vtt' : /ttml/.test(mime) ? 'ttml' : 'no';
        if (format === 'no') continue; // subtítulos dentro de MP4: no hay forma sencilla de leerlos
        const w = +g('width') || 0, h = +g('height') || 0, fr = (g('frameRate') ?? '').split('/').map(Number);
        const lang = set.at.lang ?? r.at.lang ?? '', label = kid(set, 'Label')?.text.trim() ?? set.at.label ?? '';
        const role = kids(set, 'Role').map(x => x.at.value);
        const v = {
          kind, format, codecs, lang, name: label || role.find(x => x && x !== 'main' && x !== 'subtitle') || '', default: role.includes('main'),
          height: h && w ? Math.min(w, h) : h || null, bandwidth: +r.at.bandwidth || 0, fps: Math.round(fr[0] / (fr[1] || 1)) || null,
          hdr: [...kids(set, 'SupplementalProperty'), ...kids(set, 'EssentialProperty')].some(e => /TransferCharacteristics/.test(e.at.schemeIdUri ?? '') && /^(16|18)$/.test(e.at.value)),
          rep: r.at.id ?? '', webm: /webm/.test(mime),
        };
        v.id = kind === 'video' ? `${v.height ?? 0}p@${v.bandwidth}#${v.rep}` : `${lang}|${v.name}`;
        v.plan = () => dashParts({ r, set, p, base: base(r, setBase), duration, v });
        reps.push(v);
      }
    }
    return { reps, duration };
  }).filter(p => p.reps.length);
  if (!periods.length) throw hidden ? drm() : unknown();
  // Se ofrecen las pistas del periodo más largo: los cortos suelen ser anuncios o cabeceras.
  const main = periods.reduce((a, b) => (b.duration ?? 0) > (a.duration ?? 0) ? b : a);
  const by = k => main.reps.filter(r => r.kind === k);
  if (hidden && !by('video').length) throw drm();
  const audio = by('audio').sort((a, b) => +/^mp4a|^$/.test(b.codecs[0] ?? '') - +/^mp4a|^$/.test(a.codecs[0] ?? '') || b.bandwidth - a.bandwidth);
  const videos = by('video').length ? unique(by('video')).sort(order) : audio;
  if (!videos.length) throw unknown();
  return {
    format: 'dash', duration: total ?? clock, videos, audios: videos === audio ? [] : unique(audio), subs: unique(by('text')),
    audioOnly: videos !== audio && audio.length > 0, periods,
  };
}

function template(s, r, number, time) {
  return s.replace(/\$(RepresentationID|Number|Bandwidth|Time)?(?:%0(\d+)d)?\$/g, (_, k, w) => {
    if (!k) return '$';
    const v = k === 'Number' ? number : k === 'Time' ? time : k === 'Bandwidth' ? r.at.bandwidth : r.at.id;
    return w ? String(v).padStart(+w, '0') : String(v);
  });
}
const span = s => { const m = /^(\d+)-(\d+)$/.exec(s ?? ''); return m && [+m[1], +m[2] + 1]; };

function dashParts({ r, set, p, base, duration, v }) {
  const chain = tag => [p, set, r].map(n => kid(n, tag)).filter(Boolean);
  const merged = tag => { const c = chain(tag); return c.length ? { at: Object.assign({}, ...c.map(n => n.at)), find: t => c.map(n => kid(n, t)).filter(Boolean).at(-1), kids: c.at(-1).kids } : null; };
  const tpl = merged('SegmentTemplate'), lst = merged('SegmentList'), one = merged('SegmentBase');
  const s = tpl ?? lst ?? one, scale = +s?.at.timescale || 1, offset = (+s?.at.presentationTimeOffset || 0) / scale;
  const parts = [];
  const times = []; // [inicio, duración] de cada trozo, en unidades de la lista
  const line = s?.find('SegmentTimeline');
  if (line) {
    const end = duration != null ? (duration + offset) * scale : null, ss = kids(line, 'S');
    let t = 0;
    ss.forEach((x, i) => {
      t = x.at.t != null ? +x.at.t : t;
      const d = +x.at.d, stop = +ss[i + 1]?.at.t || end;
      let n = +x.at.r || 0;
      if (n < 0) n = d && stop ? Math.ceil((stop - t) / d) - 1 : 0;
      for (let k = 0; k <= n && d > 0; k++) { times.push([t, d]); t += d; }
    });
  }
  const first = +(s?.at.startNumber ?? 1);
  if (tpl) {
    if (!line) {
      const d = +tpl.at.duration;
      if (!d || !duration) throw unknown();
      for (let i = 0, n = Math.ceil(duration * scale / d - 1e-6); i < n; i++) times.push([i * d, d]);
    }
    const init = tpl.at.initialization;
    if (init) parts.push({ url: abs(template(init, r), base), dur: 0, init: true });
    times.forEach(([t, d], i) => parts.push({ url: abs(template(tpl.at.media, r, first + i, t), base), dur: d / scale }));
  } else if (lst) {
    const init = lst.find('Initialization');
    if (init) parts.push({ url: init.at.sourceURL ? abs(init.at.sourceURL, base) : base, range: span(init.at.range), dur: 0, init: true });
    lst.kids.filter(k => k.tag === 'SegmentURL').forEach((k, i) => parts.push({
      url: k.at.media ? abs(k.at.media, base) : base, range: span(k.at.mediaRange), dur: (times[i]?.[1] ?? +lst.at.duration ?? 0) / scale || 1,
    }));
  } else parts.push({ url: base, dur: duration ?? 1, whole: true }); // un solo archivo: se baja por partes según su tamaño
  if (!parts.some(x => !x.init)) throw unknown();
  return { parts: parts.map(x => ({ range: null, key: null, ...x })), offset, duration: duration ?? parts.reduce((n, x) => n + x.dur, 0), codecs: v.codecs };
}

function dashTracks(info, { video, audio, subs }) {
  const wanted = [];
  const alone = info.videos[0].kind === 'audio';
  if (video) wanted.push({ type: alone ? 'audio' : 'video', v: video, muxed: !audio });
  if (audio && !alone) wanted.push({ type: 'audio', v: audio });
  for (const s of subs) wanted.push({ type: 'subs', v: s });
  return wanted.map(({ type, v, muxed }) => {
    const track = { type, muxed, lang: v.lang, name: v.name, codecs: v.codecs, format: v.format, height: v.height, webm: v.webm, parts: [], groups: [], offset: 0 };
    let clock = 0;
    for (const p of info.periods) {
      const near = p.reps.filter(r => r.kind === v.kind);
      const r = near.find(x => x === v) ?? near.find(x => same(x, v)) ?? near.filter(x => v.kind === 'video' || x.lang === v.lang).sort((a, b) =>
        Math.abs((a.height ?? 0) - (v.height ?? 0)) - Math.abs((b.height ?? 0) - (v.height ?? 0)) || Math.abs(a.bandwidth - v.bandwidth) - Math.abs(b.bandwidth - v.bandwidth))[0]
        ?? (type === 'audio' ? near[0] : null);
      if (r) {
        const { parts, offset, duration } = r.plan(), group = track.groups.length;
        track.groups.push({ duration, at: clock });
        if (!group) track.offset = offset;
        track.parts.push(...parts.map(x => ({ ...x, group })));
      }
      clock += p.duration ?? 0;
    }
    return track;
  });
}

/** Lista completa de trozos de cada pista elegida. `read(url)` devuelve el texto de una lista HLS. */
export async function tracks(info, choice, read) {
  if (info.format === 'dash') return dashTracks(info, choice);
  return Promise.all(hlsTracks(info, choice).map(async t => {
    const { parts } = hlsMedia(info.text ?? await read(t.uri), t.uri);
    const groups = [];
    for (const x of parts) (groups[x.group] ??= { duration: 0 }).duration += x.dur;
    return { ...t, parts, groups, offset: 0 };
  }));
}

/* ---------- Subtítulos ---------- */

const clock = s => { const p = s.replace(',', '.').split(':').map(Number); return p.reduce((n, x) => n * 60 + x, 0); };
const stamp = t => { const ms = Math.max(0, Math.round(t * 1000)), p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`; };

/** Frases de un trozo WebVTT. Con `X-TIMESTAMP-MAP`, los tiempos son los del vídeo original (`mapped`). */
export function vttCues(text) {
  const map = /X-TIMESTAMP-MAP=(.*)/.exec(text)?.[1];
  const shift = map ? (+/MPEGTS:(\d+)/.exec(map)?.[1] || 0) / 90000 - clock(/LOCAL:([\d:.]+)/.exec(map)?.[1] ?? '0') : 0;
  const cues = [];
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const m = /(?:^|\n)((?:\d+:)?\d+:\d+[.,]\d+)[ \t]+-->[ \t]+((?:\d+:)?\d+:\d+[.,]\d+)[^\n]*\n([\s\S]+)/.exec(block);
    if (m) cues.push({ from: clock(m[1]) + shift, to: clock(m[2]) + shift, text: m[3].trim(), mapped: !!map });
  }
  return cues;
}

/** Frases de un archivo TTML (el formato habitual en DASH). */
export function ttmlCues(text) {
  const doc = kid(xml(text), 'tt'), cues = [];
  if (!doc) return cues;
  const at = Object.fromEntries(Object.entries(doc.at).map(([k, v]) => [k.replace(/^.*:/, ''), v]));
  const fps = +at.frameRate || 30, ticks = +at.tickRate || 1;
  const time = s => {
    const m = /^([\d.]+)(h|ms|m|s|f|t)$/.exec(s ?? '');
    if (m) return +m[1] * { h: 3600, m: 60, s: 1, ms: 0.001, f: 1 / fps, t: 1 / ticks }[m[2]];
    const p = (s ?? '').split(':');
    return p.length === 4 ? clock(p.slice(0, 3).join(':')) + +p[3] / fps : s ? clock(s) : null;
  };
  const words = n => n.tag === 'br' ? '\n' : n.tag === '#' ? n.text.replace(/\s+/g, ' ') : n.kids.map(words).join('');
  const walk = (n, from) => {
    const start = from + (time(n.at.begin) ?? 0);
    if (n.tag === 'p' && n.at.begin != null) {
      const to = n.at.end != null ? from + time(n.at.end) : start + (time(n.at.dur) ?? 2), t = words(n).trim();
      if (t) cues.push({ from: start, to, text: t.replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n'), mapped: false });
    } else for (const k of n.kids) walk(k, start);
  };
  walk(doc, 0);
  return cues;
}

/** Une las frases en un solo WebVTT, sin las que se repiten entre trozos vecinos. */
export function vtt(cues) {
  const seen = new Set(), out = [];
  for (const c of [...cues].sort((a, b) => a.from - b.from)) {
    const key = `${stamp(c.from)}|${c.text}`;
    if (c.to <= 0 || c.to <= c.from || seen.has(key)) continue;
    seen.add(key);
    out.push(`${stamp(c.from)} --> ${stamp(c.to)}\n${c.text}\n`);
  }
  return 'WEBVTT\n\n' + out.join('\n');
}
