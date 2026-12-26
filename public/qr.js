// Código QR de tamaño fijo (versión 6, corrección M): 41 × 41 módulos y hasta 106 bytes, de sobra para el enlace del mando.
const N = 41, BLOQUES = 4, DATOS = 27, EC = 16;

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); }
const por = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
let generador = [1];
for (let i = 0; i < EC; i++) generador = [...generador, 0].map((c, j) => c ^ por(generador[j - 1] ?? 0, EXP[i]));
function correccion(datos) {
  const r = [...datos, ...Array(EC).fill(0)];
  for (let i = 0; i < datos.length; i++) { const c = r[i]; if (c) generador.forEach((g, j) => { r[i + j] ^= por(g, c); }); }
  return r.slice(datos.length);
}

const MASCARAS = [(f, c) => (f + c) % 2, f => f % 2, (f, c) => c % 3, (f, c) => (f + c) % 3, (f, c) => (Math.floor(f / 2) + Math.floor(c / 3)) % 2,
  (f, c) => f * c % 2 + f * c % 3, (f, c) => (f * c % 2 + f * c % 3) % 2, (f, c) => ((f + c) % 2 + f * c % 3) % 2];

/** Matriz de 41 × 41 con 1 en los módulos oscuros. */
export function matriz(texto) {
  const bytes = new TextEncoder().encode(texto);
  if (bytes.length > 106) throw new Error('Petición demasiado grande');
  let bits = '0100' + [bytes.length, ...bytes].map(b => b.toString(2).padStart(8, '0')).join('') + '0000';
  const datos = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; datos.length < BLOQUES * DATOS; i++) datos.push(i % 2 ? 0x11 : 0xec);
  const bloques = Array.from({ length: BLOQUES }, (_, i) => datos.slice(i * DATOS, (i + 1) * DATOS)), ec = bloques.map(correccion);
  const final = [];
  for (let i = 0; i < DATOS; i++) for (const b of bloques) final.push(b[i]);
  for (let i = 0; i < EC; i++) for (const b of ec) final.push(b[i]);
  bits = final.map(b => b.toString(2).padStart(8, '0')).join('');

  const base = Array.from({ length: N }, () => Array(N).fill(null));
  const pon = (f, c, v) => { if (f >= 0 && c >= 0 && f < N && c < N) base[f][c] = +v; };
  for (const [f, c] of [[3, 3], [3, N - 4], [N - 4, 3]]) for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const d = Math.max(Math.abs(i), Math.abs(j)); pon(f + i, c + j, d !== 2 && d !== 4); }
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) pon(34 + i, 34 + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  for (let i = 8; i < N - 8; i++) { pon(6, i, i % 2 === 0); pon(i, 6, i % 2 === 0); }
  const formato = (m, valor) => { // dos copias de los 15 bits de formato, y el módulo siempre oscuro
    for (let i = 0; i < 15; i++) {
      const v = valor >> i & 1;
      if (i < 6) m[i][8] = v; else if (i < 8) m[i + 1][8] = v; else if (i === 8) m[8][7] = v; else m[8][14 - i] = v;
      if (i < 8) m[8][N - 1 - i] = v; else m[N - 15 + i][8] = v;
    }
    m[N - 8][8] = 1;
  };
  formato(base, 0);

  let mejor, menos = Infinity;
  MASCARAS.forEach((mascara, k) => {
    const m = base.map(f => [...f]);
    let i = 0;
    for (let c = N - 1, sube = true; c > 0; c -= 2, sube = !sube) {
      if (c === 6) c--;
      for (let p = 0; p < N; p++) for (const x of [c, c - 1]) {
        const f = sube ? N - 1 - p : p;
        if (base[f][x] === null) m[f][x] = +(bits[i++] ?? 0) ^ (mascara(f, x) === 0 ? 1 : 0);
      }
    }
    let r = k << 10; // nivel M = 00
    for (let b = 14; b >= 10; b--) if (r >> b & 1) r ^= 0x537 << b - 10;
    formato(m, (k << 10 | r) ^ 0x5412);
    const p = penalizacion(m);
    if (p < menos) { menos = p; mejor = m; }
  });
  return mejor;
}
function penalizacion(m) {
  let p = 0, oscuros = 0;
  for (const dir of [(i, j) => m[i][j], (i, j) => m[j][i]]) for (let i = 0; i < N; i++) {
    let s = '';
    for (let j = 0; j < N; j++) s += dir(i, j);
    for (const [r] of s.matchAll(/0{5,}|1{5,}/g)) p += r.length - 2;
    p += 40 * [...s.matchAll(/(?=00001011101|10111010000)/g)].length;
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    oscuros += m[i][j];
    if (i && j && m[i][j] === m[i - 1][j] && m[i][j] === m[i][j - 1] && m[i][j] === m[i - 1][j - 1]) p += 3;
  }
  return p + 10 * Math.floor(Math.abs(oscuros / (N * N) - 0.5) * 20);
}

export function svg(texto) {
  const d = matriz(texto).flatMap((fila, f) => fila.map((v, c) => v ? `M${c + 4} ${f + 4}h1v1h-1z` : '')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N + 8} ${N + 8}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${N + 8}v${N + 8}H0z"/><path d="${d}"/></svg>`;
}
