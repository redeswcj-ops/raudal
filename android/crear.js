// Crea el APK con las herramientas del SDK de Android y Java 17, sin Gradle ni dependencias.
//   node android/crear.js [--pruebas] [--salida carpeta]
// Necesita ANDROID_HOME y JAVA_HOME. Para firmar una versión pública: RAUDAL_FIRMA (almacén .p12)
// y RAUDAL_FIRMA_CLAVE (archivo con la contraseña). Sin ellas usa una firma de prueba nueva cada vez.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const aqui = import.meta.dirname, win = process.platform === 'win32', exe = win ? '.exe' : '';
const { JAVA_HOME, ANDROID_HOME, RAUDAL_FIRMA, RAUDAL_FIRMA_CLAVE } = process.env;
if (!JAVA_HOME) throw new Error('Falta JAVA_HOME');
const correr = (cmd, ...args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Falló ${path.basename(cmd)}: ${r.error ?? r.status}`);
};
const java = (n) => path.join(JAVA_HOME, 'bin', n + exe);
const archivos = (d, ext) => fs.readdirSync(d, { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(d, f));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raudal-apk-'));
try {
  if (process.argv.includes('--pruebas')) {
    correr(java('javac'), '-encoding', 'UTF-8', '--release', '11', '-d', tmp, path.join(aqui, 'src/app/raudal/android/Motor.java'), path.join(aqui, 'src/app/raudal/android/Novedad.java'), path.join(aqui, 'test/PruebaMotor.java'));
    correr(java('java'), '-Dstdout.encoding=UTF-8', '-cp', tmp, 'app.raudal.android.PruebaMotor');
  } else {
    if (!ANDROID_HOME) throw new Error('Falta ANDROID_HOME');
    const mayor = (d) => path.join(d, fs.readdirSync(d).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));
    const bt = mayor(path.join(ANDROID_HOME, 'build-tools'));
    const lib = path.join(ANDROID_HOME, 'platforms/android-34/android.jar');
    const { version } = JSON.parse(fs.readFileSync(path.join(aqui, '../package.json'), 'utf8'));
    const [a, b, c] = version.split('.').map(Number);
    const p = (n) => path.join(tmp, n);
    const herramienta = (n) => path.join(bt, n + exe);
    for (const d of ['gen', 'clases', 'dex']) fs.mkdirSync(p(d));
    correr(herramienta('aapt2'), 'compile', '--dir', path.join(aqui, 'res'), '-o', p('res.zip'));
    correr(herramienta('aapt2'), 'link', '-I', lib, '--manifest', path.join(aqui, 'AndroidManifest.xml'), '--java', p('gen'), '-o', p('base.apk'),
      '--min-sdk-version', '29', '--target-sdk-version', '34', '--version-name', version, '--version-code', String(a * 10000 + b * 100 + c), p('res.zip'));
    correr(java('javac'), '-encoding', 'UTF-8', '-Xlint:-options', '-source', '11', '-target', '11', '-classpath', lib, '-d', p('clases'), ...archivos(path.join(aqui, 'src'), '.java'), ...archivos(p('gen'), '.java'));
    correr(java('java'), '-cp', path.join(bt, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '29', '--lib', lib, '--output', p('dex'), ...archivos(p('clases'), '.class'));
    correr(java('jar'), '--update', '--no-manifest', '--file', p('base.apk'), '-C', p('dex'), 'classes.dex');
    correr(herramienta('zipalign'), '-p', '4', p('base.apk'), p('listo.apk'));
    let firma = RAUDAL_FIRMA, clave = RAUDAL_FIRMA_CLAVE && `file:${RAUDAL_FIRMA_CLAVE}`;
    if (!firma) {
      firma = p('prueba.p12'); clave = 'pass:prueba';
      correr(java('keytool'), '-genkeypair', '-keystore', firma, '-storetype', 'PKCS12', '-storepass', 'prueba', '-alias', 'raudal', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '365', '-dname', 'CN=Raudal prueba');
    }
    const i = process.argv.indexOf('--salida');
    const salida = i > 0 ? process.argv[i + 1] : path.join(aqui, '../dist');
    fs.mkdirSync(salida, { recursive: true });
    const apk = path.join(salida, `Raudal-${version}${RAUDAL_FIRMA ? '' : '-prueba'}.apk`);
    correr(java('java'), '-jar', path.join(bt, 'lib/apksigner.jar'), 'sign', '--ks', firma, '--ks-pass', clave, '--v4-signing-enabled', 'false', '--out', apk, p('listo.apk'));
    correr(java('java'), '-jar', path.join(bt, 'lib/apksigner.jar'), 'verify', '--min-sdk-version', '29', apk);
    console.log(`${apk}  ${(fs.statSync(apk).size / 1024).toFixed(0)} KB`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
