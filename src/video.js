import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { HttpError, LostError, contentRange, isTransient, open, probe, via } from './net.js';
import { choose, hlsMedia, parse, tracks, ttmlCues, vtt, vttCues, VideoError } from './manifest.js';
import { nameFromUrl, readJson, safeName, uniquePath, writeJson } from './util.js';

const CHUNK = 4 * 1048576, BATCH = 64 * 1048576, MAX_LIST = 32 * 1048576;
const CHANGED = 'El vídeo cambió en el servidor. Pulsa «Reiniciar» para bajarlo de nuevo.';
const LOST = 'La conexión se cortó. Comprueba tu conexión a Internet.';

/** Descarga un texto (lista de vídeo o subtítulos). */
export async function readText(url, headers, settings, signal) {
  const r = await open(url, { headers, signal, ...via(settings) });
  if (r.res.statusCode >= 400) { r.res.destroy(); throw new HttpError(r.res.statusCode, r.res.headers); }
  const chunks = [];
  let n = 0;
  for await (const c of r.res) {
    chunks.push(c);
    if ((n += c.length) > MAX_LIST) { r.res.destroy(); break; }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), url: r.url };
}

/** Qué calidades y pistas ofrece un vídeo, para elegir antes de descargar. */
export async function lookVideo(url, headers, settings, signal) {
  const r = await readText(url, headers, settings, signal), info = parse(r.text, r.url);
  const pick = choose(info, {}, settings.videoQuality);
  // Una lista maestra de HLS no dice cuánto dura: lo dice la de la calidad elegida, que también avisa si está protegido o es un directo.
  if (!info.duration && r.text.includes('#EXTM3U') && pick.video?.uri) {
    const m = await readText(pick.video.uri, headers, settings, signal);
    info.duration = hlsMedia(m.text, m.url).duration;
  }
  const line = ({ id, lang, name }) => ({ id, lang, name });
  return {
    duration: info.duration, audioOnly: info.audioOnly,
    qualities: info.videos.map(({ id, height, bandwidth, average, fps, hdr, codecs }) => ({ id, height, bandwidth, fps, hdr, size: Math.round((average || bandwidth) * info.duration / 8), most: average === 0, codec: (codecs.find(c => !/^(mp4a|[ae]c-3|opus)/i.test(c)) ?? '').split('.')[0] })),
    audios: info.audios.map(line), subs: info.subs.map(line),
    quality: pick.video?.id ?? '', audio: pick.audio?.id ?? '',
  };
}

const GENERIC = /^((master|index|playlist|manifest|main|video|stream|chunklist|media|prog_index|hls|dash|output)[-_\w]{0,12}|[-_\w]{0,4})$/i;
/** Las listas suelen llamarse «master» o «index»: dice más el sitio de donde salen. */
export function videoName(d) {
  const base = d.name ? d.name.replace(/\.(m3u8|mpd|mp4|mkv|m4a|mka|webm|ts)$/i, '') : path.parse(nameFromUrl(d.url)).name;
  return safeName(d.name || !GENERIC.test(base) ? base : `${new URL(d.url).hostname.replace(/^www\./, '')} ${base}`.trim());
}

const weight = t => ({ video: 20, audio: 2, subs: 0.1 })[t.type];

/** Baja las pistas elegidas por trozos y las une en un archivo sin recodificar. Los trozos se guardan: al reanudar no se repiten. */
export async function runVideo(dl, signal) {
  const { d, ctx } = dl, { settings } = ctx;
  const net = via(settings), headers = dl.headers();
  Object.assign(d, { kind: 'video', category: 'Video', resumable: true, total: null, segments: null, percent: d.percent ?? null });
  const read = async u => (await readText(u, headers, settings, signal)).text;

  let info;
  const load = async () => {
    const r = await readText(d.url, headers, settings, signal);
    info = parse(r.text, r.url);
    const pick = choose(info, d.video ?? {}, settings.videoQuality);
    d.video = { quality: pick.video?.id ?? 'audio', audio: pick.audio?.id ?? '', subs: pick.subs.map(s => s.id) };
    const plan = await tracks(info, pick, read);
    for (const t of plan) if (t.parts.some(p => p.whole)) t.parts = (await Promise.all(t.parts.map(async p => p.whole ? pieces(p, await size(p.url)) : [p]))).flat();
    return plan;
  };
  const size = async url => { const r = await probe(url, { headers, signal, ...net }); r.res.destroy(); return r; };
  let plan = await load(), gen = 0;
  const signature = p => p.map(t => `${t.type}:${t.lang ?? ''}:${t.height ?? ''}:${t.parts.length}:${Math.round(t.parts.reduce((n, x) => n + x.dur, 0))}:${t.parts[0].total ?? ''}`).join('|');
  const sig = signature(plan);

  if (!d.path) {
    const dir = d.dir || (settings.useCategories ? path.join(settings.dir, 'Video') : settings.dir);
    await fs.promises.mkdir(dir, { recursive: true });
    const codecs = plan.flatMap(t => t.codecs), alone = !plan.some(t => t.type === 'video');
    const free = codecs.some(c => /^(vp8|vp08|vorbis|theora)/i.test(c)) || (alone && codecs.some(c => /^(opus|flac)/i.test(c)));
    d.path = uniquePath(dir, videoName(d) + (alone ? (free ? '.mka' : '.m4a') : free ? '.mkv' : '.mp4'), ctx.taken);
    d.name = path.basename(d.path);
  }
  if (!fs.existsSync(path.dirname(d.path))) throw Object.assign(new Error(), { code: 'ENOENT' });
  const work = d.work ??= d.path + '.partes', at = f => path.join(work, f), stateFile = at('estado.json');
  await fs.promises.mkdir(work, { recursive: true });
  let state = readJson(stateFile, null);
  if (!state) { state = { sig, merged: {} }; writeJson(stateFile, state); }
  if (state.sig !== sig) throw new VideoError('changed', CHANGED);

  /* ---- trozos ---- */
  const files = new Map((await fs.promises.readdir(work)).map(f => [f, 0]));
  for (const f of files.keys()) {
    if (f.endsWith('.tmp')) await fs.promises.rm(at(f), { force: true });
    else files.set(f, (await fs.promises.stat(at(f))).size);
  }
  const name = (t, i) => `${t}-${i}.trozo`, queue = [];
  let all = 0, got = 0;
  d.received = 0;
  plan.forEach((t, ti) => t.parts.forEach((p, i) => {
    const w = p.dur * weight(t);
    all += w;
    if (i < (state.merged[ti]?.next ?? 0) || files.has(name(ti, i))) got += w; else queue.push({ t: ti, i, w });
  }));
  for (const [f, n] of files) if (/\.(trozo|pista)$/.test(f)) d.received += n;
  const progress = () => { d.percent = all ? Math.min(100, got / all * 100) : null; };
  progress();
  const tool = ctx.tool.get(); // se busca (o se baja) mientras llegan los trozos
  tool.catch(() => {});

  if (queue.length) {
    const inner = new AbortController(), stop = AbortSignal.any([signal, inner.signal]);
    const max = Math.min(32, Math.max(1, d.connections || settings.connections)), jobs = new Set();
    let alive = 0, failure, gotAt = 0, lostAt = 0, wait = ctx.respawnMs ?? 5000, refreshing = null;
    const keys = new Map();
    const key = url => {
      if (!keys.has(url)) keys.set(url, (async () => {
        const { res } = await open(url, { headers, signal: stop, ...net });
        if (res.statusCode >= 400) { res.destroy(); throw new HttpError(res.statusCode, res.headers); }
        const k = Buffer.concat(await res.toArray());
        if (k.length !== 16) throw new VideoError('drm', 'El sitio no entregó la clave de este vídeo. Puede exigir iniciar sesión, o el vídeo está protegido.');
        return k;
      })().catch(e => { keys.delete(url); throw e; }));
      return keys.get(url);
    };
    /** Los enlaces de los trozos caducan: se vuelve a leer la lista y se sigue con los nuevos. */
    const refresh = () => refreshing ??= load().then(p => {
      if (signature(p) !== sig) throw new VideoError('changed', CHANGED);
      plan = p; gen++; keys.clear();
    }).finally(() => { refreshing = null; });

    const fetchPiece = async q => {
      const p = plan[q.t].parts[q.i], conn = { ac: new AbortController(), waiting: Date.now() }, sg = AbortSignal.any([stop, conn.ac.signal]);
      const tmp = at(name(q.t, q.i) + '.tmp');
      let res, fh, n = 0;
      dl.conns.add(conn);
      try {
        const dec = p.key && crypto.createDecipheriv('aes-128-cbc', await key(p.key.url), Buffer.from(p.key.iv, 'hex'));
        conn.waiting = Date.now();
        ({ res } = await open(p.url, { headers: p.range ? { ...headers, Range: `bytes=${p.range[0]}-${p.range[1] - 1}` } : headers, signal: sg, ...net }));
        if (res.statusCode >= 400) throw new HttpError(res.statusCode, res.headers);
        if (/^text\/html/i.test(res.headers['content-type'] ?? '')) throw new HttpError(403);
        const want = p.range && p.range[1] - p.range[0];
        // Sin rangos, el servidor manda el archivo entero: se salta lo que sobra.
        let skip = p.range && res.statusCode === 200 ? p.range[0] : 0, left = want ?? Infinity;
        if (p.range && res.statusCode === 206 && contentRange(res.headers)?.start !== p.range[0]) throw new VideoError('changed', CHANGED);
        const cut = () => res.destroy(new LostError('La conexión se quedó sin datos. Comprueba tu conexión a Internet.'));
        sg.addEventListener('abort', cut, { once: true });
        if (sg.aborted) cut();
        fh = await fs.promises.open(tmp, 'w');
        for await (let c of res) {
          conn.waiting = 0;
          if (skip) { const s = Math.min(skip, c.length); skip -= s; c = c.subarray(s); }
          if (c.length > left) c = c.subarray(0, left);
          if (c.length) {
            left -= c.length; n += c.length; d.received += c.length;
            await fh.writeFile(dec ? dec.update(c) : c);
            gotAt = Date.now();
            ctx.count(c.length);
            await dl.limiter.take(c.length, sg);
            await ctx.limiter.take(c.length, sg);
          }
          if (!left) break;
          conn.waiting = Date.now();
        }
        if (want != null && left) throw new LostError(LOST);
        if (dec) try { await fh.writeFile(dec.final()); } catch { throw new LostError(LOST); }
        await fh.datasync();
        await fh.close(); fh = null;
        await fs.promises.rename(tmp, at(name(q.t, q.i)));
        got += q.w; progress();
      } catch (e) {
        d.received -= n;
        const err = conn.ac.signal.aborted && !stop.aborted ? conn.ac.signal.reason : e;
        if (err && typeof err === 'object') err.received = n > 0;
        throw err;
      } finally {
        res?.destroy();
        await fh?.close().catch(() => {});
        dl.conns.delete(conn);
      }
    };

    const worker = async () => {
      let fails = 0, failedAt = 0;
      try {
        for (let q; (q = queue.shift());) {
          const mine = gen;
          try { await fetchPiece(q); fails = 0; } catch (e) {
            queue.unshift(q);
            if (stop.aborted) throw e;
            dl.note(e);
            const st = e.status;
            if (st >= 400 && st < 500 && st !== 429 && st !== 408) {
              if (gen !== mine) continue; // otra conexión ya trajo los enlaces nuevos
              if (!q.fresh) { q.fresh = true; await refresh(); continue; }
            }
            const refused = [403, 429, 503].includes(st) || (/^ECONNRE(FUSED|SET)$/.test(e.code ?? '') && !e.received);
            if (refused && alive > 1) { lostAt = Date.now(); return; }
            if (!isTransient(e)) throw e;
            if (gotAt > failedAt) fails = 0;
            failedAt = Date.now();
            if (++fails > settings.retries) throw e;
            await sleep(e.retryAfter ?? Math.min(30000, 500 * 2 ** (fails - 1)), undefined, { signal: stop });
          }
        }
      } finally { alive--; }
    };
    const start = () => { alive++; const j = worker().catch(e => { failure ??= e; inner.abort(); }).finally(() => jobs.delete(j)); jobs.add(j); };
    const idle = ctx.idleMs ?? 30000;
    const timer = setInterval(() => {
      dl.measure();
      const now = Date.now();
      for (const c of dl.conns) if (c.waiting && now - c.waiting > idle) c.ac.abort(new LostError('La conexión se quedó sin datos. Comprueba tu conexión a Internet.'));
      if (lostAt && gotAt > lostAt && now - lostAt > wait && queue.length && !stop.aborted) {
        lostAt = now; wait = Math.min(60000, wait * 2);
        if (alive < max) start(); else lostAt = 0;
      }
    }, 500);
    try {
      for (let i = 0; i < Math.min(max, queue.length); i++) start();
      while (jobs.size) await Promise.race(jobs);
      if (failure) throw failure;
      if (queue.length) throw new LostError(LOST);
    } finally { inner.abort(); clearInterval(timer); }
  }

  /* ---- unión ---- */
  d.state = 'joining'; d.percent = 100; dl.speed = 0;
  const gone = new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }));
  gone.catch(() => {});
  signal.throwIfAborted();
  const cmd = await Promise.race([tool, gone]);
  const st = await fs.promises.statfs(work).catch(() => null);
  if (st && st.bavail * st.bsize < d.received) throw Object.assign(new Error(), { code: 'ENOSPC' });
  const media = [];
  for (const [ti, t] of plan.entries()) {
    if (t.type === 'subs') continue;
    await merge(ti, t, state, stateFile, at, i => name(ti, i), signal);
    const file = t.groups.length > 1 ? `${ti}.txt` : `${ti}.0.pista`;
    if (t.groups.length > 1) await fs.promises.writeFile(at(file), 'ffconcat version 1.0\n' + t.groups.map((g, i) => `file '${ti}.${i}.pista'\nduration ${g.duration.toFixed(3)}\n`).join(''));
    media.push({ t, file, starts: await Promise.all(t.groups.map((_, i) => startOf(cmd, at(`${ti}.${i}.pista`), signal))) });
  }
  // Cada pista puede empezar en un instante distinto: se conserva esa diferencia para que el sonido no se desplace.
  const many = media.some(m => m.t.groups.length > 1), begin = media.map(m => many ? 0 : m.starts[0] - (m.t.offset || 0)), min = Math.min(...begin);
  const inputs = media.map((m, i) => ({ t: m.t, delay: begin[i] - min, args: m.t.groups.length > 1 ? ['-f', 'concat', '-safe', '0', '-i', m.file] : ['-i', m.file] }));
  const lead = media[0];
  for (const [ti, t] of plan.entries()) {
    if (t.type !== 'subs') continue;
    const cues = [];
    for (const [i, p] of t.parts.entries()) {
      if (p.init) continue;
      const text = await fs.promises.readFile(at(name(ti, i)), 'utf8'), g = lead.t.groups.length > p.group ? p.group : 0;
      const before = lead.t.groups.slice(0, g).reduce((n, x) => n + x.duration, 0);
      for (const c of /<(\w+:)?tt[\s>]/.test(text) ? ttmlCues(text) : vttCues(text)) {
        const shift = c.mapped ? before - (many ? lead.starts[g] : min) : t.groups[p.group].at ?? 0;
        cues.push({ ...c, from: c.from + shift, to: c.to + shift });
      }
    }
    if (!cues.length) continue;
    await fs.promises.writeFile(at(`${ti}.vtt`), vtt(cues));
    inputs.push({ t, delay: 0, args: ['-f', 'webvtt', '-i', `${ti}.vtt`] });
  }
  try { await join(dl, cmd, inputs, work, dl.part, path.extname(d.path), signal); } catch (e) {
    if (signal.aborted || e.code !== 'join' || !/\.(mp4|m4a)$/.test(d.path)) throw e;
    // Hay combinaciones que no caben en un MP4; un MKV las admite todas.
    const old = dl.part, next = uniquePath(path.dirname(d.path), path.parse(d.path).name + (d.path.endsWith('.mp4') ? '.mkv' : '.mka'), ctx.taken);
    await join(dl, cmd, inputs, work, next + '.part', '.mkv', signal);
    await fs.promises.rm(old, { force: true });
    d.path = next; d.name = path.basename(next);
  }
  d.total = (await fs.promises.stat(dl.part)).size;
  delete d.received; delete d.percent;
}

/** Un archivo grande se baja por partes para usar varias conexiones y poder seguir. */
function pieces(p, { total, resumable }) {
  if (!resumable || !total || total <= CHUNK) return [{ ...p, whole: false, total }];
  const out = [];
  for (let a = 0; a < total; a += CHUNK) { const b = Math.min(total, a + CHUNK); out.push({ ...p, whole: false, total, range: [a, b], dur: p.dur * (b - a) / total }); }
  return out;
}

/** Pone los trozos en fila en un archivo por grupo y los va borrando. Si se corta, sigue donde estaba. */
async function merge(ti, t, state, stateFile, at, name, signal) {
  const m = state.merged[ti] ??= { next: 0, size: 0 };
  let group = m.next ? t.parts[m.next - 1].group : -1, fh, batch = [], n = 0;
  const save = async () => {
    if (!batch.length) return;
    await fh.datasync();
    writeJson(stateFile, state);
    for (const f of batch) await fs.promises.rm(f, { force: true });
    batch = []; n = 0;
  };
  try {
    if (group >= 0) { fh = await fs.promises.open(at(`${ti}.${group}.pista`), 'r+'); await fh.truncate(m.size); }
    while (m.next < t.parts.length) {
      signal.throwIfAborted();
      const p = t.parts[m.next];
      if (p.group !== group) {
        await save();
        await fh?.close();
        group = p.group; m.size = 0;
        fh = await fs.promises.open(at(`${ti}.${group}.pista`), 'w');
      }
      const f = at(name(m.next));
      for await (const c of fs.createReadStream(f, { highWaterMark: 1 << 20 })) {
        let off = 0;
        while (off < c.length) off += (await fh.write(c, off, c.length - off, m.size + off)).bytesWritten;
        m.size += c.length; n += c.length;
      }
      m.next++; batch.push(f);
      if (n >= BATCH) await save();
    }
    await save();
  } finally { await fh?.close().catch(() => {}); }
}

/** Instante en que empieza una pista. En el audio suelto viene en una etiqueta ID3; en lo demás lo dice ffmpeg. */
async function startOf(cmd, file, signal) {
  const fh = await fs.promises.open(file, 'r'), head = Buffer.alloc(1024);
  try { await fh.read(head, 0, head.length, 0); } finally { await fh.close(); }
  if (head.toString('latin1', 0, 3) === 'ID3') {
    const tag = 'com.apple.streaming.transportStreamTimestamp\0', i = head.indexOf(tag, 0, 'latin1');
    if (i > 0 && i + tag.length + 8 <= head.length) return Number(head.readBigUInt64BE(i + tag.length) & 0x1ffffffffn) / 90000;
  }
  const { err } = await run(cmd, ['-hide_banner', '-nostdin', '-i', file], {}, signal);
  return parseFloat(/start: (-?[\d.]+)/.exec(err)?.[1] ?? 0) || 0;
}

const LANGS = { es: 'spa', en: 'eng', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', ca: 'cat', gl: 'glg', eu: 'eus', ja: 'jpn', zh: 'zho', ko: 'kor', ru: 'rus', ar: 'ara', nl: 'nld', pl: 'pol', sv: 'swe', tr: 'tur', uk: 'ukr', cs: 'ces', da: 'dan', fi: 'fin', el: 'ell', he: 'heb', hi: 'hin', hu: 'hun', id: 'ind', no: 'nor', nb: 'nob', ro: 'ron', th: 'tha', vi: 'vie' };
const lang3 = l => { const x = (l ?? '').toLowerCase().split('-')[0]; return LANGS[x] ?? (/^[a-z]{3}$/.test(x) ? x : ''); };

async function join(dl, cmd, inputs, cwd, out, ext, signal) {
  const mp4 = /\.(mp4|m4a)$/.test(ext), args = ['-hide_banner', '-nostdin', '-y'], maps = [], extra = [];
  let a = 0, s = 0;
  const apart = inputs.some(i => i.t.type === 'audio');
  inputs.forEach(({ t, delay, args: input }, i) => {
    if (delay > 0.0005) args.push('-itsoffset', delay.toFixed(4));
    args.push(...input);
    const code = lang3(t.lang);
    if (t.type === 'video') {
      maps.push('-map', `${i}:v:0`, ...(apart ? [] : ['-map', `${i}:a?`]));
      if (t.codecs.some(c => /^(hvc1|hev1)/i.test(c)) && mp4) extra.push('-tag:v', 'hvc1');
      if (!apart && code) extra.push(`-metadata:s:a:0`, `language=${code}`);
    } else if (t.type === 'audio') {
      maps.push('-map', `${i}:a`);
      if (code) extra.push(`-metadata:s:a:${a}`, `language=${code}`);
      a++;
    } else {
      maps.push('-map', `${i}:s`);
      if (code) extra.push(`-metadata:s:s:${s}`, `language=${code}`);
      if (t.name) extra.push(`-metadata:s:s:${s}`, `title=${t.name.replace(/[\r\n]/g, ' ')}`);
      s++;
    }
  });
  args.push(...maps, '-c', 'copy', ...(s ? ['-c:s', mp4 ? 'mov_text' : 'srt'] : []), ...extra, '-strict', '-2', '-max_interleave_delta', '0', '-f', mp4 ? 'mp4' : 'matroska', 'file:' + out);
  const { code, err } = await run(cmd, args, { cwd }, signal);
  if (!code) return;
  if (/No space left/i.test(err)) throw Object.assign(new Error(), { code: 'ENOSPC' });
  throw new VideoError('join', 'ffmpeg no pudo guardar el vídeo: ' + (err.trim().split('\n').pop() || code));
}

function run(cmd, args, opts, signal) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], signal, ...opts });
    let err = '';
    p.stderr.on('data', b => { err = (err + b).slice(-8000); });
    p.on('error', no);
    p.on('close', code => signal.aborted ? no(signal.reason) : ok({ code, err }));
  });
}
