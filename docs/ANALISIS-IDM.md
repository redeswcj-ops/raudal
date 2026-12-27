# Análisis de Internet Download Manager

Fecha: 26 de diciembre de 2026. Lo que se atribuye a IDM procede de sus páginas oficiales de [funciones](https://www.internetdownloadmanager.com/features.html) y [programador](https://www.internetdownloadmanager.com/support/idm-scheduler/idm_scheduler.html). «No lo menciona» significa que esas páginas no lo citan, no que IDM no lo tenga.

## Cómo acelera IDM

Divide el archivo en partes mientras descarga. Cuando una conexión queda libre, toma la mitad de la parte pendiente más grande. IDM anuncia velocidades «hasta 8 veces» mayores; es su cifra publicitaria y aquí no se ha comprobado. La comparación directa está en [Medición contra IDM](#medición-contra-idm).

Esta aplicación reparte de otra forma: mide la velocidad de cada conexión y ayuda a la parte que **terminaría la última**, dividiéndola para que ambas conexiones acaben a la vez. Una parte pequeña atendida por una conexión lenta puede retrasar más que una grande en una rápida.

## Comparación

| Función | IDM | Esta aplicación |
|---|---|---|
| Descarga en varias partes con reparto dinámico | Sí | Sí, hasta 32 conexiones |
| Reanudar tras cortes o cierre | Sí | Sí, comprobando que el archivo no cambió |
| Varias colas, horario y apagado al terminar | Sí | Sí |
| Sincronización periódica de archivos | Sí | Sí |
| Cuota de MB por hora | Sí | Sí |
| Límite de velocidad | Sí | Sí, global y por descarga |
| Captura desde el navegador | Sí, incluido Firefox | Chrome, Edge y Brave; en Firefox, extensión de carga temporal |
| Categorías, proxy, descargar todos los enlaces | Sí | Sí |
| Rastrear un sitio por niveles | Sí | Sí, saca los enlaces; no guarda la web para verla sin conexión |
| FTP | Sí | Sí |
| NTLM | Sí | Sí, con usuario guardado o la sesión de Windows |
| Kerberos | Sí | Con la sesión de Windows |
| Antivirus al terminar | Sí | Sí, Microsoft Defender u otro programa |
| Idiomas | Unos 30 | Español e inglés |
| Controlar JDownloader, qBittorrent y aria2 | No lo menciona | Sí |
| Renovar un enlace caducado sin empezar de cero | No lo menciona | Sí, comparando 64 KB |
| Verificar MD5, SHA-1, SHA-256 o SHA-512 | No lo menciona | Sí |
| Vídeo HLS y DASH sin DRM | No lo mencionan esas dos páginas; IDM tiene un reproductor web aparte | Sí, con calidad, idioma y subtítulos a elegir |
| Precio | De pago, 30 días de prueba | Código propio |

### Donde IDM sigue por delante

- Firefox: la extensión está preparada, pero Firefox normal solo instala de forma permanente extensiones firmadas por Mozilla, y aún no lo está.
- MMS, un protocolo ya abandonado que no se ha añadido.
- Unos 30 idiomas frente a 2.
- Madurez: lleva muchos años en uso. Lo que queda hasta la 1.0 está en [PROGRAMA.md](PROGRAMA.md).

## Probado con programas reales

- **qBittorrent 5.3.1 y JDownloader 2**, en perfiles aparte: añadir, listar, pausar, reanudar y quitar. La prueba con JDownloader descubrió que una descarga en pausa se mostraba «en cola»; está corregido.
- **aria2 1.37.0 y Motrix 2.7.2**: lo mismo, más un torrent desde su magnet. La prueba descubrió que Motrix borra de su motor cada descarga en cuanto termina o falla y desaparecía de la lista; ahora se escuchan sus avisos y se queda con su resultado.
- **Microsoft Defender**: un archivo limpio, uno que no puede analizar y el archivo de prueba EICAR, suelto y dentro de un ZIP. La prueba descubrió que Defender limpiaba la amenaza por su cuenta y respondía como si no hubiera nada; ahora solo avisa, y Raudal no entrega el archivo.
- **Chrome, Edge y Brave**: la extensión captura la descarga y la pasa a la aplicación.

## Medición

`npm run bench` descarga 24 MB de un servidor local que limita cada conexión, y verifica el contenido. **No compara con IDM**: compara estrategias dentro de este mismo motor. Es una sola ejecución en un equipo.

| Escenario | 1 conexión | 16, reparto fijo | 16, reparto dinámico |
|---|---:|---:|---:|
| Conexiones parejas | 38,3 s | 2,5 s | 2,7 s |
| Una de cada cuatro muy lenta | 38,7 s | 16,2 s | **4,4 s** |
| Sin límite por conexión | 0,3 s | 0,4 s | 0,4 s |

- Con conexiones desiguales, el reparto dinámico tardó 3,7 veces menos que el fijo.
- Con conexiones parejas no aporta nada frente al fijo.
- Si el servidor no limita cada conexión, dividir el archivo no acelera. Lo mismo ocurre cuando el tope es tu propia línea.

## Medición contra IDM

IDM 6.43 (compilación 21, versión de prueba, ajustes de fábrica) contra esta aplicación, el 26 de diciembre de 2026. Archivo de 16 MB en un servidor local, 8 conexiones para ambos (las que abre IDM), orden alterno, cinco repeticiones y contenido verificado. Se cuenta desde la primera petición hasta que el archivo está completo. Medianas, y entre paréntesis el mínimo y el máximo:

| Escenario | IDM | Esta aplicación | Diferencia |
|---|---:|---:|---:|
| Conexiones parejas, 1 MB/s cada una | 4,18 s (3,89 a 4,21) | **3,20 s** (3,19 a 3,28) | 23 % menos |
| Una de cada cuatro a 0,15 MB/s | 6,63 s (6,34 a 6,89) | **4,60 s** (4,41 a 5,37) | 31 % menos |
| Sin límite por conexión | 0,19 s (0,17 a 0,20) | 0,14 s (0,10 a 0,17) | 0,05 s, inapreciable |

Límites de esta medición:

- Es un servidor local simulado en un solo equipo, sin la latencia ni la pérdida de Internet. No demuestra que la aplicación sea más rápida con cualquier sitio.
- El archivo es pequeño: el tiempo fijo de abrir conexiones y completar el archivo pesaría menos en uno grande.
- Solo se ha medido la velocidad con HTTP, no la captura desde el navegador ni la compatibilidad con sitios.
- La aplicación llega a mostrar 11 conexiones al relevar unas por otras. En una descarga aparte, ese exceso sobre 8 duró 34 ms en total.
- Se cierran las ventanas de «Descarga completada» de IDM tras cada medida. Una tanda anterior sin hacerlo se descartó porque IDM se quedó parado con su aviso de registro.

Para repetirla, con IDM instalado: `npm run bench:idm`.

## Otras fuentes

- [API web de qBittorrent 5](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0))
- [API de JDownloader](https://my.jdownloader.org/developers/)
- [API de descargas de Chrome](https://developer.chrome.com/docs/extensions/reference/api/downloads)
