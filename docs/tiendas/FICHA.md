# Fichas de la extensión en las tiendas

Todo lo que piden los formularios, listo para copiar. Los paquetes se crean con `npm run extension` en `dist/extension/`: `raudal-chromium-<versión>.zip` para Chrome y Edge, y `raudal-firefox-<versión>.zip` para Mozilla.

| Tienda | Cuenta | Coste |
| --- | --- | --- |
| [Chrome Web Store](https://chrome.google.com/webstore/devconsole) | Google | Un pago único de registro |
| [Edge Add-ons](https://partner.microsoft.com/dashboard/microsoftedge) | Microsoft | Gratis |
| [Firefox Add-ons](https://addons.mozilla.org/developers/) | Mozilla | Gratis |

Datos comunes:

- Nombre: Raudal
- Categoría: herramientas o productividad
- Web: https://raudal.wicer.app/
- Ayuda: https://github.com/redeswcj-ops/raudal/issues
- Política de privacidad: https://raudal.wicer.app/privacidad
- Licencia (Mozilla): MIT
- Logotipo de 300×300 (Edge): `logo-300.png`. El icono de 128×128 va en el paquete.
- Capturas de 1280×800: `captura-1.png` y `captura-2.png`

## Descripción en español

Resumen: Envía las descargas del navegador a Raudal, en este equipo.

> Raudal es un gestor de descargas gratuito y de código abierto. Esta extensión le pasa las descargas de tu navegador.
>
> Necesitas la aplicación Raudal para Windows o Linux. Descárgala en https://raudal.wicer.app/
>
> Qué hace:
>
> • Captura las descargas del navegador y las baja con Raudal, por varias conexiones a la vez.
> • Usa tu sesión iniciada, así que funciona con archivos que piden entrar en una cuenta.
> • Si Raudal está cerrado o no puede con un archivo, la descarga sigue en el navegador.
> • Envía un enlace, o todos los de una página, desde el menú del botón derecho.
> • Muestra los vídeos y audios que se cargan en la pestaña para que elijas cuál bajar, con qué calidad, en qué idioma y con qué subtítulos. No funciona con vídeos protegidos con DRM.
> • Permite elegir desde qué tamaño capturar y en qué sitios no hacerlo.
>
> Tus datos:
>
> La extensión no lee ni envía nada hasta que lo aceptas. Después envía los datos de cada descarga, incluidas las cookies del sitio que tiene el archivo, solo a la aplicación Raudal de tu ordenador. No hay anuncios ni estadísticas.

## Descripción en inglés

Summary: Sends the browser’s downloads to Raudal, on this computer.

> Raudal is a free, open-source download manager. This extension hands your browser’s downloads over to it.
>
> You need the Raudal app for Windows or Linux. Get it at https://raudal.wicer.app/
>
> What it does:
>
> • Captures the browser’s downloads and fetches them with Raudal over several connections at once.
> • Uses your signed-in session, so it works with files that require an account.
> • If Raudal is closed or cannot handle a file, the download continues in the browser.
> • Sends one link, or every link on a page, from the right-click menu.
> • Lists the videos and audio that load in the tab so you can choose which to download. It does not work with DRM-protected video.
> • Lets you choose the minimum size to capture and the sites to skip.
>
> Your data:
>
> The extension reads and sends nothing until you accept. After that it sends the details of each download, including the cookies of the site that hosts the file, only to the Raudal app on your computer. There are no ads or statistics.

## Finalidad única

Pass the browser’s downloads to the Raudal download manager installed on the same computer.

## Justificación de cada permiso

| Permiso | Texto para el formulario |
| --- | --- |
| `downloads` | Detects a new download, offers it to the Raudal app and cancels it in the browser only when the app has accepted it. |
| `cookies` | Reads the cookies of the site that hosts the file being downloaded, so that the local app can fetch files that require the user’s signed-in session. |
| `contextMenus` | Adds “Download with Raudal” and “Send all links on the page” to the right-click menu. |
| `storage` | Stores the user’s consent, the minimum size and the sites to skip. The list of media in each tab is kept in session memory only. |
| `scripting` | Reads the links on the current page, only when the user chooses “Send all links on the page”. |
| `webRequest` | Reads response headers to list the videos and audio that load in a tab. It does not block or modify requests. |
| `notifications` | Tells the user that a link was sent, or that the app is closed. |
| Acceso a `http://*/*` y `https://*/*` | A download can come from any site. Access is needed to read that site’s cookies, detect media and contact the app at 127.0.0.1. |

Código remoto: no. Todo el código va en el paquete.

## Uso de datos

Marcar:

- Información de autenticación: cookies del sitio que tiene el archivo.
- Historial web: direcciones de las descargas, de su página y de los vídeos y audios, y el título de la página de un vídeo.
- Contenido de sitios web: enlaces de la página cuando el usuario los pide.

Certificar las tres declaraciones: no se venden, no se usan para fines ajenos a la finalidad única y no se usan para evaluar solvencia.

En Mozilla ya van en el manifiesto: `browsingActivity` (direcciones), `websiteActivity` (descargas) y `websiteContent` (cookies y enlaces).

## Notas para quien revisa

> The extension needs the Raudal app (free, open source): https://github.com/redeswcj-ops/raudal/releases/latest
>
> 1. Install Raudal on Windows 10/11 or Linux x86_64 and open it.
> 2. Install the extension. A page opens and asks for consent. Press “Accept and turn on”.
> 3. The Raudal window asks whether to allow the browser’s connection. Press “Allow”.
> 4. Download any file larger than 1 MB. It appears in Raudal instead of the browser’s download list.
>
> Without the app, or before consent, the browser’s downloads are not affected. The source is not minified or bundled: https://github.com/redeswcj-ops/raudal/tree/main/extension

## Después de publicar

1. Poner la dirección de cada ficha en `STORES`, en `public/app.js`, y en `web/public/index.html`.
2. Añadir a la lista de confianza el identificador que asigne cada tienda, si se quiere evitar la pregunta de conexión.
