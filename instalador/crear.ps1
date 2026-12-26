# Crea dist\Instalar-Raudal-<version>.exe con las herramientas que trae Windows y el Node.js instalado.
# Solo caracteres ASCII: Windows PowerShell 5.1 leeria mal los demas sin BOM.
param([string]$Salida, [string]$Version, [switch]$Rapido) # -Rapido comprime menos: para pruebas
$ErrorActionPreference = 'Stop'
# Lanzado desde PowerShell 7 hereda sus modulos, que Windows PowerShell 5.1 no puede cargar.
$env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine')
$raiz = Split-Path $PSScriptRoot -Parent
if (-not $Salida) { $Salida = Join-Path $raiz 'dist' }
if (-not $Version) { $Version = (Get-Content (Join-Path $raiz 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version }
$node = (Get-Command node.exe).Source
$arq = & $node -p 'process.arch'
if ($arq -ne 'x64') { throw "Hace falta Node.js x64 y este es $arq" }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Add-Type -AssemblyName System.Drawing, System.IO.Compression, System.IO.Compression.FileSystem

# Se construye en una carpeta temporal nueva, fuera de la unidad sincronizada.
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('adm-crear-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
try {
  $ico = Join-Path $PSScriptRoot 'raudal.ico' # el mismo dibujo que public\icon.svg

  $info = Join-Path $tmp 'version.cs'
  $num = ($Version -replace '[^\d.].*$', '') + '.0'
  "[assembly: System.Reflection.AssemblyVersion(`"$num`")]
[assembly: System.Reflection.AssemblyInformationalVersion(`"$Version`")]
[assembly: System.Reflection.AssemblyTitle(`"Raudal`")]
[assembly: System.Reflection.AssemblyProduct(`"Raudal`")]" | Set-Content $info -Encoding UTF8

  function Compilar($destino, $extra) {
    & $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$destino" "/win32icon:$ico" "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')" `
      /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Core.dll /r:Microsoft.CSharp.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
      $extra (Join-Path $PSScriptRoot 'Instalador.cs') $info
    if ($LASTEXITCODE) { throw 'No se pudo compilar' }
  }
  $lanzador = Join-Path $tmp 'Raudal.exe'
  Compilar $lanzador @()

  $licencia = Join-Path (Split-Path $node) 'LICENSE'
  if (-not (Test-Path $licencia)) { $licencia = Join-Path $PSScriptRoot 'NODE-LICENSE.txt' } # copia de la version 26.13.1

  $zip = Join-Path $tmp 'carga.zip'
  $z = [IO.Compression.ZipFile]::Open($zip, 'Create')
  $archivos = @(@($lanzador, 'Raudal.exe'), @($node, 'node.exe'), @($licencia, 'NODE-LICENSE.txt'), @((Join-Path $raiz 'LICENSE'), 'LICENSE.txt'), @((Join-Path $raiz 'package.json'), 'package.json'))
  foreach ($c in 'bin', 'src', 'public', 'extension') {
    Get-ChildItem (Join-Path $raiz $c) -Recurse -File | Where-Object Name -NotIn 'desktop.ini', 'Thumbs.db' |
      ForEach-Object { $archivos += , @($_.FullName, $_.FullName.Substring($raiz.Length + 1).Replace('\', '/')) }
  }
  foreach ($a in $archivos) { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, $a[0], $a[1], $(if ($Rapido) { 'Fastest' } else { 'Optimal' })) }
  $z.Dispose()

  $nombre = "Instalar-Raudal-$Version.exe"
  Compilar (Join-Path $tmp $nombre) @("/resource:$zip,carga.zip")
  New-Item -ItemType Directory -Force $Salida | Out-Null
  $final = Join-Path $Salida $nombre
  Copy-Item (Join-Path $tmp $nombre) $final -Force
  '{0}  {1:N1} MB  SHA-256 {2}' -f $final, ((Get-Item $final).Length / 1MB), (Get-FileHash $final).Hash.ToLower()
} finally { Remove-Item $tmp -Recurse -Force }
