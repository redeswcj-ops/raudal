# Crea el acceso directo en el escritorio. Con -IniciarConWindows, también el arranque en segundo plano.
param([switch]$IniciarConWindows)
$raiz = Split-Path $PSScriptRoot -Parent
$node = (Get-Command node -ErrorAction Stop).Source
$shell = New-Object -ComObject WScript.Shell
function New-Acceso($carpeta, $extra) {
  $a = $shell.CreateShortcut((Join-Path $carpeta 'Raudal.lnk'))
  $a.TargetPath = $node
  $a.Arguments = '"{0}" {1}' -f (Join-Path $raiz 'bin\adm.js'), $extra
  $a.WorkingDirectory = $raiz
  $a.WindowStyle = 7
  $a.IconLocation = Join-Path $raiz 'instalador\raudal.ico'
  $a.Save()
}
New-Acceso ([Environment]::GetFolderPath('Desktop')) ''
if ($IniciarConWindows) { New-Acceso ([Environment]::GetFolderPath('Startup')) '--segundo-plano' }
Write-Host 'Listo.'
