import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { files, zip } from '../scripts/extension.js';

for (const target of ['chromium', 'firefox']) test('paquete de la extensión para ' + target, () => {
  const f = files(target), m = JSON.parse(f['manifest.json']);
  assert.equal(m.key, undefined);
  assert.deepEqual(Object.keys(m.background).filter(k => k !== 'type'), [target === 'firefox' ? 'scripts' : 'service_worker']);
  assert.equal(!!m.browser_specific_settings, target === 'firefox');
  // Todo lo que nombra el manifiesto y las páginas va en el paquete.
  const used = [...Object.values(m.icons), ...Object.values(m.action.default_icon), m.action.default_popup, m.background.service_worker ?? m.background.scripts[0], '_locales/es/messages.json', '_locales/en/messages.json'];
  for (const page of Object.keys(f).filter(n => n.endsWith('.html'))) used.push(...[...f[page].toString().matchAll(/(?:src|href)="([^":]+)"/g)].map(x => x[1]));
  for (const n of used) assert.ok(f[n], n);
  for (const [px, n] of Object.entries(m.icons)) assert.equal(f[n].readUInt32BE(16), +px);
  // Las tiendas limitan la descripción a 132 caracteres.
  for (const l of ['es', 'en']) assert.ok(JSON.parse(f[`_locales/${l}/messages.json`])[/__MSG_(\w+)__/.exec(m.description)[1]].message.length <= 132);

  const z = zip(f);
  let at = z.readUInt32LE(z.length - 6);
  for (const [name, data] of Object.entries(f)) {
    const size = z.readUInt32LE(at + 20), n = z.readUInt16LE(at + 28), local = z.readUInt32LE(at + 42);
    assert.equal(z.toString('utf8', at + 46, at + 46 + n), name);
    const out = zlib.inflateRawSync(z.subarray(local + 30 + n, local + 30 + n + size));
    assert.ok(out.equals(data)); assert.equal(z.readUInt32LE(at + 16), zlib.crc32(data));
    at += 46 + n;
  }
  assert.equal(at, z.length - 22);
});
test('la extensión no envía datos a otro sitio que la aplicación', () => {
  const code = ['background', 'popup', 'bienvenida'].map(f => fs.readFileSync(`extension/${f}.js`, 'utf8')).join('');
  assert.deepEqual([...code.matchAll(/https?:\/\/[\w.:]+/g)].map(x => x[0]).filter(u => u !== 'http://127.0.0.1:17890'), []);
});
