# Programa hasta la versión definitiva

El objetivo es una versión 1.0 que pueda sustituir a IDM en el uso diario. Las fases se hacen en orden. Cada una termina en una versión publicada, y solo se cierra cuando cumple su condición de salida. El punto de partida está en [ANALISIS-IDM.md](ANALISIS-IDM.md).

| Fase | Versión | Resultado | Estado |
|---|---|---|---|
| 1. Instalable | 0.3 | Instalador para Windows y app de Android | Hecha |
| 2. Seguridad y actualizaciones | 0.4 | Contraseñas cifradas y aviso de versión nueva | Hecha |
| Mando a distancia y Linux | 0.5 | Manejar el ordenador desde el móvil, e instalador para Linux | Hecha |
| 3. Fiabilidad | 0.6 | Ninguna descarga dañada, aunque falle la red o el equipo | Hecha |
| 4. Navegadores | 0.7 | Extensión instalable desde las tiendas | Publicada; faltan las tiendas |
| 5. Vídeo | 0.8 | Elegir calidad y guardar vídeo sin instalar nada aparte | Hecha |
| 6. Móvil y acabado | 0.9 | App y mando pulidos, accesibles y rápidos con listas grandes | Publicada; falta probar en un teléfono real |
| 7. Versión definitiva | 1.0 | Uso diario sin fallos graves | En curso; diseño nuevo en la 0.10 |

## Fase 3. Fiabilidad (0.6)

1. Provocar fallos y corregir lo que aparezca: cortes de red, suspensión del equipo, cierre a mitad de descarga, disco lleno, enlaces caducados y servidores que mienten sobre el tamaño.
2. Hacer que cada error diga qué ha pasado y qué hacer.
3. Añadir un informe de diagnóstico que se pueda copiar, sin contraseñas, cookies ni enlaces completos.
4. Descargar de al menos 10 sitios reales, también archivos grandes, y comprobar el contenido.
5. Comparar la velocidad con IDM en esos sitios, alternando el orden.

**Sale cuando:** ninguna descarga queda dañada en esas pruebas y todos los fallos muestran un mensaje útil.

**Hace falta:** conexión y espacio para archivos grandes, e IDM con licencia o prueba vigente para el punto 5. Sin IDM, la fase se cierra con los otros cuatro.

**Resultado (26 de diciembre de 2026):**

- Puntos 1 a 3: 25 pruebas nuevas en `test/fallos-red.test.js`, `test/fallos-disco.test.js` y `test/informe.test.js`. Las de red y disco se pasaron también contra la 0.5, y la mayoría fallaba. La suspensión se simula con un salto de tiempo.
- Punto 4: 15 sitios, 8,3 GB en total y archivos de hasta 4 GB. Cada descarga se cerró a mitad y se reanudó. Las 15 terminaron con el contenido correcto: 14 contra la suma que publica el sitio y la de GNU, por FTP, contra una copia bajada por HTTPS. Se repite con `npm run test:sitios`.
- Punto 5: sin hacer. IDM se abría en el equipo de pruebas, pero no empezaba las descargas que se le pedían. La medida está preparada en `npm run bench:sitios`.

## Fase 4. Navegadores (0.7)

1. Revisar los permisos de la extensión y dejar solo los necesarios.
2. Preparar las fichas: textos, capturas y política de privacidad en la web.
3. Publicarla en las tiendas de Chrome y Edge, y firmarla en Mozilla para Firefox.
4. Enlazar las tiendas desde la aplicación y la web, y guiar la instalación al abrir Raudal por primera vez.
5. Comprobar la captura en Chrome, Edge, Brave y Firefox.

**Sale cuando:** se instala desde la tienda en Chrome, Edge y Firefox, y captura descargas en los tres.

**Hace falta:** cuentas de desarrollador en las tres tiendas; la de Chrome tiene un pago inicial. Las tiendas revisan cada extensión y su plazo no depende del proyecto, así que conviene abrir las cuentas durante la fase 3.

**Estado (26 de diciembre de 2026):**

- Punto 1: hecho. La extensión pide permiso antes de leer o enviar nada, y solo accede a sitios `http` y `https`. Cada permiso está justificado en `docs/tiendas/FICHA.md`.
- Punto 2: hecho. Textos, capturas y logotipo en `docs/tiendas/`; política de privacidad en `web/public/privacidad.html`, publicada en <https://raudal.wicer.app/privacidad>.
- Punto 3: pendiente de las cuentas de desarrollador.
- Punto 4: la guía del primer uso está hecha. Los enlaces se ponen cuando existan las fichas.
- Punto 5: hecho. Chrome, Edge, Brave y Firefox, comprobados con `npm run test:navegadores`.

## Fase 5. Vídeo (0.8)

1. Obtener ffmpeg desde la propia aplicación, comprobando su suma y respetando su licencia.
2. Añadir DASH, con el vídeo y el audio unidos en un archivo.
3. Elegir calidad, idioma del audio y subtítulos antes de descargar.
4. Pausar y reanudar vídeos sin empezar de cero.

**Sale cuando:** funciona con una lista acordada de sitios sin DRM y en un equipo que no tenga ffmpeg.

**Resultado (26 de diciembre de 2026):** lista acordada. Los 8 vídeos salieron completos y con el sonido en su sitio, y el componente de vídeo se bajó y funcionó en Windows y Linux.

Lista acordada, que `node scripts/videos.js` baja y mide: Apple (HLS en TS y en fMP4 con subtítulos), Mux (HLS), Unified Streaming (HLS y DASH), Akamai (DASH) y Google Shaka (HLS y DASH con varios idiomas).

No entran las emisiones en directo, los vídeos con DRM ni los sitios que solo entregan el vídeo a su propio reproductor.

## Fase 6. Móvil y acabado (0.9)

1. Repasar la app de Android y el mando en teléfonos de varias marcas: ahorro de batería, cambio de wifi a datos y archivos grandes.
2. Revisar la accesibilidad: teclado, lector de pantalla, contraste y tamaño de letra.
3. Medir la memoria y la rapidez con miles de descargas.
4. Cifrar en Linux las contraseñas guardadas con el llavero del sistema.
5. Repasar todos los textos en español e inglés, y escribir una ayuda breve en la web.

**Sale cuando:** no queda ningún fallo grave conocido en Windows, Linux ni Android.

**Hace falta:** al menos un teléfono Android real.

**Resultado (26 de diciembre de 2026):**

- Punto 1, en el emulador con Android 14: al pasar de wifi a datos la descarga sigue en segundos donde estaba y el archivo sale idéntico; una entrada dañada en la lista ya no se lleva las demás; con la letra al doble no se corta nada; y Ajustes explica cómo evitar que el móvil la detenga para ahorrar batería. Falta repetirlo en un teléfono.
- Punto 2: la ventana y el mando se manejan con el teclado sin perder el sitio, cada botón dice a qué archivo afecta y ningún texto baja del contraste 4,5:1, en claro ni en oscuro.
- Punto 3, con 5000 descargas en la lista (`node scripts/muchas.js`):

| | 0.8 | 0.9 |
|---|---|---|
| Abrir la ventana | 3,1 s | 0,8 s |
| Procesador de la ventana, con 4 descargas en curso | 100 % de un núcleo | 4 % |
| Datos del servicio a la ventana | 4309 KB/s | 4 KB/s |
| Memoria de JavaScript de la ventana | 23 MB | 4 MB |
| Pausar todo | no terminaba | 0,05 s |

- Punto 4: con `secret-tool` y un llavero abierto, la clave queda en el llavero. Sin ellos se guarda como antes y Ajustes lo dice.
- Punto 5: textos revisados y ayuda en `/ayuda`.

## Fase 7. Versión definitiva (1.0)

1. No añadir funciones: solo corregir. Única excepción, pedida el 27 de diciembre de 2026: buscar archivos al pegar una página web, capturar los enlaces copiados, los módulos de MediaFire, Google Drive, Dropbox, SharePoint y transfer.it, pasar a JDownloader las páginas donde Raudal no encuentra nada y, en Android, la ficha antes de descargar y recibir las descargas del navegador. El 29 de diciembre de 2026 se añadió otra: descomprimir al terminar. El 30 de diciembre de 2026, dos más: organizar la lista de descargas y guardar las contraseñas de los archivos comprimidos.
2. Usarla a diario durante dos semanas en lugar de IDM: del 27 de diciembre de 2026 al 10 de enero de 2027, con la 0.12.
3. Detección de amenazas de Defender: comprobada con el archivo EICAR y corregida. Kerberos queda sin probar: no hay un dominio disponible.
4. Firma digital del instalador: decidido, la 1.0 sale sin firma por ahora. Windows puede mostrar un aviso al abrirlo.
5. Repetir la comparación con IDM y publicar la 1.0.

**Sale cuando:** pasan dos semanas seguidas sin ningún fallo grave. Si aparece uno, se corrige y la cuenta vuelve a empezar.

### Antes de empezar la cuenta: diseño nuevo (0.10)

- Ventana, extensión, mando, web y app de Android comparten colores, botones, tarjetas e iconos, en claro y en oscuro.
- Contraste mínimo de 4,5 en los textos y sin desbordes con el zoom al 200 %, medido en la ventana, el mando, la extensión y la web.
- Con 5000 descargas, la ventana abre en 1,0 s (0,9 s en la 0.9).
- El mando explica que «Renovar enlace» está en la ventana del PC.

La 0.10 podía dar por limpio un archivo con una amenaza (corregido en la 0.11), así que las dos semanas de uso empiezan cuando la 0.12 esté publicada e instalada.

## Fuera de la 1.0

- Vídeo con DRM: no se hará.
- MMS, un protocolo abandonado.
- Instalador para macOS, app para iPhone y más idiomas: se valorarán después.

# Fases terminadas

## Fase 1. Instalable

- Instalador para Windows de 64 bits, sin permisos de administrador y con Node.js incluido.
- Accesos directos, inicio con Windows opcional y desinstalación desde los Ajustes de Windows.
- Actualizar encima conserva ajustes, lista y descargas a medias.

**Sale cuando:** se instala, se actualiza y se desinstala en un equipo que no tenga Node.js.

## Fase 2. Seguridad y actualizaciones

- Cifrar con la protección de datos de Windows (DPAPI) las contraseñas de sitios y gestores, y convertir las que ya estén guardadas.
- Avisar de una versión nueva e instalarla con un clic, comprobando su suma SHA-256.
- Publicar cada versión en GitHub con su instalador, generado por GitHub y no en un equipo personal. Al subir una etiqueta `vX.Y.Z` se crea un borrador con el instalador y el APK de la versión anterior. Antes de publicarlo hay que cambiar ese APK por el nuevo, que se firma fuera de GitHub.

**Sale cuando:** no queda ninguna contraseña legible en la carpeta de datos y una versión se actualiza a la siguiente por sí sola.

**Decisión tomada:** las versiones se publican en un repositorio público, que la aplicación podrá consultar sin clave.
