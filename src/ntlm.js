import crypto from 'node:crypto';

/** MD4 (RFC 1320). OpenSSL 3 ya no lo ofrece y NTLM lo necesita. */
export function md4(input) {
  const len = input.length, buf = Buffer.alloc(((len + 8 >> 6) + 1) * 64);
  input.copy(buf); buf[len] = 0x80;
  buf.writeUInt32LE((len * 8) >>> 0, buf.length - 8);
  buf.writeUInt32LE(Math.floor(len / 0x20000000), buf.length - 4);
  const rol = (x, n) => (x << n) | (x >>> (32 - n));
  const rounds = [
    [(x, y, z) => (x & y) | (~x & z), 0, [3, 7, 11, 19], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]],
    [(x, y, z) => (x & y) | (x & z) | (y & z), 0x5a827999, [3, 5, 9, 13], [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15]],
    [(x, y, z) => x ^ y ^ z, 0x6ed9eba1, [3, 9, 11, 15], [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15]],
  ];
  let s = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let o = 0; o < buf.length; o += 64) {
    let [a, b, c, d] = s;
    for (const [f, k, shift, order] of rounds) for (let i = 0; i < 16; i++) {
      const v = rol((a + f(b, c, d) + buf.readUInt32LE(o + order[i] * 4) + k) | 0, shift[i % 4]);
      [a, b, c, d] = [d, v, b, c];
    }
    s = [s[0] + a, s[1] + b, s[2] + c, s[3] + d].map(x => x | 0);
  }
  const out = Buffer.alloc(16);
  s.forEach((x, i) => out.writeInt32LE(x, i * 4));
  return out;
}

const hmac = (key, ...parts) => { const h = crypto.createHmac('md5', key); for (const p of parts) h.update(p); return h.digest(); };
const utf16 = s => Buffer.from(s, 'utf16le');
const FLAGS = 0xa0088205; // Unicode, NTLM, seguridad de sesión extendida, 128 y 56 bits

export function type1() {
  const b = Buffer.alloc(32);
  b.write('NTLMSSP\0', 'latin1'); b.writeUInt32LE(1, 8); b.writeUInt32LE(FLAGS, 12);
  b.writeUInt32LE(32, 20); b.writeUInt32LE(32, 28);
  return b.toString('base64');
}

export function parseType2(b64) {
  const b = Buffer.from(b64, 'base64');
  if (b.length < 32 || b.toString('latin1', 0, 8) !== 'NTLMSSP\0' || b.readUInt32LE(8) !== 2) return null;
  const n = b.length >= 48 ? b.readUInt16LE(40) : 0, off = n ? b.readUInt32LE(44) : 0;
  return { challenge: b.subarray(24, 32), info: b.subarray(off, off + n) };
}

/** Respuestas NTLMv2 y LMv2 (MS-NLMP 3.3.2). */
export function ntlmv2({ user, password, domain, challenge, info, client = crypto.randomBytes(8), time }) {
  const key = hmac(md4(utf16(password)), utf16(user.toUpperCase() + domain));
  if (!time) {
    for (let i = 0; i + 4 <= info.length;) { // hora del servidor, si la envía
      const id = info.readUInt16LE(i), n = info.readUInt16LE(i + 2);
      if (id === 7 && n === 8) time = info.subarray(i + 4, i + 12);
      if (!id) break;
      i += 4 + n;
    }
  }
  if (!time) { time = Buffer.alloc(8); time.writeBigUInt64LE((BigInt(Date.now()) + 11644473600000n) * 10000n); }
  const blob = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]), time, client, Buffer.alloc(4), info, Buffer.alloc(4)]);
  return { nt: Buffer.concat([hmac(key, challenge, blob), blob]), lm: Buffer.concat([hmac(key, challenge, client), client]) };
}

/** `user` admite DOMINIO\usuario o usuario@dominio. */
export function type3(login, { challenge, info }) {
  const m = /^([^\\]*)\\(.*)$/s.exec(login.user), domain = m ? m[1] : '', user = m ? m[2] : login.user;
  const { nt, lm } = ntlmv2({ user, password: login.password ?? '', domain, challenge, info });
  const parts = [lm, nt, utf16(domain), utf16(user), utf16('ADM'), Buffer.alloc(0)];
  const head = Buffer.alloc(64);
  head.write('NTLMSSP\0', 'latin1'); head.writeUInt32LE(3, 8);
  let off = 64;
  parts.forEach((p, i) => { const o = 12 + i * 8; head.writeUInt16LE(p.length, o); head.writeUInt16LE(p.length, o + 2); head.writeUInt32LE(off, o + 4); off += p.length; });
  head.writeUInt32LE(FLAGS, 60);
  return Buffer.concat([head, ...parts]).toString('base64');
}
