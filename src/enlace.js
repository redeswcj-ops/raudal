// Cifrado del mando a distancia. Lo usan el PC y la página del móvil (web/public/mando/enlace.js es una copia exacta).
// La clave viaja solo en el código QR; el repetidor ve el identificador del canal, tamaños y horas, nunca el contenido.
const utf8 = new TextEncoder(), texto = new TextDecoder();
const HOLA = 1, RESPUESTA = 2, MENSAJE = 3;

export const aTexto = b => btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const aBytes = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
export const esClave = s => /^[\w-]{43}$/.test(s);
export const nuevaClave = () => aTexto(crypto.getRandomValues(new Uint8Array(32)));

const base = clave => crypto.subtle.importKey('raw', aBytes(clave), 'HKDF', false, ['deriveBits', 'deriveKey']);
const hkdf = (info, salt = new Uint8Array()) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8.encode('raudal mando 1 ' + info) });
const junta = (...p) => { const r = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { r.set(x, i); i += x.length; } return r; };

/** Identificador del canal en el repetidor: sale de la clave, pero no permite deducirla. */
export const canal = async clave => aTexto(new Uint8Array(await crypto.subtle.deriveBits(hkdf('canal'), await base(clave), 128)));

/** Una conexión móvil-PC. Cada una usa claves propias, así que lo grabado en otra no sirve para repetirlo aquí. */
export class Sesion {
  #clave; #lado; #mio; #tx; #rx; #n = 0; #visto = 0; #cola = Promise.resolve(); #entrada = Promise.resolve();
  constructor(clave, lado) { this.#clave = clave; this.#lado = lado; this.#mio = crypto.getRandomValues(new Uint8Array(16)); }

  /** Primer mensaje del móvil, o respuesta del PC a ese mensaje. */
  saludo() { return junta([this.#lado === 'movil' ? HOLA : RESPUESTA], this.#mio); }
  static esSaludo(b) { return b.length === 17 && (b[0] === HOLA || b[0] === RESPUESTA); }

  async acordar(saludo) {
    const suyo = saludo.slice(1), movil = this.#lado === 'movil';
    const salt = movil ? junta(this.#mio, suyo) : junta(suyo, this.#mio), k = await base(this.#clave);
    const deriva = (lado, uso) => crypto.subtle.deriveKey(hkdf(lado, salt), k, { name: 'AES-GCM', length: 256 }, false, [uso]);
    [this.#tx, this.#rx] = await Promise.all([deriva(movil ? 'movil' : 'pc', 'encrypt'), deriva(movil ? 'pc' : 'movil', 'decrypt')]);
  }

  // Las dos colas conservan el orden: el contador de cada mensaje tiene que ser mayor que el anterior.
  cifrar(valor) {
    const datos = utf8.encode(JSON.stringify(valor));
    return this.#cola = this.#cola.then(async () => {
      const cabeza = new Uint8Array(9);
      cabeza[0] = MENSAJE;
      new DataView(cabeza.buffer).setBigUint64(1, BigInt(++this.#n));
      return junta(cabeza, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: junta(new Uint8Array(4), cabeza.subarray(1)) }, this.#tx, datos)));
    });
  }
  /** Devuelve el valor, o falla si no viene de quien tiene la clave o si ya se había recibido. */
  descifrar(b) {
    const r = this.#entrada.then(async () => {
      if (b[0] !== MENSAJE || b.length < 25) throw new Error('Petición no válida');
      const n = Number(new DataView(b.buffer, b.byteOffset).getBigUint64(1));
      if (n <= this.#visto) throw new Error('Petición no válida');
      const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: junta(new Uint8Array(4), b.subarray(1, 9)) }, this.#rx, b.subarray(9));
      this.#visto = n;
      return JSON.parse(texto.decode(claro));
    });
    this.#entrada = r.catch(() => {});
    return r;
  }
}
