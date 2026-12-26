# Prueba instalar, abrir, actualizar y desinstalar en una carpeta temporal, con otro puerto y otros datos.
# ADM_PRUEBA cambia el nombre en el registro y en los accesos directos: no toca una instalacion real.
$ErrorActionPreference = 'Stop'
# Lanzado desde PowerShell 7 hereda sus modulos, que Windows PowerShell 5.1 no puede cargar.
$env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine')
$t = Join-Path ([IO.Path]::GetTempPath()) ('adm-prueba-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $t | Out-Null
$env:ADM_PRUEBA = '1'; $env:ADM_PORT = '17899'; $env:ADM_DATA = Join-Path $t 'datos'; $env:ADM_VERSIONES = 'http://127.0.0.1:17898'
$app = Join-Path $t 'La app'; $exe = Join-Path $app 'Raudal.exe'
$clave = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Raudal (prueba)'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Raudal (prueba).lnk'
$inicio = Join-Path ([Environment]::GetFolderPath('Startup')) 'Raudal (prueba).lnk'
function Test-Paso($que, $bien) { if (-not $bien) { throw "FALLA: $que" }; "ok  $que" }
function Start-Paso($ruta, $argumentos) {
  $p = Start-Process $ruta $argumentos -PassThru; $null = $p.Handle
  if (-not $p.WaitForExit(60000)) { throw "FALLA: $ruta no termina" }
  $p.ExitCode
}
function Get-Ping { try { (Invoke-RestMethod 'http://127.0.0.1:17899/api/ping' -TimeoutSec 2).version } catch { $null } }
function Wait-Que($f) { for ($i = 0; $i -lt 60; $i++) { if (& $f) { return $true }; Start-Sleep -Milliseconds 250 }; $false }
try {
  $tareas = '0.0.1', '0.0.2', '9.9.9' | ForEach-Object { Start-Job { & $args[0] -Salida $args[1] -Version $args[2] -Rapido 3>$null } -ArgumentList (Join-Path $PSScriptRoot 'crear.ps1'), $t, $_ }
  $tareas | Receive-Job -Wait -AutoRemoveJob
  $uno = Join-Path $t 'Instalar-Raudal-0.0.1.exe'; $dos = Join-Path $t 'Instalar-Raudal-0.0.2.exe'; $tres = Join-Path $t 'Instalar-Raudal-9.9.9.exe'

  $ajena = Join-Path $t 'ajena'; New-Item -ItemType Directory $ajena | Out-Null; 'mio' | Set-Content (Join-Path $ajena 'mio.txt')
  Test-Paso 'no instala sobre una carpeta con archivos ajenos' ((Start-Paso $uno "/silencioso `"/carpeta=$ajena`"") -eq 1 -and (Get-ChildItem $ajena).Count -eq 1)

  # Un servicio abierto desde el codigo fuente debe dejar paso al instalado.
  $fuente = Join-Path (Split-Path $PSScriptRoot -Parent) 'bin\adm.js'
  Test-Paso 'hay otro servicio abierto desde el codigo' ((Start-Paso (Get-Command node.exe).Source "`"$fuente`" --segundo-plano") -eq 0 -and (Wait-Que { Get-Ping }))
  Test-Paso 'instala' ((Start-Paso $uno "/silencioso /inicio `"/carpeta=$app`"") -eq 0 -and (Test-Path $exe))
  Test-Paso 'cierra el otro servicio' (-not (Get-Ping))
  Test-Paso 'queda registrada' ((Get-ItemProperty $clave).DisplayVersion -eq '0.0.1')
  Test-Paso 'crea los accesos directos' ((Test-Path $menu) -and (Test-Path $inicio))

  # Sin Node.js en el PATH: tiene que usar el suyo.
  $nodo = (Get-Command node.exe).Source
  $env:Path = "$env:WINDIR\System32;$env:WINDIR"
  Test-Paso 'arranca con su propio Node.js' ((Start-Paso $exe '--segundo-plano') -eq 0 -and (Wait-Que { Get-Ping }))
  $propio = Join-Path $app 'node.exe'
  Test-Paso 'el servicio es el instalado' (@(Get-Process node | Where-Object Path -eq $propio).Count -eq 1)
  $ficha = Get-Content (Join-Path $env:ADM_DATA 'token')

  'viejo' | Set-Content (Join-Path $app 'src\viejo.js'); Add-Content (Join-Path $app 'archivos.txt') 'src\viejo.js'
  'mio' | Set-Content (Join-Path $app 'mio.txt')
  Test-Paso 'actualiza con el servicio abierto' ((Start-Paso $dos '/silencioso') -eq 0 -and (Get-ItemProperty $clave).DisplayVersion -eq '0.0.2')
  Test-Paso 'cierra el servicio viejo' (-not (Get-Ping))
  Test-Paso 'quita lo que ya no se usa' (-not (Test-Path (Join-Path $app 'src\viejo.js')))
  Test-Paso 'conserva el inicio con Windows' (Test-Path $inicio)
  Test-Paso 'vuelve a arrancar con los mismos datos' ((Start-Paso $exe '--segundo-plano') -eq 0 -and (Wait-Que { Get-Ping }) -and (Get-Content (Join-Path $env:ADM_DATA 'token')) -eq $ficha)

  # Desde la propia aplicacion: un servidor local hace de GitHub y ofrece la 9.9.9.
  $sitio = Join-Path $t 'sitio.mjs'
  @'
import http from 'node:http'; import fs from 'node:fs'; import crypto from 'node:crypto';
const exe = fs.readFileSync(process.argv[2]);
http.createServer((q, s) => {
  if (q.url === '/releases/latest') { s.writeHead(302, { Location: '/releases/tag/v9.9.9' }); return s.end(); }
  if (q.url.endsWith('.sha256')) return s.end(crypto.createHash('sha256').update(exe).digest('hex'));
  s.end(q.url.endsWith('.exe') ? exe : 'ok');
}).listen(17898, '127.0.0.1');
'@ | Set-Content $sitio -Encoding ASCII
  $servidor = Start-Process $nodo "`"$sitio`" `"$tres`"" -WindowStyle Hidden -PassThru
  # Windows PowerShell descarta la cabecera Cookie: hace falta una sesion.
  $sesion = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $sesion.Cookies.Add((New-Object Net.Cookie 'adm_17899', "$ficha", '/', '127.0.0.1'))
  function Send-Api($ruta) { Invoke-RestMethod "http://127.0.0.1:17899/api/$ruta" -Method Post -ContentType 'application/json' -Body '{}' -WebSession $sesion -TimeoutSec 20 }
  $antes = (Get-NetTCPConnection -LocalPort 17899 -State Listen).OwningProcess
  Test-Paso 'avisa de una version nueva' ((Wait-Que { try { (Send-Api 'update/check').version -eq '9.9.9' } catch { $false } }))
  Send-Api 'update/install' | Out-Null
  Test-Paso 'se actualiza sola' (Wait-Que { (Get-ItemProperty $clave).DisplayVersion -eq '9.9.9' })
  Test-Paso 'vuelve a abrirse tras actualizarse' ((Wait-Que { Get-Ping }) -and (Get-NetTCPConnection -LocalPort 17899 -State Listen).OwningProcess -ne $antes)

  Test-Paso 'desinstala' ((Start-Paso $exe '/desinstalar /silencioso') -eq 0 -and (Wait-Que { -not (Test-Path $clave) }))
  Test-Paso 'cierra el servicio y quita el programa' (-not (Get-Ping) -and -not (Test-Path $exe) -and -not (Test-Path $menu) -and -not (Test-Path $inicio))
  Test-Paso 'respeta los archivos ajenos y los ajustes' (((Get-ChildItem $app).Name -join ',') -eq 'mio.txt' -and (Test-Path (Join-Path $env:ADM_DATA 'token')))
  Test-Paso 'borra su copia temporal' (Wait-Que { -not (Get-ChildItem ([IO.Path]::GetTempPath()) -Filter 'adm-desinstalar-*.exe') })
  'Todo correcto'
} finally {
  if ($servidor) { Stop-Process -Id $servidor.Id -Force -ErrorAction SilentlyContinue }
  Get-NetTCPConnection -LocalPort 17899 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
  Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($t) } | Stop-Process -Force
  Remove-Item $clave, $menu, $inicio -Force -ErrorAction SilentlyContinue
  Start-Sleep 1
  Remove-Item $t -Recurse -Force
}
