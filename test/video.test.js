import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Manager } from '../src/manager.js';
import { Ffmpeg } from '../src/ffmpeg.js';
import { choose, parse } from '../src/manifest.js';
import { videoName } from '../src/video.js';
import { listen, sha, tmp, until } from './helpers.js';

const has = !spawnSync('ffmpeg', ['-version']).error, skip = !has && 'hace falta ffmpeg en el equipo';
const root = tmp(), SECS = 12;
const ff = (cwd, ...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { cwd });
const list = has ? execFileSync('ffmpeg', ['-v', 'quiet', '-encoders']).toString() : '';
const VID = list.includes('libx264 ') ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-g', '25'] : ['-c:v', 'libopenh264', '-pix_fmt', 'yuv420p', '-g', '25'], key = crypto.randomBytes(16);
// Con imágenes B, el vídeo suelto de estas listas empieza 2 imágenes después que el sonido: ese desfase es suyo y se debe conservar.
const LATE = VID.includes('-bf') ? 0.08 : 0;
const mk = n => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };

if (has) {
  // Cada segundo de la imagen y del sonido es distinto: así se nota si falta o sobra algo.
  const src = path.join(root, 'src.mkv');
  ff(root, '-f', 'lavfi', '-i', `testsrc=s=320x180:r=25:d=${SECS}`, '-f', 'lavfi', '-i', `sine=440:d=${SECS}`, '-f', 'lavfi', '-i', `sine=880:d=${SECS}`,
    '-map', '0', '-map', '1', '-map', '2', ...VID, '-b:v', '900k', '-c:a', 'aac', src);
  const hls = ['-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod'];
  ff(mk('ts'), '-i', src, '-map', '0:v', '-map', '0:a:0', '-c', 'copy', ...hls, 'index.m3u8');
  fs.writeFileSync(path.join(root, 'k'), key);
  fs.writeFileSync(path.join(root, 'kinfo'), 'clave.key\n' + path.join(root, 'k').replaceAll('\\', '/') + '\n');
  ff(mk('aes'), '-i', src, '-map', '0:v', '-map', '0:a:0', '-c', 'copy', ...hls, '-hls_key_info_file', '../kinfo', 'index.m3u8');
  fs.copyFileSync(path.join(root, 'k'), path.join(root, 'aes/clave.key'));
  ff(mk('byte'), '-i', src, '-map', '0:v', '-map', '0:a:0', '-c', 'copy', ...hls, '-hls_segment_type', 'fmp4', '-hls_flags', 'single_file', 'index.m3u8');
  // Lista con dos calidades, sonido aparte en dos idiomas y subtítulos.
  const m = mk('multi');
  ff(m, '-i', src, '-map', '0:v', '-c', 'copy', ...hls, 'alta.m3u8');
  ff(m, '-i', src, '-map', '0:v', '-vf', 'scale=160:90', ...VID, ...hls, 'baja.m3u8');
  ff(m, '-i', src, '-map', '0:a:0', '-c', 'copy', ...hls, 'es.m3u8');
  ff(m, '-i', src, '-map', '0:a:1', '-c', 'copy', ...hls, 'en.m3u8');
  fs.writeFileSync(path.join(m, 's.vtt'), 'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:126000\n\n00:03.000 --> 00:05.000\nHola\n');
  fs.writeFileSync(path.join(m, 's.m3u8'), `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:12,\ns.vtt\n#EXT-X-ENDLIST\n`);
  fs.writeFileSync(path.join(m, 'master.m3u8'), `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="es",NAME="Español",DEFAULT=YES,URI="es.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",URI="en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="es",NAME="Español",URI="s.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=160x90,CODECS="avc1.42c00d,mp4a.40.2",AUDIO="a",SUBTITLES="s"
baja.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=320x180,CODECS="avc1.42c00d,mp4a.40.2",AUDIO="a",SUBTITLES="s"
alta.m3u8
`);
  // Corte publicitario: los tiempos vuelven a empezar a mitad de la lista.
  const c = mk('corte');
  ff(c, '-t', '6', '-i', src, '-map', '0:v', '-map', '0:a:0', ...VID, '-c:a', 'aac', ...hls, 'a.m3u8');
  ff(c, '-ss', '6', '-i', src, '-map', '0:v', '-map', '0:a:0', ...VID, '-c:a', 'aac', ...hls, 'b.m3u8');
  const cut = f => fs.readFileSync(path.join(c, f), 'utf8');
  fs.writeFileSync(path.join(c, 'index.m3u8'), cut('a.m3u8').replace('#EXT-X-ENDLIST', '#EXT-X-DISCONTINUITY') + cut('b.m3u8').slice(cut('b.m3u8').indexOf('#EXTINF')));
  const dash = (n, ...a) => ff(mk(n), '-i', src, '-map', '0:v', '-map', '0:a:0', '-c', 'copy', '-f', 'dash', '-seg_duration', '2', ...a, 'video.mpd');
  dash('dash', '-use_timeline', '1'); dash('num', '-use_timeline', '0');
  const u = mk('uno');
  ff(u, '-i', src, '-map', '0:v', '-c', 'copy', '-movflags', '+dash', 'v.mp4');
  ff(u, '-i', src, '-map', '0:a:0', '-c', 'copy', '-movflags', '+dash', 'a.mp4');
  fs.writeFileSync(path.join(u, 'video.mpd'), `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT${SECS}S"><Period>
<AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="900000" width="320" height="180" codecs="avc1.42c00d"><BaseURL>v.mp4</BaseURL><SegmentBase/></Representation></AdaptationSet>
<AdaptationSet mimeType="audio/mp4" lang="es"><Representation id="a" bandwidth="70000" codecs="mp4a.40.2"><BaseURL>a.mp4</BaseURL><SegmentBase/></Representation></AdaptationSet></Period></MPD>`);
}

/** Servidor de la carpeta de pruebas, con rangos. */
async function site(hook = () => false, delay = 0) {
  const log = [];
  const srv = await listen(async (req, res) => {
    log.push(req.url);
    if (await hook(req, res, log)) return;
    const file = path.join(root, new URL(req.url, 'http://x').pathname);
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    if (delay) await new Promise(r => setTimeout(r, delay));
    const b = fs.readFileSync(file), r = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml' }[path.extname(file)] ?? 'application/octet-stream';
    if (!r) return res.writeHead(200, { 'Content-Type': type, 'Content-Length': b.length }).end(b);
    const a = +r[1], z = Math.min(b.length, r[2] ? +r[2] + 1 : b.length);
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': z - a, 'Content-Range': `bytes ${a}-${z - 1}/${b.length}` }).end(b.subarray(a, z));
  });
  return { ...srv, log };
}
const manager = (dir = tmp()) => { const m = new Manager(dir); m.setSettings({ dir: path.join(dir, 'd'), useCategories: false, retries: 2 }); return m; };
async function finish(m, d, ms = 30000) {
  const x = () => m.items.get(d.id).d;
  await until(() => ['done', 'error'].includes(x().state), ms);
  assert.equal(x().state, 'done', x().error);
  assert.equal(fs.existsSync(x().path + '.partes'), false, 'no quedan trozos');
  return x();
}
const probe = (f, ...a) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', ...a, f]));
/** Imágenes que tienen las listas de origen: al recodificar las muestras, algunas versiones de ffmpeg añaden una. */
const frames = (...lists) => lists.reduce((n, f) => n + +probe(path.join(root, f), '-count_packets').streams.find(s => s.codec_type === 'video').nb_read_packets, 0);
/** El archivo tiene todas las imágenes, el sonido completo y van a la vez. */
function check(f, { frames = SECS * 25, height = 180, gap = 0 } = {}) {
  const p = probe(f, '-count_packets'), v = p.streams.find(s => s.codec_type === 'video'), a = p.streams.filter(s => s.codec_type === 'audio');
  assert.equal(v.height, height);
  assert.equal(+v.nb_read_packets, frames);
  assert.ok(a.length >= 1);
  assert.ok(Math.abs(+a[0].duration - SECS) < 0.3, `sonido de ${a[0].duration} s`);
  assert.ok(Math.abs(v.start_time - a[0].start_time - gap) < 0.03, `desfase ${v.start_time} / ${a[0].start_time}`);
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'null', '-']).stderr.toString(), '');
  return p;
}

for (const [n, file, what] of [['ts', 'index.m3u8', 'HLS'], ['aes', 'index.m3u8', 'HLS cifrado con AES-128'], ['byte', 'index.m3u8', 'HLS en un solo archivo por rangos'],
  ['corte', 'index.m3u8', 'HLS con un corte en los tiempos'], ['dash', 'video.mpd', 'DASH con línea de tiempo'], ['num', 'video.mpd', 'DASH numerado'], ['uno', 'video.mpd', 'DASH con un archivo por pista']]) {
  test(`${what}: el vídeo sale completo y con el sonido en su sitio`, { skip }, async t => {
    const s = await site(), m = manager();
    t.after(async () => { s.close(); await m.close?.(); });
    const d = await finish(m, m.add({ url: `${s.url}/${n}/${file}` }));
    assert.match(d.path, /\.mp4$/);
    check(d.path, { gap: n === 'uno' ? LATE : 0, ...(n === 'corte' && { frames: frames('corte/a.m3u8', 'corte/b.m3u8') }) });
  });
}

test('Se eligen calidad, idioma y subtítulos', { skip }, async t => {
  const s = await site(), m = manager();
  t.after(async () => { s.close(); await m.close?.(); });
  const url = `${s.url}/multi/master.m3u8`, info = parse(await (await fetch(url)).text(), url);
  assert.deepEqual(info.videos.map(v => v.height), [180, 90]);
  assert.equal(choose(info, {}, 100).video.height, 90, 'el límite de los ajustes se respeta');
  const en = info.audios.find(a => a.lang === 'en').id, all = info.subs.map(x => x.id);
  const d = await finish(m, m.add({ url, name: 'Mi vídeo', video: { quality: info.videos[1].id, audio: en, subs: all } }));
  assert.equal(path.basename(d.path), 'Mi vídeo.mp4');
  const p = check(d.path, { height: 90, gap: LATE, frames: frames('multi/baja.m3u8') });
  assert.equal(p.streams.find(x => x.codec_type === 'audio').tags.language, 'eng');
  assert.equal(p.streams.find(x => x.codec_type === 'subtitle').tags.language, 'spa');
  assert.ok(!s.log.some(u => /alta|\/es/.test(u)), 'no se baja lo que no se eligió');
  const srt = execFileSync('ffmpeg', ['-v', 'error', '-i', d.path, '-map', '0:s', '-f', 'srt', '-']).toString();
  assert.match(srt, /00:00:03,\d+ --> 00:00:0[45],\d+\s+Hola/);
  const only = await finish(m, m.add({ url, name: 'Solo voz', video: { quality: 'audio', audio: en } }));
  assert.match(only.path, /\.m4a$/);
  assert.deepEqual(probe(only.path).streams.map(x => x.codec_type), ['audio']);
});

test('Al pausar y al cerrar la aplicación se sigue con los trozos que faltan', { skip }, async t => {
  const s = await site(undefined, 150), dir = tmp();
  let m = manager(dir);
  t.after(async () => { s.close(); await m.close?.(); });
  m.setSettings({ connections: 1 });
  const { id } = m.add({ url: `${s.url}/ts/index.m3u8` });
  await until(() => m.items.get(id).d.percent > 30);
  await m.pause(id);
  await until(() => m.items.get(id).d.state === 'paused');
  const half = m.items.get(id).d.percent;
  assert.ok(half < 100);
  await m.close();
  m = manager(dir);
  m.resume(id);
  await finish(m, { id });
  check(m.items.get(id).d.path);
  const seen = s.log.filter(u => u.endsWith('.ts')), twice = seen.length - new Set(seen).size;
  assert.ok(twice <= 1, `se repitieron ${twice} trozos`);
});

test('Si los enlaces de los trozos caducan, se renuevan con la lista', { skip }, async t => {
  let good = 1;
  const s = await site((req, res, log) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.endsWith('.m3u8')) { res.end(fs.readFileSync(path.join(root, u.pathname), 'utf8').replace(/\.ts/g, `.ts?t=${good}`)); return true; }
    if (log.filter(x => x.includes('.ts')).length === 4) good = 2;
    if (+u.searchParams.get('t') !== good) { res.writeHead(403).end(); return true; }
  }), m = manager();
  t.after(async () => { s.close(); await m.close?.(); });
  m.setSettings({ connections: 2 });
  check((await finish(m, m.add({ url: `${s.url}/ts/index.m3u8` }))).path);
});

test('Los vídeos protegidos y en directo se rechazan con una explicación; borrar no deja restos', async t => {
  const M = { '/drm.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST\n', '/live.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\na.ts\n', '/ok.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\na.ts\n#EXTINF:2,\nlento.ts\n#EXT-X-ENDLIST\n' };
  const s = await listen((req, res) => { if (M[req.url]) return res.end(M[req.url]); if (req.url === '/a.ts') return res.end(Buffer.alloc(5000)); }), m = manager();
  t.after(async () => { s.close(); await m.close?.(); });
  for (const [u, code] of [['/drm.m3u8', 'drm'], ['/live.m3u8', 'live']]) {
    const d = m.add({ url: s.url + u });
    await until(() => m.items.get(d.id).d.state === 'error');
    assert.equal(m.items.get(d.id).d.errorCode, code);
  }
  const { id } = m.add({ url: s.url + '/ok.m3u8' });
  await until(() => m.items.get(id).d.percent === 50);
  const { work } = m.items.get(id).d;
  assert.ok(fs.existsSync(work));
  await m.remove(id);
  assert.equal(fs.existsSync(work), false);
});

test('El componente de vídeo se baja solo, sigue si se corta y no se usa si la suma no coincide', { skip }, async t => {
  const real = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg']).toString().split(/\r?\n/)[0], win = process.platform === 'win32';
  const box = mk('paquete/ffmpeg-x/bin'), zip = path.join(root, win ? 'f.zip' : 'f.tar.xz');
  fs.copyFileSync(fs.realpathSync(real), path.join(box, win ? 'ffmpeg.exe' : 'ffmpeg'));
  if (win) fs.writeFileSync(path.join(box, 'x.dll'), 'x');
  fs.writeFileSync(path.join(box, '../LICENSE.txt'), 'LGPL');
  execFileSync(win ? 'C:/Windows/System32/tar.exe' : 'tar', win ? ['-a', '--options', 'compression=store', '-cf', zip, 'ffmpeg-x'] : ['-I', 'xz -0', '-cf', zip, 'ffmpeg-x'], { cwd: path.join(root, 'paquete') });
  const data = fs.readFileSync(zip), log = [];
  const s = await listen((req, res) => {
    const a = +(/bytes=(\d+)/.exec(req.headers.range ?? '')?.[1] ?? 0);
    log.push(a);
    res.writeHead(a ? 206 : 200, { 'Content-Length': data.length - a, ...(a && { 'Content-Range': `bytes ${a}-${data.length - 1}/${data.length}` }) });
    if (log.length === 1) return res.write(data.subarray(0, data.length >> 1), () => setTimeout(() => res.destroy(), 100));
    res.end(data.subarray(a));
  });
  t.after(() => s.close());
  const dir = tmp(), build = { url: s.url + '/f', sha256: sha(data), mb: 1 }, o = { dir, settings: {}, build, system: 'no-existe-ffmpeg' };
  const tool = new Ffmpeg(o);
  assert.deepEqual(await tool.info(), { ready: false, mb: 1 });
  await assert.rejects(tool.get());
  const [a, b] = await Promise.all([tool.get(), tool.get()]);
  assert.equal(a, b);
  assert.ok(a.startsWith(dir));
  assert.equal(log.length, 2);
  assert.ok(log[1] > 0, 'sigue donde se cortó');
  assert.match(execFileSync(a, ['-version']).toString(), /ffmpeg version/);
  assert.equal((await new Ffmpeg(o).info()).ready, true);
  const bad = tmp();
  await assert.rejects(new Ffmpeg({ ...o, dir: bad, build: { ...build, sha256: '0'.repeat(64) } }).get(), /suma de verificación/);
  assert.deepEqual(fs.readdirSync(path.join(bad, 'ffmpeg')), []);
});

test('Los nombres sin sentido se cambian por el del sitio', () => {
  assert.equal(videoName({ url: 'https://www.ejemplo.com/v/master.m3u8' }), 'ejemplo.com master');
  assert.equal(videoName({ url: 'https://ejemplo.com/v/vacaciones.m3u8' }), 'vacaciones');
  assert.equal(videoName({ url: 'https://ejemplo.com/v/master.m3u8', name: 'Clase 1.mp4' }), 'Clase 1');
});
