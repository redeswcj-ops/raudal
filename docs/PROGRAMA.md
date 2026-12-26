# Programa de mejora por fases

El objetivo es llegar a una versión 1.0 que pueda sustituir a IDM en el uso diario. Cada fase termina en una versión instalable y solo se da por cerrada cuando cumple su condición de salida. El punto de partida está en [ANALISIS-IDM.md](ANALISIS-IDM.md).

| Fase | Versión | Resultado | Estado |
|---|---|---|---|
| 1. Instalable | 0.3 | Un `.exe` que instala, actualiza y desinstala | Hecha |
| Android | 0.3 | App que descarga en el propio teléfono | Hecha |
| 2. Seguridad y actualizaciones | 0.4 | Contraseñas cifradas y aviso de versión nueva | Hecha |
| Mando a distancia y Linux | 0.5 | Manejar el ordenador desde el móvil, e instalador para Linux | Hecha |
| 3. Fiabilidad en Internet | 0.6 | Resultados con sitios reales, no solo simulados | Pendiente |
| 4. Navegadores | 0.7 | Extensión instalable sin modo de desarrollador | Pendiente |
| 5. Vídeo | 0.8 | Más formatos y sin instalar ffmpeg aparte | Pendiente |
| 6. Versión 1.0 | 1.0 | Uso diario sin fallos graves | Pendiente |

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

## Fase 3. Fiabilidad en Internet

- Comparar con IDM en al menos 10 sitios reales y con archivos grandes, alternando el orden y verificando el contenido.
- Probar cortes de red, suspensión del equipo, disco lleno, enlaces caducados y servidores que mienten sobre el tamaño.
- Un informe de diagnóstico que se pueda copiar, sin contraseñas ni cookies.

**Sale cuando:** ninguna descarga queda dañada en esas pruebas y los fallos muestran un mensaje que dice qué hacer.

## Fase 4. Navegadores

- Publicar la extensión en las tiendas de Chrome y Edge, y firmarla en Mozilla para Firefox.
- Probar Firefox real.

**Sale cuando:** se instala desde la tienda en Chrome, Edge y Firefox, y captura descargas en los tres.

**Decisión previa:** hacen falta cuentas de desarrollador a tu nombre. La de Chrome tiene un pago inicial.

## Fase 5. Vídeo

- Añadir DASH, elegir calidad y subtítulos, y resolver ffmpeg desde la propia aplicación.
- El vídeo con DRM queda fuera.

**Sale cuando:** funciona con una lista acordada de sitios sin DRM.

## Fase 6. Versión 1.0

- Dos semanas de uso diario, corrigiendo lo que aparezca.
- Revisar accesibilidad, textos y consumo de memoria con miles de descargas.
- Probar aria2/Motrix reales, un virus de prueba con Defender y, si hay un dominio disponible, Kerberos.
- Valorar la firma digital del instalador: SignPath Foundation es gratis para código abierto, aunque pide cierta reputación; Microsoft y Certum son de pago. Sin ella, Windows muestra un aviso al abrirlo en otros equipos.

**Sale cuando:** pasan dos semanas sin ningún fallo grave.
