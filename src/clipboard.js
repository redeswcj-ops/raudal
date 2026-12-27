// Captura de enlaces copiados. Está apagada salvo que se active en Ajustes: nada se guarda ni se envía,
// y lo que no lleva enlaces no llega siquiera a salir del lector.
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

const LINK = /(?:https?|ftps?|ftpes):\/\/|magnet:\?/i;
const MAX = 500000;

// La primera lectura solo sirve de referencia: lo copiado antes de activar la captura no cuenta.
// Los gestores de contraseñas marcan lo que copian con esos dos formatos para que nadie lo lea.
// Termina solo si desaparece el servicio.
const SCRIPT = pid => `[void][Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
$p=[Diagnostics.Process]::GetProcessById(${pid});$c=[Windows.Forms.Clipboard];$last=$null
while(!$p.HasExited){
try{$d=$c::GetDataObject();$t=''
if($d -and !$d.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing') -and !$d.GetDataPresent('Clipboard Viewer Ignore') -and $d.GetDataPresent('UnicodeText')){$t=[string]$d.GetData('UnicodeText')}
if($t -cne $last){if($null -ne $last -and $t.Length -lt ${MAX} -and $t -match '(https?|ftps?|ftpes)://|magnet:\\?'){[Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)));[Console]::Out.Flush()}
$last=$t}}catch{}
[Threading.Thread]::Sleep(800)}`;

const READERS = [['xclip', ['-o', '-selection', 'clipboard']], ['xsel', ['-ob']]];
const read = ([cmd, args]) => new Promise(r => execFile(cmd, args, { timeout: 3000, maxBuffer: MAX * 4 }, (e, out) => r({ missing: e?.code === 'ENOENT', text: e ? '' : out })));

/** ¿Se puede leer lo que se copia en este equipo? Si no, explica qué falta. */
export async function canWatch() {
  if (process.platform === 'win32') return;
  for (const r of READERS) if (!(await read(r)).missing) return;
  throw new Error('Para capturar lo que copias instala xclip o xsel');
}

/** Llama a `onText` con cada texto copiado que lleve enlaces. Devuelve cómo pararlo. */
export function watchClipboard(onText) {
  let stopped = false, child, timer;
  if (process.platform === 'win32') {
    const start = () => {
      const born = Date.now();
      let buf = '';
      child = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Sta', '-Command', SCRIPT(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.setEncoding('latin1');
      child.stdout.on('data', d => {
        const lines = (buf + d).split(/\r?\n/);
        buf = lines.pop();
        for (const l of lines) if (l && !stopped) onText(Buffer.from(l, 'base64').toString('utf8'));
      });
      child.on('error', () => {});
      child.on('close', () => { if (!stopped) timer = setTimeout(start, Date.now() - born > 60000 ? 2000 : 60000).unref(); });
    };
    start();
  } else {
    let last = null;
    const loop = async () => {
      let r;
      for (const x of READERS) if (!(r = await read(x)).missing) break;
      if (stopped) return;
      if (r.text !== last) { if (last !== null && r.text.length < MAX && LINK.test(r.text)) onText(r.text); last = r.text; }
      timer = setTimeout(loop, 1000).unref();
    };
    loop();
  }
  return () => { stopped = true; clearTimeout(timer); child?.kill(); };
}
