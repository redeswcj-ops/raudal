import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEFENDER = path.join(process.env.ProgramFiles ?? '', 'Windows Defender', 'MpCmdRun.exe');

/** Analiza un archivo con Microsoft Defender: 'clean', 'threat' o 'failed' (no se pudo analizar). */
export function scan(file, signal, command = [DEFENDER]) {
  if (command[0] === DEFENDER && !fs.existsSync(DEFENDER)) return Promise.resolve('failed');
  return new Promise((resolve, reject) => {
    const [exe, ...args] = command;
    const p = spawn(exe, [...args, '-Scan', '-ScanType', '3', '-File', path.resolve(file)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal });
    let out = '';
    p.stdout.on('data', b => { out = (out + b).slice(-4000); });
    p.on('error', e => signal?.aborted ? reject(e) : resolve('failed'));
    // El código 2 significa «amenaza» y también «no se pudo analizar»; solo el segundo da un error hr.
    p.on('close', code => resolve(code === 0 ? 'clean' : code === 2 && !/hr = 0x/i.test(out) ? 'threat' : 'failed'));
  });
}
