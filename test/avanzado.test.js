import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { Manager } from '../src/manager.js';
import { serve } from '../src/server.js';
import { crawl, robotsRules } from '../src/crawl.js';
import { open } from '../src/net.js';
import { md4, ntlmv2, parseType2 } from '../src/ntlm.js';
import { scan } from '../src/antivirus.js';
import { fileServer, ftpServer, listen, sha, tmp, until } from './helpers.js';

const data = crypto.randomBytes(3 * 1024 * 1024);
function manager(t, settings = {}) {
  const dir = tmp(), m = new Manager(path.join(dir, 'datos'));
  m.setSettings({ dir, connections: 6, retries: 3, ...settings });
  t.after(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { m, dir };
}
const settled = d => () => ['done', 'error'].includes(d.state);
const good = (d, b = data) => { assert.equal(d.state, 'done', d.error); assert.equal(sha(fs.readFileSync(d.path)), sha(b)); };
const always = { enabled: true, start: '00:00', stop: '00:00', days: [0, 1, 2, 3, 4, 5, 6] };

test('FTP: segmenta con usuario y contraseña, pausa y reanuda', async t => {
  const f = await ftpServer({ data, user: 'ana', pass: 'cl"a\\ve', rate: 5e5 });
  t.after(f.close);
  const { m } = manager(t, { logins: [{ host: f.host, type: 'basic', user: 'ana', password: 'cl"a\\ve' }] });
  const d = m.add({ url: f.url + '/carpeta/a.bin' });
  await until(() => m.get(d.id).done > 1e6 || d.state === 'error');
  assert.equal(d.state, 'active', d.error);
  assert.ok(f.peak >= 4, 'conexiones: ' + f.peak);
  await m.pause(d.id);
  const before = m.get(d.id).done;
  assert.ok(before > 1e6 && before < data.length);
  f.rate = 0; m.resume(d.id);
  await until(settled(d)); good(d);
  assert.ok(f.log.some(l => /^REST [1-9]/.test(l)));
});
test('FTP: errores, límite de conexiones y archivo cambiado', async t => {
  const f = await ftpServer({ data, user: 'ana', pass: 'x', maxConns: 2, rate: 2e6 });
  t.after(f.close);
  const { m } = manager(t);
  const no = m.add({ url: f.url + '/a.bin' });
  await until(settled(no)); assert.match(no.error, /usuario y contraseña/);
  const url = f.url.replace('ftp://', 'ftp://ana:x@');
  const gone = m.add({ url: url + '/falta.bin' });
  await until(settled(gone)); assert.match(gone.error, /ya no existe/);
  const d = m.add({ url: url + '/a.bin' });
  await until(() => m.get(d.id).done > 5e5 || d.state === 'error');
  await m.pause(d.id);
  f.mdtm = '20260202000000'; m.resume(d.id);
  await until(settled(d)); assert.equal(d.errorCode, 'changed');
  await m.restart(d.id);
  await until(settled(d)); good(d);
  assert.ok(f.peak <= 2);
});
test('NTLM: vectores publicados en MS-NLMP 4.2.4 y MD4 de RFC 1320', () => {
  assert.equal(md4(Buffer.from('')).toString('hex'), '31d6cfe0d16ae931b73c59d7e0c089c0');
  assert.equal(md4(Buffer.from('abc')).toString('hex'), 'a448017aaf21d8525fc10ae87aa6729d');
  assert.equal(md4(Buffer.from('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toString('hex'), 'e33b4ddc9c38f2199c3e7b164fcc0536');
  const r = ntlmv2({ user: 'User', password: 'Password', domain: 'Domain', challenge: Buffer.from('0123456789abcdef', 'hex'), client: Buffer.alloc(8, 0xaa), time: Buffer.alloc(8),
    info: Buffer.from('02000c0044006f006d00610069006e0001000c005300650072007600650072000000' + '0000', 'hex') });
  assert.equal(r.nt.subarray(0, 16).toString('hex'), '68cd0ab851e51c96aabc927bebef6a1c');
  assert.equal(r.lm.toString('hex'), '86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa');
});
test('NTLM y Basic: solo al servidor configurado y en la misma conexión', async t => {
  const type2 = Buffer.alloc(48); type2.write('NTLMSSP\0', 'latin1'); type2.writeUInt32LE(2, 8); type2.write('retoreto', 24); type2.writeUInt32LE(48, 44);
  assert.equal(String(parseType2(type2.toString('base64')).challenge), 'retoreto');
  const stage = new WeakMap();
  const srv = await fileServer({ data, etag: '"n"', hook: (q, s) => {
    const a = q.headers.authorization ?? '', msg = Buffer.from(a.replace(/^NTLM /, ''), 'base64');
    if (stage.get(q.socket) && msg[8] === 3) {
      const at = o => msg.subarray(msg.readUInt32LE(o + 4), msg.readUInt32LE(o + 4) + msg.readUInt16LE(o)).toString('utf16le');
      return at(28) === 'EMPRESA' && at(36) === 'ana' ? false : (s.writeHead(403), s.end(), true);
    }
    if (msg[8] === 1) { stage.set(q.socket, 1); s.writeHead(401, { 'WWW-Authenticate': 'NTLM ' + type2.toString('base64'), 'Content-Length': 2 }); s.end('no'); return true; }
    s.writeHead(401, { 'WWW-Authenticate': 'NTLM' }); s.end(); return true;
  } });
  const basic = await fileServer({ data, etag: '"b"', hook: (q, s) => q.headers.authorization === 'Basic ' + btoa('u:p') ? false : (s.writeHead(401), s.end(), true) });
  const other = await fileServer({ data, etag: '"o"' });
  const jump = await listen((q, s) => { s.writeHead(302, { Location: other.url + '/z.bin' }); s.end(); });
  t.after(() => { srv.close(); basic.close(); other.close(); jump.close(); });
  const host = u => new URL(u).host;
  const { m } = manager(t, { logins: [{ host: host(srv.url), type: 'ntlm', user: 'EMPRESA\\ana', password: 'x' }, { host: host(basic.url), type: 'basic', user: 'u', password: 'p' }, { host: host(jump.url), type: 'basic', user: 'u', password: 'p' }] });
  const ds = [srv, basic, jump].map((s, i) => m.add({ url: s.url + `/n${i}.bin` }));
  for (const d of ds) { await until(settled(d)); good(d); }
  assert.ok(other.log.every(l => !l.headers.authorization), 'la clave no sale de su servidor');
  assert.ok(!JSON.stringify(m.publicSettings()).includes('"password"'));
});
test('Kerberos/Negotiate con la sesión de Windows', { skip: process.platform !== 'win32' }, async t => {
  // HttpListener delega la autenticación en el propio Windows: es un servidor real, no una imitación.
  const port = 20000 + crypto.randomInt(20000);
  const p = spawn('powershell', ['-NoProfile', '-Command', `$l=New-Object Net.HttpListener;$l.Prefixes.Add('http://localhost:${port}/');$l.AuthenticationSchemes='Negotiate';$l.Start();[Console]::Out.WriteLine('listo');while($true){$c=$l.GetContext();$b=[Text.Encoding]::UTF8.GetBytes('hola '+$c.User.Identity.IsAuthenticated);$c.Response.OutputStream.Write($b,0,$b.Length);$c.Response.Close()}`]);
  t.after(() => p.kill());
  let out = ''; p.stdout.on('data', b => { out += b; });
  await until(() => out.includes('listo'), 30000);
  const url = `http://localhost:${port}/x`;
  const no = await open(url); no.res.destroy();
  assert.equal(no.res.statusCode, 401);
  const { res } = await open(url, { logins: [{ host: `localhost:${port}`, type: 'windows' }] });
  assert.equal(res.statusCode, 200);
  assert.equal(String(Buffer.concat(await res.toArray())), 'hola True');
});
test('varias colas: horario y máximo propios; borrar una no arranca lo suyo', async t => {
  const srv = await fileServer({ data, etag: '"1"', rate: () => 3e5 });
  t.after(srv.close);
  const { m } = manager(t, { queues: [{ id: 'a', name: 'A', ...always, maxActive: 1 }, { id: 'b', name: 'B', ...always, enabled: false }] });
  const add = (n, queue) => m.add({ url: `${srv.url}/${n}.bin`, queue });
  const [a1, a2, b1, x] = [add(1, 'a'), add(2, 'a'), add(3, 'b'), add(4)];
  assert.deepEqual([a1.state, a2.state, b1.state, x.state], ['active', 'queued', 'queued', 'active']);
  m.setSettings({ queues: [{ ...m.settings.queues[0], enabled: false }] });
  assert.equal(b1.state, 'paused'); assert.equal(b1.queue, 'main');
  await until(() => a1.state === 'queued');
  assert.throws(() => m.setSettings({ queues: [{ id: 'c', name: '', ...always }] }));
});
test('migra el horario único de la versión 0.1', t => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ schedule: { enabled: true, start: '02:00', stop: '03:00', days: [1] } }));
  const m = new Manager(dir);
  t.after(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual([m.settings.queues[0].start, m.settings.queues[0].enabled, m.settings.schedule], ['02:00', true, undefined]);
});
test('cuota: se detiene al agotarla y sigue en el periodo siguiente', async t => {
  const srv = await fileServer({ data, etag: '"1"', rate: () => 5e5 });
  t.after(srv.close);
  const { m } = manager(t, { quota: { mb: 1, hours: 1 } });
  const d = m.add({ url: srv.url + '/q.bin' });
  await until(() => d.state === 'queued');
  const n = m.get(d.id).done;
  assert.ok(n >= 1048576 && n < 1.5 * 1048576, 'bajó ' + n);
  m.tick(); assert.equal(d.state, 'queued');
  m.usage.since -= 3600e3; m.settings.quota.mb = 0; m.tick();
  await until(settled(d)); good(d);
});
test('sincronización: baja de nuevo solo lo que cambió, sustituyendo el archivo', async t => {
  const srv = await fileServer({ data, etag: '"1"' });
  t.after(srv.close);
  const { m } = manager(t, { queues: [{ id: 's', name: 'S', ...always, syncHours: 1 }] });
  const d = m.add({ url: srv.url + '/s.bin', queue: 's' });
  await until(settled(d)); good(d);
  const file = d.path, later = () => { d.finishedAt -= 2 * 3600e3; if (d.checkedAt) d.checkedAt -= 2 * 3600e3; m.tick(); };
  let n = srv.log.length;
  later(); await until(() => srv.log.length > n && !m.get(d.id).checking);
  assert.equal(srv.log.length, n + 1); assert.equal(d.state, 'done');
  srv.data = crypto.randomBytes(2e6); srv.etag = '"2"';
  later(); await until(() => d.total === 2e6 && d.state === 'done');
  good(d, srv.data); assert.equal(d.path, file);
});
test('rastreo: niveles, robots.txt, mismo servidor y ciclos', async t => {
  const hits = [];
  const out = await listen((q, s) => { hits.push('FUERA'); s.end(); });
  const site = await listen((q, s) => {
    hits.push(q.url);
    const pages = { '/': '<a href="/uno/">1</a><a href="/privado/">p</a><a href="' + out.url + '/">f</a>', '/uno/': '<a href="/">v</a><a href="dos.html">2</a><a href="a.zip">z</a>', '/uno/dos.html': '<a href="/b.pdf">b</a><a href="tres.html">3</a>', '/uno/tres.html': '<a href="/c.pdf">c</a>' };
    if (q.url === '/robots.txt') { s.setHeader('Content-Type', 'text/plain'); return s.end('User-agent: *\nDisallow: /privado'); }
    s.writeHead(pages[q.url] ? 200 : 404, { 'Content-Type': 'text/html' }); s.end(pages[q.url]);
  });
  t.after(() => { out.close(); site.close(); });
  const l = (await crawl(site.url + '/', { depth: 2 })).map(u => new URL(u).pathname);
  assert.ok(l.includes('/uno/a.zip') && l.includes('/b.pdf') && !l.includes('/c.pdf'));
  assert.ok(!hits.includes('FUERA') && !hits.includes('/privado/'));
  assert.equal(hits.filter(h => h === '/').length, 1);
  const r = robotsRules('User-agent: x\nDisallow: /\n\nUser-agent: *\nDisallow: /a\nAllow: /a/b$');
  assert.deepEqual(['/z', '/a/c', '/a/b', '/a/bc'].map(r), [true, false, true, false]);
});
test('antivirus: la amenaza no se entrega; el código de salida decide', async t => {
  const srv = await fileServer({ data, etag: '"1"' });
  t.after(srv.close);
  const { m, dir } = manager(t, { antivirus: 'defender' });
  const fake = path.join(dir, 'av.cjs'); // hace de MpCmdRun: 2 = amenaza
  fs.writeFileSync(fake, 'const f = process.argv.at(-1); if (f.includes("raro")) console.log("CmdTool: Failed with hr = 0x80508023."); if (f.includes("borrado")) require("fs").rmSync(f); if (f.includes("recortado")) require("fs").truncateSync(f, 9); process.exitCode = /malo|raro/.test(f) ? 2 : 0');
  m.ctx.scanner = [process.execPath, fake];
  const bad = m.add({ url: srv.url + '/malo.bin' }), ok = m.add({ url: srv.url + '/bueno.bin' }), odd = m.add({ url: srv.url + '/raro.bin' });
  await until(settled(bad)); await until(settled(ok));
  assert.equal(bad.errorCode, 'virus'); assert.ok(!fs.existsSync(bad.path));
  good(ok); assert.equal(ok.scan, 'clean');
  for (const n of ['borrado', 'recortado']) { // el antivirus lo retira o lo recorta y responde «limpio»
    const x = m.add({ url: `${srv.url}/${n}.bin` });
    await until(settled(x)); assert.equal(x.errorCode, 'virus', n); assert.ok(!fs.existsSync(x.path));
  }
  await until(settled(odd)); good(odd); assert.equal(odd.scan, 'failed');
  assert.equal(await scan('x', undefined, ['no-existe.exe']), 'failed');
});
test('Microsoft Defender real: un archivo inofensivo sale limpio y uno que falta no es amenaza', { skip: process.platform !== 'win32' || !!process.env.CI }, async t => {
  const dir = tmp(), f = path.join(dir, 'limpio.txt');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(f, 'hola');
  assert.equal(await scan(f.replaceAll('\\', '/')), 'clean');
  assert.equal(await scan(path.join(dir, 'falta.txt')), 'failed');
});
test('Microsoft Defender real: detecta el archivo de prueba EICAR, suelto o comprimido, y no lo toca', { skip: process.platform !== 'win32' || !!process.env.CI }, async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Texto estándar e inofensivo. Va en trozos para que ningún antivirus señale este código.
  const eicar = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-', 'ANTIVIRUS-TEST-FILE!', '$H+H*'].join(''));
  for (const [n, b] of [['a.com.part', eicar], ['b.gz.part', zlib.gzipSync(eicar)]]) {
    const f = path.join(dir, n);
    fs.writeFileSync(f, b);
    assert.equal(await scan(f), 'threat', n);
  }
});
for (const [name, origin] of [['Firefox', 'moz-extension://' + crypto.randomUUID()], ['una tienda de Chromium', 'chrome-extension://' + 'abcdefghijklmnop'.repeat(2)]]) test(`Extensión de ${name}: necesita permiso del usuario una sola vez`, async t => {
  const dir = tmp(), a = await serve({ port: 0, data: path.join(dir, 'datos') });
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = (p, body, headers) => fetch(`http://127.0.0.1:${a.port}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const ui = { Cookie: `adm_${a.port}=${a.token}` }, links = () => post('ext/links', { links: ['http://a/b.zip'] }, { Origin: origin });
  assert.equal((await links()).status, 403);
  await post('pair', { allow: true, origin: 'moz-extension://' + crypto.randomUUID() }, ui);
  assert.equal((await links()).status, 403);
  await post('pair', { allow: true, origin }, ui);
  assert.equal(a.mgr.settings.guided, false);
  assert.equal((await links()).status, 200);
  assert.equal(a.mgr.settings.guided, true);
});
