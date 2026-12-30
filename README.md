# Raudal

Gestor de descargas para Windows y Linux que descarga por su cuenta, con reparto dinámico entre conexiones, y reúne en una sola ventana lo que hacen **JDownloader 2**, **qBittorrent** y **aria2/Motrix**. Captura además las descargas de Chrome, Edge, Brave y Firefox. Interfaz en español e inglés. Desde el móvil puedes [ver y manejar las descargas del ordenador](#mando-a-distancia). También hay una app para [Android](#android). Web: [raudal.wicer.app](https://raudal.wicer.app).

La comparación con Internet Download Manager, con lo que iguala, lo que añade y lo que todavía le falta, está en [docs/ANALISIS-IDM.md](docs/ANALISIS-IDM.md). Lo que viene después, en [docs/PROGRAMA.md](docs/PROGRAMA.md).

## Instalar y abrir

### En Windows

Descarga [Instalar-Raudal.exe](https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal.exe) y ábrelo. Sirve para Windows 10 y 11 de 64 bits, no pide permisos de administrador y no necesita Node.js.

- Para **actualizar**, pulsa «Actualizar» cuando Raudal avise de una versión nueva. Baja el instalador de este repositorio, comprueba su suma SHA-256 y lo instala. También puedes abrir tú el instalador nuevo. Se conservan los ajustes, la lista y las descargas a medias.
- Para **desinstalar**, usa Ajustes de Windows, «Aplicaciones instaladas». Los archivos descargados no se tocan.
- El instalador no tiene firma digital, así que Windows puede mostrar un aviso al abrirlo en otro equipo. Antes de seguir, comprueba que `Get-FileHash Instalar-Raudal.exe` en PowerShell da la misma suma que [el archivo publicado](https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal.exe.sha256). Si coincide, pulsa «Más información» y «Ejecutar de todas formas». Si no coincide, no lo abras.
- También funciona sin ventana: `/silencioso`, con `/escritorio`, `/inicio`, `/abrir` y `/carpeta=RUTA` opcionales.

### En Linux

Para distribuciones de 64 bits (x86_64) con glibc 2.28 o posterior, como Ubuntu 20.04, Debian 10 o Fedora 29 en adelante. Se instala solo para tu usuario, sin sudo, y no necesita Node.js.

```bash
curl -LO https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal-Linux.sh
curl -LO https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal-Linux.sh.sha256
sha256sum -c Instalar-Raudal-Linux.sh.sha256 && sh Instalar-Raudal-Linux.sh --abrir
```

- Queda en el menú de aplicaciones y como `~/.local/bin/raudal`. Con `--inicio` arranca en segundo plano al iniciar sesión.
- La ventana se abre con Chrome, Chromium, Edge o Brave. Si no hay ninguno, se abre en tu navegador predeterminado.
- Se actualiza igual que en Windows, desde el aviso de la aplicación o abriendo el instalador nuevo.
- Para desinstalar, `~/.local/bin/raudal --desinstalar`. Con `--borrar-datos` quita también la lista y los ajustes. Los archivos descargados no se tocan.

### Desde el código

Hace falta [Node.js](https://nodejs.org) 24.5 o posterior. No hay dependencias que instalar.

```powershell
npm start
```

Para crear un acceso directo en el escritorio (añade `-IniciarConWindows` para que el servicio arranque con el equipo):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/crear-acceso-directo.ps1
```

Para guardar vídeo (HLS o DASH) no hay que instalar nada: si el equipo no tiene [FFmpeg](https://ffmpeg.org), Raudal baja la primera vez una copia fija de [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (entre 50 y 79 MB) y solo la usa si su suma SHA-256 coincide. FFmpeg es un programa aparte, con licencia LGPL; su código está en su página.

`node scripts/videos.js` baja vídeos públicos de prueba de Apple, Google, Akamai, Mux y Unified Streaming y mide el resultado (necesita `ffprobe`). Con `--propio` usa el FFmpeg que baja Raudal aunque el equipo tenga otro.

## Páginas web y enlaces copiados

- **Pegar una página:** en «Añadir enlaces», pega la dirección de una página web. Raudal busca los archivos que contiene y eliges cuáles bajar. Encuentra los enlaces normales y las direcciones de archivos escritas en el código de la página.
- **Capturar lo que copias:** actívalo en Ajustes, «Capturar los enlaces que copies en cualquier programa». Cuando copies un enlace, Raudal lo ofrece en su ventana y no baja nada hasta que lo elijas. En Linux necesita `xclip` o `xsel`.

- **MediaFire, Google Drive, Dropbox, SharePoint y transfer.it:** pega el enlace público de un archivo y Raudal lo descarga.
  - En Google Drive también sirven las carpetas públicas y los documentos, hojas de cálculo y presentaciones.
  - En transfer.it, si el envío tiene varios archivos, eliges cuáles bajar.
  - Una carpeta de Dropbox llega en un ZIP, y esa descarga no se puede reanudar.
  - SharePoint incluye OneDrive de empresa, pero solo archivos sueltos. OneDrive personal no está incluido.
- **Los demás sitios, con JDownloader 2:** si Raudal no encuentra nada y JDownloader está [conectado](#conectar-otros-gestores), se lo pregunta a él. Tú eliges los archivos, JDownloader los baja en su propia carpeta y el progreso se ve en Raudal. Solo en el ordenador.

Raudal no se salta contraseñas, comprobaciones CAPTCHA, pagos ni límites de descarga. Si un sitio pide algo de eso, ábrelo en el navegador: la extensión puede pasar la descarga a Raudal. Respeta las condiciones de cada sitio y descarga solo lo que tengas derecho a descargar.

Las reglas de cada sitio están en `src/modulos.json` y se actualizan sin instalar otra versión. Raudal las trae de raudal.wicer.app y solo acepta las que llevan su firma. `node scripts/modulos.mjs comprobar` prueba cada una con un archivo público (los de transfer.it caducan: añade un enlace al final de la orden) y `node scripts/modulos.mjs firmar` prepara las nuevas para publicarlas.

## Descomprimir al terminar

Cuando termina de bajar un archivo comprimido, Raudal pregunta si lo descomprimes. En Ajustes puedes elegir que lo haga solo o que no pregunte, y si después se borra el archivo original (por defecto se conserva). En la lista también queda el botón «Descomprimir».

- **ZIP, GZ y TAR** se abren sin instalar nada. Los demás **TAR** comprimidos usan el `tar` del sistema.
- **RAR y 7Z:** Raudal usa 7-Zip (25.01 o posterior) o WinRAR (7.13 o posterior), si los tienes. Sin ellos prueba con el `tar` de Windows, que abre muchos, pero no los RAR en varias partes. En Linux usa `7zz`, `unrar` o `bsdtar`.
- **Android:** solo ZIP, en una carpeta nueva dentro de Descargas/Raudal.

Los archivos salen junto al comprimido, sin escribir encima de nada. Si está dañado, no cabe o contiene rutas que se salen de su carpeta, no deja nada a medias. Si un archivo pide contraseña, Raudal te la pregunta. Puedes guardarla: la prueba sola con los siguientes. En Ajustes, «Contraseñas de archivos comprimidos», se añaden varias a la vez o se olvidan todas.

## Mando a distancia

Con el ordenador encendido y Raudal abierto, el móvil puede ver las descargas, añadir enlaces, pausar, reanudar y quitar. No hay que instalar nada en el teléfono.

1. En el ordenador, pulsa «Mando a distancia» y «Activar».
2. Escanea el código QR con la cámara del móvil. Se abre [raudal.wicer.app/mando](https://raudal.wicer.app/mando/), que puedes guardar en la pantalla de inicio.

El ordenador y el móvil se unen a través de un repetidor (`enlace/`, en Cloudflare). Todo va cifrado de extremo a extremo con una clave que solo está en el código QR: el repetidor no puede leer ni cambiar nada, y no guarda lo que pasa por él. Desde el móvil no se pueden cambiar los ajustes, abrir archivos ni borrar los que ya han terminado.

Quien tenga el código puede manejar tus descargas, así que no lo compartas. «Cambiar el código» desconecta a todos los móviles. El mando está apagado hasta que lo activas.

## Android

Descarga [Raudal.apk](https://github.com/redeswcj-ops/raudal/releases/latest/download/Raudal.apk) en el teléfono y ábrelo. Android te pedirá permiso para instalar apps desde el navegador o el gestor de archivos que uses.

La app de `android/` descarga en el propio teléfono, con varias conexiones, pausa y reanudación. Los enlaces se pegan, llegan con «Compartir» o los pasa un navegador que permita usar otro gestor de descargas, como Firefox. Antes de bajar nada muestra el nombre, el tamaño, el tipo y el sitio. Los archivos quedan en Descargas/Raudal. Si el enlace es de una página web, busca sus archivos para que elijas cuáles bajar. En sus ajustes puedes activar que ofrezca el enlace copiado al abrirla: Android no permite leer lo copiado mientras la app está en segundo plano. Pide Android 10 o posterior. Avisa cuando hay una versión nueva y abre su descarga en el navegador. Para controlar las descargas del ordenador está el [mando a distancia](#mando-a-distancia).

Para compilarla bastan el SDK de Android y Java 17, con `ANDROID_HOME` y `JAVA_HOME` definidos:

```powershell
node android/crear.js --pruebas
node android/crear.js
```

## Extensión del navegador

Al abrirse por primera vez, Raudal explica estos pasos. Después están en «Extensión del navegador», en la barra lateral.

1. Abre `chrome://extensions` (o `edge://extensions`, `brave://extensions`).
2. Activa el modo de desarrollador.
3. Pulsa «Cargar descomprimida» y elige la carpeta `extension` (si usaste el instalador, `%LOCALAPPDATA%\Programs\Raudal\extension` en Windows o `~/.local/lib/raudal/extension` en Linux).
4. Acepta en la página que abre la extensión. Hasta entonces no lee ni envía nada.

En Firefox (140 o posterior): abre `about:debugging#/runtime/this-firefox`, pulsa «Cargar complemento temporal» y elige `extension/manifest.json`. La primera vez, la aplicación pide permiso para esa extensión. Firefox la quita al cerrarse; para dejarla fija tendría que firmarla Mozilla.

A partir de ahí las descargas de más de 1 MB pasan a la aplicación. Si la aplicación está cerrada o no puede obtener el mismo archivo, la descarga sigue en el navegador. El umbral, los sitios excluidos y el vídeo detectado en la pestaña están en el botón de la extensión.

## Conectar otros gestores

Cada conexión se activa en Ajustes.

| Gestor | Qué hay que activar en él |
|---|---|
| JDownloader 2 | Ajustes avanzados, «RemoteAPI», «Deprecated Api». Reinícialo después. |
| qBittorrent | Opciones, Interfaz web: actívala y pon usuario y contraseña. |
| aria2 / Motrix | RPC activado (`aria2c --enable-rpc`). Motrix ya lo trae; copia su clave si tiene. |

IDM no ofrece una vía conocida para leer o controlar su lista desde otro programa. Sí se pueden importar sus listas exportadas (`.ef2` o `.txt`) al añadir enlaces.

## Privacidad y seguridad

- Dudas frecuentes de uso: [ayuda](https://raudal.wicer.app/ayuda).
- Qué datos usa la extensión y a dónde van: [política de privacidad](https://raudal.wicer.app/privacidad).
- El servicio solo escucha en `127.0.0.1` y exige una clave local. No envía datos a terceros. Si activas el mando a distancia, se conecta además al repetidor, que solo ve mensajes cifrados.
- Raudal consulta en GitHub si hay una versión nueva al abrirse y cada 6 horas, y en raudal.wicer.app si hay reglas nuevas para los sitios. Las dos cosas se desactivan en Ajustes, «Avisar cuando haya una versión nueva».
- La captura de enlaces copiados está apagada hasta que la activas. Solo lee enlaces, no guarda ni envía el resto de lo que copias, y respeta la marca de los gestores de contraseñas en Windows y Android.
- Las cookies que pasa la extensión se guardan mientras dura la descarga y se borran al completarse.
- Las contraseñas de los sitios, de los otros gestores y de los archivos comprimidos, y las cookies de las descargas, se guardan cifradas con la protección de datos de Windows (DPAPI) y solo se abren con tu cuenta de Windows. Un programa que ya se ejecute con tu cuenta sí podría leerlas. En Linux se cifran con una clave que guarda el llavero de tu sesión (GNOME, KDE u otro compatible), si está instalado `secret-tool` (paquete `libsecret-tools` en Debian y Ubuntu, `libsecret` en Fedora y Arch). Sin él, y en macOS, se guardan sin cifrar, en un archivo que solo puede leer tu usuario. Ajustes dice cuál de los dos casos es el tuyo.
- En Android, las contraseñas de los archivos comprimidos se cifran con una clave del almacén de claves del teléfono.
- Al abrir un 7Z con contraseña, o un RAR cuya contraseña lleva acentos u otros caracteres fuera del inglés, Raudal se la pasa a 7-Zip o WinRAR en la línea de órdenes. Mientras dura, otro programa de tu cuenta podría verla.
- Los archivos descargados llevan la marca de Internet de Windows, para que SmartScreen y el antivirus los traten como tales.
- Las contraseñas de un sitio solo se envían a ese servidor exacto. FTP las transmite sin cifrar por la red.
- No se descarga vídeo con DRM.

## Desarrollo

```powershell
npm test
```

```powershell
npm run bench
```

Para medir contra IDM, si lo tienes instalado:

```powershell
npm run bench:idm
```

Para descargar de sitios reales, con un cierre a mitad de cada descarga, y comprobar el contenido con la suma que publica cada uno (baja 1,6 GB, u otros 7 GB con `-- <carpeta> --grandes`):

```powershell
npm run test:sitios -- D:/pruebas
```

Y para comparar con IDM en esos sitios:

```powershell
npm run bench:sitios -- D:/pruebas
```

Para crear el instalador en `dist/` (en Windows, con Node.js x64) y para probarlo sin tocar una instalación real (en Linux, `npm run instalador:linux` y `npm run test:instalador:linux`):

```powershell
npm run instalador
```

```powershell
npm run test:instalador
```

```powershell
npm run test:navegadores
```

```powershell
npm run extension
```

`test:navegadores` comprueba la captura en los Chrome, Edge, Brave y Firefox instalados, con perfiles temporales. `extension` crea en `dist/extension/` los paquetes para las tiendas; sus textos están en `docs/tiendas/FICHA.md`.

`ADM_PORT` y `ADM_DATA` cambian el puerto (17890) y la carpeta de datos; la extensión usa siempre el puerto 17890.

| Carpeta | Contenido |
|---|---|
| `src/` | Motor, cola, servicio local y conectores (`src/providers/`) |
| `public/` | Interfaz |
| `extension/` | Extensión para Chromium y Firefox |
| `instalador/` | Instaladores y lanzadores para Windows y Linux |
| `enlace/`, `web/` | Repetidor del mando a distancia; web y página del mando |
| `test/`, `scripts/` | Pruebas, medición y acceso directo |

## Licencia

[MIT](LICENSE). Los instaladores incluyen Node.js, con [su propia licencia](instalador/NODE-LICENSE.txt).
