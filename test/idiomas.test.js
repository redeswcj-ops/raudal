import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DICTIONARIES, setLang, t } from '../public/i18n.js';

const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const unescape = s => s.replace(/\\(.)/g, '$1');

test('la interfaz y los mensajes del servicio están traducidos', () => {
  const keys = new Set(), app = read('public/app.js');
  const add = (s, re) => { for (const m of s.matchAll(re)) keys.add(unescape(m[1])); };
  add(app, /\b(?:t|field|check|select|dialog|b|p)\('((?:[^'\\]|\\.)+)'/g);
  add(app, /\], '([^']+)', (?:async )?f? ?=>/g);
  add(read('public/index.html').replace(/<head>[\s\S]*<\/head>/, ''), />\s*([^<>\s][^<>]*?)\s*</g);
  add(read('public/index.html'), /(?:placeholder|title|aria-label)="([^"]+)"/g);
  add(read('public/orden.js').split('\n').filter(l => /^const [A-Z]+ = /.test(l)).join('\n'), /'([^']+)'/g);
  const mando = read('web/public/mando/mando.js');
  add(mando, /\b(?:t|b|nota|otraVez|Error)\('((?:[^'\\]|\\.)+)'/g);
  add(mando, /(?:estado = |\? |: |\|\| )'([A-Z¿][^']{4,})'/g);
  add(read('web/public/mando/index.html').replace(/<head>[\s\S]*<\/head>/, ''), />\s*([^<>\s][^<>]*?)\s*</g);
  const api = /^(HTTP |el servidor no )/;
  for (const f of fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => f.endsWith('.js')))
    for (const m of read('src/' + f).matchAll(/new \w*Error\((?:[^'`()\n]+\? (?=')|)(?:'\w+', )?(?!'\w+', )(?:'([^']+)'( \+)?|`([^`]+)`)/g)) {
      let i = 0;
      const k = m[1] ? m[1] + (m[2] ? '{0}' : '') : m[3].replace(/\$\{(?:[^{}]|\{[^}]*\})*\}/g, () => `{${i++}}`);
      if (!api.test(k)) keys.add(k);
    }
  for (const m of (read('src/providers/qbittorrent.js') + read('src/providers/aria2.js')).matchAll(/[?] '([^']{12,})' : '([^']+)'/g)) for (const k of m.slice(1)) if (!k.endsWith(': ')) keys.add(k);
  // Textos que no nacen dentro de un Error.
  for (const m of (read('src/download.js') + read('src/net.js')).matchAll(/(?:^const [A-Z_]+ = |\b[A-Z][A-Z_]+: |return )'([^']{12,})'/gm)) keys.add(m[1]);
  for (const m of read('src/download.js').matchAll(/return `([^`]{12,})`/g)) { let i = 0; keys.add(m[1].replace(/\$\{[^}]*\}/g, () => `{${i++}}`)); }
  for (const m of /const CODES = .*/.exec(read('src/curl.js'))[0].matchAll(/'([^']+)'/g)) keys.add(m[1]);
  const missing = {};
  for (const [l, d] of Object.entries(DICTIONARIES)) {
    missing[l] = [...keys].filter(k => !Object.hasOwn(d, k));
    for (const [k, v] of Object.entries(d)) assert.deepEqual((v.match(/\{\d\}/g) ?? []).sort(), (k.match(/\{\d\}/g) ?? []).sort(), k);
  }
  assert.deepEqual(missing, { en: [] });
});
test('traduce mensajes ya completos y no toca lo desconocido', () => {
  setLang('en');
  assert.equal(t('La página respondió HTTP 500'), 'The page answered HTTP 500');
  assert.equal(t('algo de otro programa'), 'algo de otro programa');
  assert.equal(t('constructor'), 'constructor');
  setLang('es');
});
test('la extensión tiene los mismos textos en cada idioma', () => {
  const m = l => JSON.parse(read(`extension/_locales/${l}/messages.json`));
  assert.deepEqual(Object.keys(m('es')), Object.keys(m('en')));
  const used = [...(read('extension/background.js') + read('extension/popup.js') + read('extension/bienvenida.js')).matchAll(/msg\('(\w+)'/g)].map(x => x[1]).concat([...(read('extension/popup.html') + read('extension/bienvenida.html')).matchAll(/data-t="(\w+)"/g)].map(x => x[1]));
  for (const k of used) assert.ok(m('es')[k], k);
  const v = f => JSON.parse(read(f)).version;
  assert.equal(v('package.json'), v('extension/manifest.json'));
  assert.ok(read('src/server.js').includes(`'${v('package.json')}'`));
});
