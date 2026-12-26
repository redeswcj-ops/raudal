// Baja vídeos públicos y sin DRM con el motor de verdad y mide el resultado con ffprobe.
// node scripts/videos.js [texto del nombre] [--propio: usa el FFmpeg que baja Raudal, como en un equipo que no lo tiene]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Manager } from '../src/manager.js';
import { Ffmpeg } from '../src/ffmpeg.js';
import { lookVideo } from '../src/video.js';

export const VIDEOS = [
  ['Apple, HLS en TS', 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/bipbop_4x3_variant.m3u8'],
  ['Apple, HLS en fMP4 con audio y subtítulos aparte', 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_adv_example_hevc/master.m3u8'],
  ['Mux, HLS', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'],
  ['Unified Streaming, HLS', 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8'],
  ['Unified Streaming, DASH', 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.mpd'],
  ['Akamai, DASH numerado', 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd'],
  ['Google Shaka, DASH con varios idiomas', 'https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd'],
  ['Google Shaka, HLS con varios idiomas', 'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8'],
];

const own = process.argv.includes('--propio'), word = process.argv.slice(2).find(a => !a.startsWith('--'))?.toLowerCase() ?? '';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-videos-')), m = new Manager(dir);
m.setSettings({ dir: path.join(dir, 'd'), maxActive: 4, connections: 8 });
if (own) m.ctx.tool = m.ffmpeg = new Ffmpeg({ dir, settings: m.settings, system: '' });
let bad = 0;
await Promise.all(VIDEOS.filter(v => v[0].toLowerCase().includes(word)).map(async ([name, url]) => {
  try {
    const v = await lookVideo(url, { 'User-Agent': 'Raudal' }, m.settings, AbortSignal.timeout(20000));
    const low = v.qualities.filter(q => q.height).at(-1) ?? v.qualities.at(-1), subs = v.subs.slice(0, 1).map(s => s.id), t = Date.now();
    const { id } = m.add({ url, video: { quality: low?.id ?? 'audio', audio: v.audio, subs } }), x = m.items.get(id);
    while (!['done', 'error'].includes(x.d.state)) { if (Date.now() - t > 400000) throw new Error(`sin terminar (${x.d.state} ${Math.round(x.d.percent)} %)`); await sleep(200); }
    if (x.d.state === 'error') throw new Error(x.d.error);
    const p = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', x.d.path]).stdout);
    const s = k => p.streams.filter(z => z.codec_type === k), V = s('video')[0], A = s('audio')[0];
    const gap = V && A ? Math.abs(V.start_time - A.start_time) : 0, short = Math.abs(p.format.duration - v.duration);
    const ok = (!low || V) && A && gap < 0.2 && short < Math.max(1.5, v.duration * 0.01) && s('subtitle').length === subs.length;
    if (!ok) bad++;
    console.log(`${ok ? 'BIEN' : 'MAL '} ${name}: ${v.qualities.length} calidades, ${v.audios.length} audios, ${v.subs.length} subtítulos; ${(x.d.total / 1e6).toFixed(1)} MB, ${Math.round(p.format.duration)} de ${Math.round(v.duration)} s, ${V?.height ?? '-'}p ${V?.codec_name ?? ''} ${A?.codec_name ?? 'SIN AUDIO'}, desfase ${gap.toFixed(3)}, en ${Math.round((Date.now() - t) / 1000)} s`);
  } catch (e) { bad++; console.log(`MAL  ${name}: ${e.message}`); }
}));
await m.close();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
process.exit(bad ? 1 : 0);
