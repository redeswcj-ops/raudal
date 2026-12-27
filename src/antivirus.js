import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEFENDER = path.join(process.env.ProgramFiles ?? '', 'Windows Defender', 'MpCmdRun.exe');
const stamp = f => fs.promises.stat(f).then(s => s.size + '/' + s.mtimeMs, () => null);

/** Analiza un archivo con Microsoft Defender: 'clean', 'threat' o 'failed' (no se pudo analizar). */
export async function scan(file, signal, command = [DEFENDER]) {
  if (command[0] === DEFENDER && !fs.existsSync(DEFENDER)) return 'failed';
  const before = await stamp(file);
  if (!before) return 'failed';
  const result = await new Promise((resolve, reject) => {
    const [exe, ...args] = command;
    // Sin -DisableRemediation, Defender borra o recorta el archivo y responde 0, igual que si estuviera limpio.
    const p = spawn(exe, [...args, '-Scan', '-ScanType', '3', '-DisableRemediation', '-File', path.resolve(file)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal });
    let out = '';
    p.stdout.on('data', b => { out = (out + b).slice(-4000); });
    p.on('error', e => signal?.aborted ? reject(e) : resolve('failed'));
    // El código 2 significa «amenaza» y también «no se pudo analizar»; solo el segundo da un error hr.
    p.on('close', code => resolve(code === 0 ? 'clean' : code === 2 && !/hr = 0x/i.test(out) ? 'threat' : 'failed'));
  });
  // La protección en tiempo real puede retirar o recortar el archivo mientras se analiza.
  return await stamp(file) === before ? result : 'threat';
}
