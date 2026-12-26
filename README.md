# Raudal

Gestor de descargas para Windows que descarga por su cuenta, con reparto dinámico entre conexiones, y reúne en una sola ventana lo que hacen **JDownloader 2**, **qBittorrent** y **aria2/Motrix**. Captura además las descargas de Chrome, Edge y Brave, y tiene una extensión preparada para Firefox, aún sin probar en él. Interfaz en español e inglés. También hay una app para [Android](#android). Web: [raudal.wicer.app](https://raudal.wicer.app).

La comparación con Internet Download Manager, con lo que iguala, lo que añade y lo que todavía le falta, está en [docs/ANALISIS-IDM.md](docs/ANALISIS-IDM.md). Lo que viene después, en [docs/PROGRAMA.md](docs/PROGRAMA.md).

## Instalar y abrir

### Con el instalador

Descarga [Instalar-Raudal.exe](https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal.exe) y ábrelo. Sirve para Windows 10 y 11 de 64 bits, no pide permisos de administrador y no necesita Node.js.

- Para **actualizar**, abre el instalador de la versión nueva: conserva los ajustes, la lista y las descargas a medias.
- Para **desinstalar**, usa Ajustes de Windows, «Aplicaciones instaladas». Los archivos descargados no se tocan.
- El instalador no tiene firma digital, así que Windows puede mostrar un aviso al abrirlo en otro equipo. Antes de seguir, comprueba que `Get-FileHash Instalar-Raudal.exe` en PowerShell da la misma suma que [el archivo publicado](https://github.com/redeswcj-ops/raudal/releases/latest/download/Instalar-Raudal.exe.sha256). Si coincide, pulsa «Más información» y «Ejecutar de todas formas». Si no coincide, no lo abras.
- También funciona sin ventana: `/silencioso`, con `/escritorio`, `/inicio`, `/abrir` y `/carpeta=RUTA` opcionales.

### Desde el código

Hace falta [Node.js](https://nodejs.org) 24.5 o posterior. No hay dependencias que instalar.

```powershell
npm start
```

Para crear un acceso directo en el escritorio (añade `-IniciarConWindows` para que el servicio arranque con el equipo):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/crear-acceso-directo.ps1
```

Para guardar vídeo HLS hace falta también [ffmpeg](https://ffmpeg.org) en el PATH.

## Android

Descarga [Raudal.apk](https://github.com/redeswcj-ops/raudal/releases/latest/download/Raudal.apk) en el teléfono y ábrelo. Android te pedirá permiso para instalar apps desde el navegador o el gestor de archivos que uses.

La app de `android/` descarga en el propio teléfono, con varias conexiones, pausa y reanudación. Los enlaces se pegan o llegan con «Compartir» desde el navegador, y los archivos quedan en Descargas/Raudal. Pide Android 10 o posterior. No controla las descargas del ordenador ni los otros gestores.

Para compilarla bastan el SDK de Android y Java 17, con `ANDROID_HOME` y `JAVA_HOME` definidos:

```powershell
node android/crear.js --pruebas
node android/crear.js
```

## Extensión del navegador

1. Abre `chrome://extensions` (o `edge://extensions`, `brave://extensions`).
2. Activa el modo de desarrollador.
3. Pulsa «Cargar descomprimida» y elige la carpeta `extension` (si usaste el instalador, `%LOCALAPPDATA%\Programs\Raudal\extension`).

En Firefox (128 o posterior): abre `about:debugging#/runtime/this-firefox`, pulsa «Cargar complemento temporal» y elige `extension/manifest.json`. La primera vez, la aplicación pide permiso para esa extensión. Firefox la quita al cerrarse; para dejarla fija tendría que firmarla Mozilla.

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

- El servicio solo escucha en `127.0.0.1` y exige una clave local. No envía datos a terceros.
- Las cookies que pasa la extensión se guardan mientras dura la descarga y se borran al completarse.
- **Las contraseñas de los otros gestores y las de los sitios que guardes se almacenan sin cifrar** en `%LOCALAPPDATA%\AdministradorDeDescargas\settings.json`. Usa una contraseña exclusiva para la interfaz web de qBittorrent.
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

Para crear el instalador en `dist/` (en Windows, con Node.js x64) y para probarlo sin tocar una instalación real:

```powershell
npm run instalador
```

```powershell
npm run test:instalador
```

`ADM_PORT` y `ADM_DATA` cambian el puerto (17890) y la carpeta de datos; la extensión usa siempre el puerto 17890.

| Carpeta | Contenido |
|---|---|
| `src/` | Motor, cola, servicio local y conectores (`src/providers/`) |
| `public/` | Interfaz |
| `extension/` | Extensión para Chromium y Firefox |
| `instalador/` | Instalador y lanzador para Windows |
| `test/`, `scripts/` | Pruebas, medición y acceso directo |

## Licencia

[MIT](LICENSE). El instalador incluye Node.js, con [su propia licencia](instalador/NODE-LICENSE.txt).
