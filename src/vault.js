import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const PREFIX = 'raudal:1:';
const USERINFO = /^[a-z][\w+.-]*:\/\/[^/?#\s]*@/i;
const secret = (k, v) => typeof v === 'string' && v !== '' && (k === 'password' || k === 'cookies' || USERINFO.test(v));

/** Protección de datos de Windows: solo la misma cuenta, en el mismo equipo, puede deshacerla. */
function dpapi(action, base64) {
  // Sin Add-Type ni módulos: heredados de PowerShell 7 no cargan en Windows PowerShell. El dato va por la entrada, no en la línea de comandos.
  const script = `$ErrorActionPreference='Stop';[void][Reflection.Assembly]::LoadWithPartialName('System.Security');[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}([Convert]::FromBase64String([Console]::In.ReadLine()),$null,'CurrentUser'))`;
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { input: base64 + '\n', encoding: 'utf8', timeout: 20000, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
  if (!out) throw new Error();
  return out;
}

/** Llavero de la sesión de Linux (GNOME, KDE…) con secret-tool. La clave se queda en el llavero; el archivo solo guarda con qué nombre buscarla. */
export const keyring = (run = secretTool) => Object.assign((action, data) => {
  if (action === 'Unprotect') return run(['lookup', 'application', 'raudal', 'id', data]).trim();
  const id = crypto.randomUUID();
  run(['store', '--label=Raudal', 'application', 'raudal', 'id', id], data);
  if (run(['lookup', 'application', 'raudal', 'id', id]).trim() !== data) throw new Error(); // sin esta comprobación podría perderse todo lo cifrado
  return id;
}, { file: 'clave.llavero' });
// Si el llavero está bloqueado, el escritorio pide su contraseña: hay que dar tiempo a escribirla.
const secretTool = (args, input = '') => execFileSync('secret-tool', args, { input, encoding: 'utf8', timeout: 60000, stdio: ['pipe', 'pipe', 'ignore'] });
function system() {
  if (process.platform === 'win32') return dpapi;
  if (process.platform !== 'linux' || !(process.env.DBUS_SESSION_BUS_ADDRESS || fs.existsSync(path.join(process.env.XDG_RUNTIME_DIR || '/nada', 'bus')))) return null;
  return (process.env.PATH ?? '').split(':').some(d => d && fs.existsSync(path.join(d, 'secret-tool'))) ? keyring() : null;
}

/**
 * Cifra contraseñas, cookies y enlaces con clave al escribir los JSON de la carpeta de datos.
 * Windows, o el llavero en Linux, protege una clave aleatoria una sola vez; los valores se cifran con ella (AES-256-GCM).
 */
export class Vault {
  #key = null;
  #bad = false; // la clave guardada no se puede abrir
  failed = false; // no se puede cifrar: se guarda en claro y la interfaz lo dice
  lost = false; // había valores cifrados que no se pudieron leer
  legacy = false; // había valores en claro de una versión anterior
  constructor(dir, protect = system()) {
    this.file = path.join(dir, protect?.file ?? 'clave.dpapi');
    this.protect = protect;
  }
  get active() { return !!this.protect && !this.failed; }

  #load() {
    if (this.#key || this.#bad || !this.protect || !fs.existsSync(this.file)) return this.#key;
    for (let i = 0; i < 2 && !this.#key; i++) {
      try {
        const k = Buffer.from(this.protect('Unprotect', fs.readFileSync(this.file, 'utf8').trim()), 'base64');
        if (k.length === 32) this.#key = k;
      } catch (e) { if (e.code === 'ETIMEDOUT' && this.protect.file) break; } // el llavero ya esperó un minuto a que alguien lo abriera
    }
    this.#bad = !this.#key;
    return this.#key;
  }

  #create() {
    if (this.failed) return null;
    try {
      const k = crypto.randomBytes(32), wrapped = this.protect('Protect', k.toString('base64'));
      // Una clave que hoy no se abre puede abrirse otro día: se aparta, no se pisa.
      if (this.#bad) fs.renameSync(this.file, this.file + '.anterior');
      fs.writeFileSync(this.file + '.tmp', wrapped, { mode: 0o600 });
      fs.renameSync(this.file + '.tmp', this.file);
      this.#bad = false;
      return this.#key = k;
    } catch { this.failed = true; return null; }
  }

  #seal(v) {
    const key = this.#load() ?? this.#create();
    if (!key) return v;
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(v, 'utf8'), c.final()]);
    return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  #open(v) {
    try {
      const b = Buffer.from(v.slice(PREFIX.length), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', this.#load(), b.subarray(0, 12), { authTagLength: 16 });
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    } catch { this.lost = true; return ''; }
  }

  /** Para JSON.stringify y JSON.parse. */
  replacer = (k, v) => this.protect && secret(k, v) ? this.#seal(v) : v;
  reviver = (k, v) => {
    if (typeof v !== 'string') return v;
    if (v.startsWith(PREFIX)) return this.#open(v);
    if (this.protect && secret(k, v)) this.legacy = true;
    return v;
  };
}

/** Quita contraseñas y cookies de un JSON dañado, que ya no se puede interpretar. */
export const redact = text => text
  .replace(/("(?:password|cookies)"\s*:\s*")(?!raudal:1:)(?:[^"\\]|\\.)*/g, '$1')
  .replace(/([a-z][\w+.-]*:\/\/)[^/?#\s"]*@/gi, '$1');
