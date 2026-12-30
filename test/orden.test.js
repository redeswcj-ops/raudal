import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { organize, siteOf } from '../public/orden.js';
import { CATEGORIES } from '../src/util.js';

const now = new Date(2026, 11, 30, 9), ago = n => new Date(2026, 11, 30 - n, 8).getTime();
const list = [
  { id: 'a', name: 'parte 10.rar', url: 'https://www.uno.com/x', state: 'queued', category: 'Comprimidos', total: 10, createdAt: ago(0) },
  { id: 'b', name: 'Ártico.mp4', url: 'https://dos.org/x', state: 'done', category: 'Video', total: null, createdAt: ago(1) },
  { id: 'c', name: 'parte 2.rar', url: 'https://uno.com/y', state: 'joining', category: 'Comprimidos', total: 30, createdAt: ago(5) },
  { id: 'd', name: 'sin', state: 'done', category: 'Otros', total: 20 },
];
const see = (group, sort = 'new') => organize(list, { group, sort }, 'es', now).map(g => g.key + '=' + g.items.map(d => d.id).join('')).join(' ');

test('la lista se agrupa por estado, tipo, fecha y sitio', () => {
  assert.equal(see('state'), 'En curso=c En cola=a Completadas=bd');
  assert.equal(see('kind'), 'Video=b Comprimidos=ac Otros=d');
  assert.equal(see('date'), 'Hoy=a Ayer=b Últimos 7 días=c Sin fecha=d');
  assert.equal(see('site'), 'dos.org=b uno.com=ac Sin sitio=d');
  assert.equal(see('none'), '=abcd');
});

test('la lista se ordena por fecha, nombre y tamaño, también dentro de cada grupo', () => {
  assert.equal(see('none', 'old'), '=dcba');
  assert.equal(see('date', 'old'), 'Últimos 7 días=c Ayer=b Hoy=a Sin fecha=d');
  assert.equal(see('none', 'name'), '=bcad'); // sin tildes y con el 2 antes que el 10
  assert.equal(see('none', 'size'), '=cdab'); // sin tamaño conocido, al final
  assert.equal(see('kind', 'name'), 'Video=b Comprimidos=ca Otros=d');
  assert.equal(list.map(d => d.id).join(''), 'abcd', 'no debe tocar la lista original');
});

test('las fechas cambian a medianoche y no a las 24 horas', () => {
  const of = d => organize([{ createdAt: d.getTime() }], { group: 'date', sort: 'new' }, 'es', now)[0].key;
  assert.equal(of(new Date(2026, 11, 30, 0, 0)), 'Hoy');
  assert.equal(of(new Date(2026, 11, 29, 23, 59)), 'Ayer');
  assert.equal(of(new Date(2026, 11, 24)), 'Últimos 7 días');
  assert.equal(of(new Date(2026, 11, 23, 23)), 'Últimos 30 días');
  assert.equal(of(new Date(2026, 10, 1)), 'Antes');
});

test('del enlace solo sale el sitio', () => {
  assert.equal(siteOf('https://yo:clave@www.uno.com/f?token=x'), 'uno.com');
  assert.equal(siteOf(undefined), '');
});

test('Android reconoce los mismos tipos de archivo que el PC', () => {
  const java = fs.readFileSync(new URL('../android/src/app/raudal/android/Orden.java', import.meta.url), 'utf8');
  for (const ext of Object.values(CATEGORIES)) assert.ok(java.includes(`"${ext}"`), ext);
});
