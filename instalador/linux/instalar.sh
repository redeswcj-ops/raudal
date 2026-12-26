#!/bin/sh
# Instalador de Raudal para Linux: solo para tu usuario y sin permisos de administrador.
# Uso: sh Instalar-Raudal-Linux.sh [--inicio] [--abrir] [--silencioso]
set -u
umask 022

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-es}}}" in es*) ES=1 ;; *) ES= ;; esac
di() { if [ -n "$ES" ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }
falla() { di "$1" "$2" >&2; exit 1; }

instalar() {
  inicio= abrir= silencioso=
  for a in "$@"; do
    case "$a" in
      --inicio) inicio=1 ;;
      --abrir) abrir=1 ;;
      --silencioso) silencioso=1 ;;
      *) di "Uso: sh $0 [--inicio] [--abrir] [--silencioso]
  --inicio      abre Raudal en segundo plano al iniciar sesión
  --abrir       abre Raudal al terminar
  --silencioso  no muestra mensajes si todo va bien" "Usage: sh $0 [--inicio] [--abrir] [--silencioso]
  --inicio      start Raudal in the background when you log in
  --abrir       open Raudal when finished
  --silencioso  show no messages if all goes well"
         case "$a" in -h|--help|--ayuda) exit 0 ;; *) exit 2 ;; esac ;;
    esac
  done

  [ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || falla "Este instalador es para Linux de 64 bits (x86_64)." "This installer is for 64-bit Linux (x86_64)."
  [ -z "${SUDO_USER:-}" ] || falla "Instálalo sin sudo: Raudal se instala solo para tu usuario." "Run it without sudo: Raudal installs for your user only."
  case "${HOME:-}" in /*) ;; *) falla "No se encuentra tu carpeta personal." "Your home folder was not found." ;; esac

  lib="$HOME/.local/lib" app="$HOME/.local/lib/raudal" vieja="$HOME/.local/lib/raudal.vieja" orden="$HOME/.local/bin/raudal"
  menu="$HOME/.local/share/applications" iconos="$HOME/.local/share/icons/hicolor/scalable/apps" sesion="$HOME/.config/autostart"
  mkdir -p "$lib" "$HOME/.local/bin" "$menu" "$iconos" || falla "No se puede escribir en $HOME/.local" "Cannot write to $HOME/.local"

  # Una instalación cortada a medias dejó apartada la versión anterior.
  if [ -f "$vieja/archivos.txt" ] && [ ! -e "$app" ]; then mv "$vieja" "$app"; fi
  if [ -e "$app" ] && [ ! -f "$app/archivos.txt" ]; then falla "La carpeta $app ya existe y no es de Raudal." "The folder $app already exists and is not Raudal's."; fi
  if [ -e "$orden" ] || [ -L "$orden" ]; then
    [ "$(readlink "$orden")" = ../lib/raudal/raudal ] || falla "El archivo $orden ya existe y no es de Raudal." "The file $orden already exists and is not Raudal's."
  fi

  nueva=$(mktemp -d "$lib/raudal.nueva.XXXXXX") || falla "No se puede escribir en $lib" "Cannot write to $lib"
  trap 'rm -rf "$nueva"; if [ -e "$vieja" ] && [ ! -e "$app" ]; then mv "$vieja" "$app"; fi' EXIT
  trap 'exit 1' HUP INT TERM
  chmod 755 "$nueva"
  tail -n +"$CARGA" "$0" | tar -xzf - -C "$nueva" && [ -f "$nueva/archivos.txt" ] || falla "El instalador está dañado o no hay espacio. Descárgalo otra vez." "The installer is damaged or there is no space left. Download it again."
  "$nueva/node" -e 0 2>/dev/null || falla "Este sistema no puede ejecutar Raudal: necesita una distribución con glibc 2.28 o posterior." "This system cannot run Raudal: it needs a distribution with glibc 2.28 or later."

  "$nueva/node" "$nueva/bin/adm.js" --cerrar
  case $? in 0) activo=1 ;; 3) activo= ;; *) falla "No se pudo cerrar Raudal. Ciérralo e inténtalo otra vez." "Raudal could not be closed. Close it and try again." ;; esac

  rm -rf "$vieja"
  if [ -e "$app" ]; then mv "$app" "$vieja" || falla "No se pudo sustituir la versión anterior." "The previous version could not be replaced."; fi
  if ! mv "$nueva" "$app" || ! "$app/raudal" --version >/dev/null 2>&1; then
    rm -rf "$app"
    if [ -e "$vieja" ]; then mv "$vieja" "$app"; if [ -n "$activo" ]; then "$app/raudal" --segundo-plano; fi; fi
    falla "No se pudo instalar. Se conserva la versión anterior, si la había." "Installation failed. The previous version, if any, was kept."
  fi
  rm -rf "$vieja"

  [ -L "$orden" ] || ln -s ../lib/raudal/raudal "$orden"
  cp "$app/public/icon.svg" "$iconos/raudal.svg"
  acceso "" > "$menu/raudal.desktop"
  if [ -n "$inicio" ]; then mkdir -p "$sesion"; acceso " --segundo-plano" > "$sesion/raudal.desktop"; fi
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$menu" >/dev/null 2>&1; fi

  if [ -n "$abrir" ]; then "$app/raudal"; elif [ -n "$activo" ]; then "$app/raudal" --segundo-plano; fi
  if [ -z "$silencioso" ]; then
    di "Raudal está instalado. Ábrelo desde el menú de aplicaciones o con: ~/.local/bin/raudal
La extensión del navegador está en $app/extension
Para quitarlo: ~/.local/bin/raudal --desinstalar" "Raudal is installed. Open it from the applications menu or with: ~/.local/bin/raudal
The browser extension is in $app/extension
To remove it: ~/.local/bin/raudal --desinstalar"
  fi
}

acceso() {
  ruta=$(printf '%s' "$app/raudal" | sed 's/[\\"`$]/\\\\&/g; s/%/%%/g')
  cat <<FIN
[Desktop Entry]
Type=Application
Name=Raudal
GenericName=Download manager
GenericName[es]=Gestor de descargas
Comment=Fast downloads from all your managers in one place
Comment[es]=Descargas rápidas de todos tus gestores en un solo sitio
Exec="$ruta"$1
Icon=raudal
Terminal=false
Categories=Network;FileTransfer;
FIN
}

