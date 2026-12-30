// El español es el idioma base y su texto es la clave. Para añadir un idioma basta otro diccionario.
const EN = {
  'Mostrar más': 'Show more', 'General': 'General', 'Descargas': 'Downloads', '{0} descargas completadas': '{0} downloads completed', '{0} descargas con error': '{0} downloads failed', 'Completada: {0}': 'Completed: {0}', 'Error en {0}: {1}': 'Error in {0}: {1}', 'Cola': 'Queue', 'Días': 'Days', 'Sitio con contraseña': 'Site with password', 'Las contraseñas se guardan cifradas con el llavero de tu sesión y solo se envían al servidor indicado.': 'Passwords are stored encrypted with your session keyring and are only sent to the given server.',
  // Ventana
  'Raudal': 'Raudal', 'Filtros': 'Filters', 'Gestores': 'Managers', 'Ajustes': 'Settings', 'Añadir enlaces': 'Add links',
  'Extraer de una página': 'Grab from a page', 'Pausar todo': 'Pause all', 'Reanudar todo': 'Resume all', 'Quitar completadas': 'Clear completed', 'Buscar': 'Search', 'Buscar descargas': 'Search downloads',
  'Se perdió la conexión con el servicio. Vuelve a abrir la aplicación.': 'Lost connection to the service. Open the app again.', 'Límite global (KB/s)': 'Global limit (KB/s)', '0 = sin límite': '0 = no limit',
  'Todas': 'All', 'En curso': 'In progress', 'En cola': 'Queued', 'Pausadas': 'Paused', 'Con error': 'Failed', 'Completadas': 'Completed',
  'Agrupar por': 'Group by', 'Ordenar por': 'Sort by', 'Estado': 'Status', 'Tipo de archivo': 'File type', 'Fecha': 'Date', 'Sitio web': 'Website', 'Sin grupos': 'No groups', 'Más recientes': 'Newest', 'Más antiguas': 'Oldest', 'Tamaño': 'Size',
  'Hoy': 'Today', 'Ayer': 'Yesterday', 'Últimos 7 días': 'Last 7 days', 'Últimos 30 días': 'Last 30 days', 'Antes': 'Earlier', 'Sin fecha': 'No date', 'Sin sitio': 'No website',
  'Video': 'Video', 'Música': 'Music', 'Imágenes': 'Images', 'Documentos': 'Documents', 'Comprimidos': 'Archives', 'Programas': 'Programs', 'Otros': 'Other',
  'conectar': 'connect', 'sin conexión': 'offline', 'Nada que mostrar aquí.': 'Nothing to show here.', 'Velocidad total: {0}': 'Total speed: {0}',
  'Pega un enlace con «Añadir enlaces» o instala la extensión para capturar las descargas del navegador.': 'Paste a link with “Add links”, or install the extension to capture browser downloads.',
  'Elegir cuáles bajar': 'Choose which to download',
  'Una extensión del navegador quiere enviar descargas a esta aplicación. Permítelo solo si acabas de instalarla.': 'A browser extension wants to send downloads to this app. Allow it only if you have just installed it.',
  'Permitir': 'Allow', 'Rechazar': 'Reject', 'Cuota de {0} agotada. Las descargas siguen el {1}.': '{0} quota used up. Downloads continue on {1}.',
  // Extensión
  'Extensión del navegador': 'Browser extension', 'Con la extensión, lo que descargas en el navegador pasa a Raudal. Si Raudal está cerrado, descarga el navegador.': 'With the extension, what you download in the browser goes to Raudal. If Raudal is closed, the browser downloads it.',
  'Instalar en {0}': 'Install in {0}', 'En Chrome, Edge o Brave, escribe chrome://extensions en la barra de direcciones.': 'In Chrome, Edge or Brave, type chrome://extensions in the address bar.', 'Activa el modo de desarrollador.': 'Turn on developer mode.',
  'Pulsa «Cargar descomprimida» y elige esta carpeta:': 'Press “Load unpacked” and choose this folder:', 'Abrir la carpeta': 'Open the folder', 'Después, acepta en la página que abre la extensión.': 'Then accept on the page the extension opens.', 'Listo': 'Done',
  'Extensión conectada.': 'Extension connected.', 'Esperando a que se conecte la extensión.': 'Waiting for the extension to connect.', 'Un navegador pide permiso: cierra este cuadro y pulsa «Permitir».': 'A browser is asking for permission: close this box and press “Allow”.',
  // Estados
  '{0} de {1} ({2} %)': '{0} of {1} ({2}%)', 'Esperando el enlace nuevo: vuelve a pulsar la descarga en tu navegador': 'Waiting for the new link: click the download again in your browser',
  'faltan {0}': '{0} left', '{0} conexión': '{0} connection', '{0} conexiones': '{0} connections', 'Comprobando la suma de verificación': 'Checking the checksum', 'Analizando con el antivirus': 'Scanning with the antivirus',
  'suma verificada': 'checksum verified', 'sin virus': 'no viruses found', 'el antivirus no pudo analizarlo': 'the antivirus could not scan it', 'Error': 'Error', 'En pausa': 'Paused',
  'El servidor no permite reanudar: empezará de nuevo': 'The server cannot resume: it will start over', 'En espera por la cuota de descarga': 'Waiting for the download quota',
  'Cola «{0}», de {1} a {2}': 'Queue “{0}”, {1} to {2}', 'Cola «{0}», con el horario desactivado': 'Queue “{0}”, schedule turned off', 'Cola «{0}»': 'Queue “{0}”', 'Programada': 'Scheduled',
  // Acciones
  'En espera para descomprimir': 'Waiting to extract', 'Descomprimiendo': 'Extracting', 'No se pudo descomprimir: {0}': 'Could not extract: {0}', 'descomprimido en «{0}»': 'extracted to “{0}”', 'Descomprimido: {0}': 'Extracted: {0}',
  'Ver archivos': 'Show files', 'Descomprimir': 'Extract', 'Descomprimir todos': 'Extract all', 'Ahora no': 'Not now',
  '{0} archivos comprimidos ya están descargados. ¿Descomprimirlos?': '{0} archives have finished downloading. Extract them?', '«{0}» ya está descargado. ¿Descomprimirlo?': '“{0}” has finished downloading. Extract it?',
  'Al terminar de bajar un archivo comprimido': 'When an archive finishes downloading', 'Preguntar si se descomprime': 'Ask whether to extract it', 'Descomprimirlo solo': 'Extract it automatically', 'No hacer nada': 'Do nothing',
  'ZIP, TAR y GZ se abren sin instalar nada. Para RAR y 7z se usa WinRAR, 7-Zip o el propio sistema.': 'ZIP, TAR and GZ open without installing anything. RAR and 7z use WinRAR, 7-Zip or the system itself.',
  'Borrar el archivo comprimido después de descomprimirlo': 'Delete the archive after extracting it',
  'El archivo comprimido está dañado o incompleto': 'The archive is damaged or incomplete', 'El archivo pide una contraseña': 'The archive needs a password', 'La contraseña no es correcta': 'The password is wrong',
  'Este archivo tiene contraseña: para abrirlo hace falta WinRAR o 7-Zip 25.01 o posterior': 'This archive has a password: opening it needs WinRAR or 7-Zip 25.01 or later',
  'Escribir contraseña': 'Enter password', 'Contraseña del archivo': 'Archive password', 'Escribe la contraseña de «{0}». Suele estar en la página de donde lo bajaste.': 'Enter the password for “{0}”. It is usually on the page you downloaded it from.',
  'Guardarla y probarla con otros archivos': 'Save it and try it on other archives', 'Se guardan cifradas en este equipo y no salen de él.': 'They are stored encrypted on this computer and never leave it.',
  'Se guardan sin cifrar en este equipo y no salen de él.': 'They are stored unencrypted on this computer and never leave it.', 'Contraseñas de archivos comprimidos': 'Archive passwords',
  'Contraseñas guardadas: {0}.': 'Saved passwords: {0}.', 'Se prueban solas cuando un archivo pide contraseña.': 'They are tried automatically when an archive needs a password.',
  'Añadir contraseñas, una por línea': 'Add passwords, one per line', 'Olvidar las guardadas': 'Forget the saved ones',
  'El archivo ya no está en su carpeta': 'The file is no longer in its folder', 'El archivo comprimido contiene rutas peligrosas y no se ha abierto': 'The archive contains unsafe paths and was not opened',
  'Para abrir este formato hace falta 7-Zip 25.01 o posterior: instálalo y vuelve a intentarlo': 'This format needs 7-Zip 25.01 or later: install it and try again', 'El archivo está dañado o hace falta 7-Zip 25.01 o posterior para abrirlo': 'The file is damaged, or 7-Zip 25.01 or later is needed to open it',
  'No hay espacio suficiente en el disco para descomprimirlo': 'There is not enough disk space to extract it',
  'Falta alguna parte de este archivo comprimido': 'A part of this archive is missing', 'Ese archivo no se puede descomprimir': 'That file cannot be extracted', 'Los archivos ya no están ahí. Puedes descomprimirlo otra vez.': 'The files are no longer there. You can extract the archive again.',
  'Reanudar': 'Resume', 'Pausar': 'Pause', 'Quitar': 'Remove', 'Abrir': 'Open', 'Carpeta': 'Folder', 'Reiniciar': 'Restart', 'Reintentar': 'Retry', 'Renovar enlace': 'Renew link', 'Cancelar': 'Cancel', 'Descargar': 'Download',
  '¿Quitar «{0}» de la lista? El archivo no se borra.': 'Remove “{0}” from the list? The file is not deleted.',
  // Añadir
  'Enlaces': 'Links', 'Uno por línea. Para series usa rangos: foto[01-20].jpg': 'One per line. For series use ranges: photo[01-20].jpg', 'O carga una lista (.txt o exportación .ef2 de IDM)': 'Or load a list (.txt or an IDM .ef2 export)',
  'Descargar con': 'Download with', 'Esta aplicación': 'This app', 'Cuándo': 'When', 'Ahora': 'Now', 'Nombre (opcional)': 'Name (optional)', 'Carpeta (opcional)': 'Folder (optional)', 'Conexiones': 'Connections',
  'Límite (KB/s)': 'Limit (KB/s)', 'Suma de verificación (opcional)': 'Checksum (optional)', 'MD5, SHA-1, SHA-256 o SHA-512': 'MD5, SHA-1, SHA-256 or SHA-512',
  'Consultando el archivo': 'Checking the file', 'tamaño desconocido': 'unknown size', 'se puede reanudar': 'can be resumed', 'el servidor no permite reanudar': 'the server cannot resume',
  'No se encontraron enlaces': 'No links found', '{0} enlaces encontrados': '{0} links found', 'Descargar elegidos': 'Download selected', 'Marca al menos un enlace': 'Select at least one link',
  'Conserva lo ya descargado. Antes de continuar se comprueba que el enlace nuevo sea del mismo archivo.': 'Keeps what is already downloaded. Before continuing, the new link is checked to be the same file.',
  'Enlace nuevo': 'New link', 'Déjalo vacío para capturarlo con la extensión: vuelve a pulsar la descarga en tu navegador.': 'Leave it empty to capture it with the extension: click the download again in your browser.',
  'Abrir la página de origen': 'Open the source page', 'Renovar': 'Renew', 'Quitar descarga': 'Remove download', '«{0}» saldrá de la lista.': '“{0}” will leave the list.',
  'Se cancelará «{0}» y se borrará lo descargado hasta ahora.': '“{0}” will be cancelled and what was downloaded so far will be deleted.', 'Borrar también el archivo del disco (no se puede deshacer)': 'Also delete the file from disk (cannot be undone)',
  // Rastreo
  'Dirección de la página': 'Page address', 'Alcance': 'Scope', 'Solo esta página': 'This page only', 'Un nivel de enlaces': 'One level of links', 'Dos niveles': 'Two levels', 'Tres niveles': 'Three levels', 'Cinco niveles': 'Five levels',
  'Máximo de páginas': 'Maximum pages', 'Sin salir de la carpeta de esa página': 'Stay inside that page’s folder', 'No sale del sitio, respeta su robots.txt y espera entre páginas.': 'Stays on the site, follows its robots.txt and pauses between pages.',
  'Buscar enlaces': 'Find links', '{0} páginas revisadas, {1} enlaces': '{0} pages checked, {1} links',
  // Ajustes
  'Dirección': 'Address', 'Conectar': 'Connect', 'Contraseña o clave': 'Password or key', 'Contraseña': 'Password', 'Guardada; escribe para cambiarla': 'Saved; type to change it', 'Carpeta de descargas': 'Download folder',
  'Ordenar en subcarpetas por tipo de archivo': 'Sort into subfolders by file type', 'Conexiones por archivo': 'Connections per file', 'Descargas simultáneas': 'Simultaneous downloads', 'Reintentos': 'Retries', 'Proxy': 'Proxy',
  'Idioma': 'Language', 'El del sistema': 'System language', 'Español': 'Español', 'English': 'English', 'Analizar cada archivo con Microsoft Defender al terminar': 'Scan every finished file with Microsoft Defender',
  'Las contraseñas se guardan cifradas con tu cuenta de Windows y solo se envían al servidor indicado.': 'Passwords are stored encrypted with your Windows account and sent only to the server shown.',
  'No se pudieron leer las contraseñas guardadas. Vuelve a escribirlas en Ajustes.': 'The saved passwords could not be read. Enter them again in Settings.',
  'Avisar cuando haya una versión nueva': 'Tell me when there is a new version', 'Buscar ahora': 'Check now', 'Ya tienes la última versión.': 'You already have the latest version.',
  'Hay una versión nueva: Raudal {0}.': 'New version available: Raudal {0}.', 'Ver los cambios': 'See what changed', 'Actualizar': 'Update', 'Bajando Raudal {0}: {1} %': 'Downloading Raudal {0}: {1}%',
  'Instalando Raudal {0}. La ventana se recarga al terminar y las descargas siguen donde estaban.': 'Installing Raudal {0}. The window reloads when it finishes and downloads pick up where they were.',
  'No se pudo actualizar: {0}': 'Could not update: {0}', 'No hay ninguna versión nueva que instalar': 'There is no new version to install',
  'La versión nueva no trae una suma de verificación válida': 'The new version does not include a valid checksum', 'El instalador es demasiado grande': 'The installer is too large',
  'El instalador descargado no coincide con su suma de verificación': 'The downloaded installer does not match its checksum', 'El instalador no pudo terminar': 'The installer could not finish',
  'Cuota de descarga': 'Download quota', 'Máximo (MB)': 'Maximum (MB)', 'Cada (horas)': 'Every (hours)', 'Colas con horario': 'Scheduled queues', 'Añadir cola': 'Add queue', 'Sitios con contraseña': 'Sites with a password',
  'Las contraseñas se guardan sin cifrar en este equipo y solo se envían al servidor indicado.': 'Passwords are stored unencrypted on this computer and sent only to the server shown.', 'Añadir sitio': 'Add site',
  'Nombre': 'Name', 'Usar este horario': 'Use this schedule', 'Empieza': 'Starts', 'Termina': 'Ends', 'Descargas simultáneas en esta cola': 'Simultaneous downloads in this queue', '0 = las generales': '0 = the general setting',
  'Buscar versiones nuevas cada (horas)': 'Check for new versions every (hours)', '0 = nunca. Vuelve a bajar los archivos que cambien.': '0 = never. Files that change are downloaded again.',
  'Usuario': 'User', 'Servidor': 'Server', 'Tipo': 'Type', 'Usuario y contraseña (web o FTP)': 'User and password (web or FTP)', 'NTLM (DOMINIO\\usuario)': 'NTLM (DOMAIN\\user)', 'Mi sesión de Windows': 'My Windows session',
  'Apagar el equipo al terminar todas las descargas (solo la próxima vez)': 'Shut down the computer when all downloads finish (next time only)', 'Guardar': 'Save', 'Cerrar la aplicación y detener las descargas': 'Close the app and stop downloads',
  'En JDownloader: Ajustes, Ajustes avanzados, busca «RemoteAPI» y activa «Deprecated Api». Reinicia JDownloader.': 'In JDownloader: Settings, Advanced Settings, search for “RemoteAPI” and enable “Deprecated Api”. Restart JDownloader.',
  'En qBittorrent: Opciones, Interfaz web, activa el control remoto y define usuario y contraseña.': 'In qBittorrent: Options, Web UI, enable remote control and set a user and password.',
  'Motrix usa http://127.0.0.1:16800/jsonrpc. La clave está en sus ajustes avanzados.': 'Motrix uses http://127.0.0.1:16800/jsonrpc. The key is in its advanced settings.',
  // Mando a distancia
  'Mando a distancia': 'Remote control', 'Activar': 'Turn on', 'Desactivar': 'Turn off', 'Cerrar': 'Close', 'Cambiar el código': 'Change the code', 'Copiar el enlace': 'Copy the link', 'Enlace copiado': 'Link copied', 'Código QR del mando': 'Remote control QR code',
  'Mira, pausa y añade desde el móvil las descargas de este PC, estés donde estés. El PC tiene que estar encendido.': 'See, pause and add this PC’s downloads from your phone, wherever you are. The PC has to be on.',
  'El móvil y el PC se comunican a través de un servidor de Raudal, que solo ve datos cifrados. El móvil no puede abrir archivos ni cambiar los ajustes.': 'The phone and the PC communicate through a Raudal server that only sees encrypted data. The phone cannot open files or change settings.',
  'Escanea el código con la cámara del móvil y abre el enlace. Queda vinculado para las próximas veces.': 'Scan the code with your phone’s camera and open the link. It stays linked for next time.',
  'No compartas este código: quien lo tenga puede manejar tus descargas. Si lo cambias, tendrás que vincular otra vez tus móviles.': 'Do not share this code: anyone who has it can control your downloads. If you change it, you will have to link your phones again.',
  'Conectando con el servicio del mando': 'Connecting to the remote control service', 'Listo. No hay ningún móvil conectado ahora.': 'Ready. No phone is connected right now.', '{0} móvil conectado': '{0} phone connected', '{0} móviles conectados': '{0} phones connected',
  'Mando de Raudal': 'Raudal remote', 'Vincula este móvil con tu PC': 'Link this phone to your PC', 'Abre Raudal en el PC y entra en «Mando a distancia».': 'Open Raudal on the PC and go to “Remote control”.', 'Pulsa «Activar» y escanea el código con la cámara del móvil.': 'Click “Turn on” and scan the code with your phone’s camera.',
  'O pega aquí el enlace que muestra el PC': 'Or paste here the link shown on the PC', 'Vincular': 'Link', 'Ese enlace no es del mando. Copia el que muestra Raudal en el PC.': 'That is not a remote control link. Copy the one Raudal shows on the PC.',
  'Desvincular este móvil': 'Unlink this phone', '¿Desvincular este móvil? Para volver a usarlo tendrás que escanear el código otra vez.': 'Unlink this phone? To use it again you will have to scan the code again.',
  'Uno por línea. Los descarga tu PC.': 'One per line. Your PC downloads them.', 'Tu PC ya lo está descargando.': 'Your PC has added it.', 'Conectando': 'Connecting', 'Conectado': 'Connected', 'Sin conexión': 'Offline', 'PC desconectado': 'PC offline', 'Completada': 'Completed',
  'Hay demasiados móviles conectados': 'Too many phones connected', 'Hay demasiados móviles conectados a la vez. Cierra el mando en alguno.': 'Too many phones are connected at once. Close the remote on one of them.', 'No hay conexión. Se vuelve a intentar sola.': 'No connection. Retrying automatically.',
  'Tu PC no está conectado. Comprueba que está encendido y con Raudal abierto. Si cambiaste el código, escanéalo otra vez.': 'Your PC is not connected. Check that it is on and Raudal is open. If you changed the code, scan it again.',
  'Se cortó la conexión con el PC': 'The connection to the PC was lost', 'El PC no respondió': 'The PC did not respond', 'No hay descargas. Pulsa «Añadir enlaces» para empezar una.': 'No downloads. Tap “Add links” to start one.', 'Se muestran {0} de {1}.': 'Showing {0} of {1}.',
  // Mensajes del servicio
  'No hay espacio suficiente en el disco': 'Not enough disk space', 'El enlace nuevo no permite reanudar': 'The new link cannot resume', 'El enlace nuevo corresponde a otro archivo (tamaño distinto)': 'The new link is a different file (size differs)',
  'El enlace nuevo corresponde a otro archivo (contenido distinto)': 'The new link is a different file (content differs)', 'Conexión detenida': 'Connection stalled', 'La descarga quedó incompleta': 'The download is incomplete',
  'El servidor devolvió un rango que no corresponde al archivo': 'The server returned a range that does not match the file', 'La conexión se cortó': 'The connection dropped', 'El archivo no coincide con la suma {0} indicada': 'The file does not match the given {0} checksum',
  'El antivirus detectó una amenaza. El archivo no se ha guardado; quítalo de la lista para borrarlo.': 'The antivirus found a threat. The file was not saved; remove it from the list to delete it.',
  'Ese botón está en la ventana del PC.': 'That button is in the window on the PC.',
  '{0}: el enlace caducó o exige iniciar sesión. Usa «Renovar enlace».': '{0}: the link expired or requires signing in. Use “Renew link”.', 'El archivo ya no existe en el servidor (HTTP 404)': 'The file no longer exists on the server (HTTP 404)',
  'El servidor exige usuario y contraseña. Añádelos en «Sitios con contraseña».': 'The server requires a user and password. Add them under “Sites with a password”.', 'No se encontró el servidor; revisa la dirección o la conexión': 'Server not found; check the address or your connection',
  'El servidor rechazó la conexión': 'The server refused the connection', 'El disco está lleno': 'The disk is full', 'El archivo supera el tamaño máximo de esta unidad (4 GB en FAT32)': 'The file exceeds this drive’s maximum size (4 GB on FAT32)',
  'Sin permiso para escribir en la carpeta de destino': 'No permission to write to the destination folder', 'Gestor no conectado': 'Manager not connected', 'qBittorrent pide usuario y contraseña': 'qBittorrent asks for a user and password',
  'La clave RPC de aria2 no es correcta': 'The aria2 RPC key is wrong', 'qBittorrent bloqueó el acceso por intentos fallidos': 'qBittorrent blocked access after failed attempts', 'Usuario o contraseña de qBittorrent incorrectos': 'Wrong qBittorrent user or password',
  'qBittorrent rechazó la orden': 'qBittorrent rejected the command', 'qBittorrent no aceptó el enlace': 'qBittorrent did not accept the link', 'JDownloader rechazó la orden (HTTP {0})': 'JDownloader rejected the command (HTTP {0})', 'Identificador no válido': 'Invalid identifier',
  'Suma de verificación no válida: usa MD5, SHA-1, SHA-256 o SHA-512': 'Invalid checksum: use MD5, SHA-1, SHA-256 or SHA-512', 'Solo se admiten enlaces HTTP, HTTPS y FTP': 'Only HTTP, HTTPS and FTP links are supported', 'Demasiadas redirecciones': 'Too many redirects',
  'El servidor no responde': 'The server is not responding', 'ffmpeg no pudo guardar el vídeo: {0}': 'ffmpeg could not save the video: {0}',
  'La carpeta debe ser una ruta completa': 'The folder must be a full path', 'Esa descarga ya no está en la lista': 'That download is no longer in the list', 'El proxy debe tener la forma http://servidor:puerto': 'The proxy must look like http://server:port', 'Hora no válida': 'Invalid time',
  'Cada cola necesita un nombre': 'Every queue needs a name', 'Cada acceso necesita un servidor': 'Every login needs a server', 'Dirección no válida para {0}': 'Invalid address for {0}', 'Los enlaces magnet necesitan qBittorrent, aria2 o Motrix: conecta uno en Ajustes': 'Magnet links need qBittorrent, aria2 or Motrix: connect one in Settings', 'No hay ningún enlace válido': 'There is no valid link',
  'La suma de verificación solo vale para un enlace': 'A checksum only works with a single link', 'El archivo todavía no está listo': 'The file is not ready yet', 'Operación desconocida': 'Unknown operation', 'Ya hay una búsqueda de enlaces en marcha': 'A link search is already running',
  'Se esperaba JSON': 'JSON expected', 'Petición demasiado grande': 'Request too large', 'Petición no válida': 'Invalid request', 'El archivo ya no está en esa carpeta': 'The file is no longer in that folder', 'No se encontró curl, necesario para este enlace': 'curl, needed for this link, was not found',
  'El servidor no respondió': 'The server did not respond', 'La página respondió HTTP {0}': 'The page answered HTTP {0}', 'Escribe una dirección web completa': 'Enter a full web address', 'La sesión de Windows solo está disponible en Windows': 'The Windows session is only available on Windows',
  'La conexión falló: {0}': 'The connection failed: {0}', 'El servidor FTP no da acceso a esa carpeta': 'The FTP server denies access to that folder', 'El certificado del servidor no es de confianza': 'The server certificate is not trusted',
  'El servidor FTP rechazó el usuario o la contraseña': 'The FTP server rejected the user or password', 'El archivo ya no existe en el servidor': 'The file no longer exists on the server',
  'El archivo cambió en el servidor; hay que reiniciar la descarga': 'The file changed on the server; the download must be restarted',
  // Fallos de las descargas y qué hacer
  'No se encontró el servidor. Revisa la dirección y la conexión a Internet.': 'The server was not found. Check the address and your Internet connection.',
  'El servidor rechazó la conexión. Puede estar parado: inténtalo más tarde.': 'The server refused the connection. It may be down: try again later.',
  'No hay espacio suficiente en el disco. Libera espacio y reanuda la descarga: seguirá donde estaba.': 'Not enough disk space. Free some space and resume the download: it will continue where it stopped.',
  'El archivo supera el tamaño máximo de esta unidad (4 GB en FAT32). Elige una carpeta de otra unidad.': 'The file exceeds this drive’s maximum size (4 GB on FAT32). Choose a folder on another drive.',
  'El archivo ya no existe en el servidor (HTTP 404). Busca un enlace nuevo en la página de origen.': 'The file no longer exists on the server (HTTP 404). Look for a new link on the original page.',
  'El certificado del servidor no es válido, así que no se descarga por seguridad. Comprueba la fecha y la hora del equipo; si están bien, el problema es del sitio.': 'The server certificate is not valid, so the download was stopped for safety. Check this computer’s date and time; if they are right, the problem is on the site.',
  'El disco dio un error al leer o escribir. Comprueba el disco o elige otra carpeta.': 'The disk reported a read or write error. Check the disk or choose another folder.',
  'El enlace lleva a una página web, no a un archivo. Pulsa «Buscar archivos» en Raudal o ábrela en el navegador y descarga el archivo desde allí.': 'The link leads to a web page, not a file. Press “Find files” in Raudal, or open it in your browser and download the file from there.',
  'Enlaces capturados: {0}': 'Links captured: {0}',
  'Ver el enlace': 'See the link',
  'Descartar': 'Dismiss',
  'Buscar archivos': 'Find files', 'Abrir en el navegador': 'Open in the browser',
  'El sitio quiere comprobar que no eres un robot, y eso solo puedes hacerlo tú. Abre el enlace en el navegador y baja el archivo desde allí, o copia la dirección de la descarga y añádela a Raudal.': 'The site wants to check that you are not a robot, and only you can do that. Open the link in the browser and download the file from there, or copy the download address and add it to Raudal.',
  'Buscando archivos en la página': 'Looking for files on the page',
  'Es una página web. Raudal buscará los archivos que contiene para que elijas cuáles bajar.': 'This is a web page. Raudal will look for the files it contains so you can choose which to download.',
  'Guardar solo la página web': 'Save just the web page',
  'No hay ningún archivo a la vista en esta página. Quizá pida iniciar sesión o cree los enlaces con JavaScript: ábrela en el navegador, donde la extensión puede capturar la descarga.': 'There are no visible files on this page. It may require signing in or build its links with JavaScript: open it in the browser, where the extension can capture the download.',
  'Buscando con JDownloader. Puede tardar un minuto.': 'Searching with JDownloader. It can take a minute.', 'Si conectas JDownloader en Ajustes, Raudal también buscará con él.': 'If you connect JDownloader in Settings, Raudal will search with it too.',
  'No hay ningún archivo a la vista en esta página.': 'There is no file in sight on this page.',
  'Los ha encontrado JDownloader y los bajará él, en su propia carpeta. Verás el progreso aquí.': 'JDownloader found these and will download them itself, into its own folder. You will see the progress here.',
  '{0} no ha entregado el archivo: puede haber caducado, ser privado, pedir una contraseña o una comprobación, o haber superado su límite de descargas. Ábrelo en el navegador.': '{0} did not hand over the file: it may have expired, be private, ask for a password or a check, or have exceeded its download limit. Open it in the browser.',
  'Este archivo ha superado el límite de descargas de {0} para quien entra sin cuenta. Prueba dentro de 24 horas.': 'This file has exceeded {0}’s download limit for people who are not signed in. Try again in 24 hours.',
  'El enlace es una carpeta de {0}. Pulsa «Buscar archivos» para elegir qué bajar.': 'The link is a {0} folder. Press “Find files” to choose what to download.',
  'La respuesta del sitio es demasiado grande': 'The site’s response is too large',
  'Formato de módulos no admitido': 'Unsupported module format', 'Regla de módulo no válida': 'Invalid module rule', 'La firma de los módulos no es válida': 'The signature of the modules is not valid', 'Módulos demasiado grandes': 'Modules too large', 'JDownloader rechazó la orden': 'JDownloader rejected the command',
  'Ninguno parece un archivo. Si esperabas uno, abre la página en el navegador, donde la extensión puede capturar la descarga.': 'None of them looks like a file. If you expected one, open the page in the browser, where the extension can capture the download.',
  'Capturar los enlaces que copies en cualquier programa': 'Capture links you copy in any program',
  'Los ofrece en esta ventana para que elijas cuáles bajar. Lo demás que copies se ignora, y nada sale de tu equipo.': 'They are offered in this window so you can choose which to download. Anything else you copy is ignored, and nothing leaves your computer.',
  'Para capturar lo que copias instala xclip o xsel': 'To capture what you copy, install xclip or xsel',
  'El servidor envió una respuesta que Raudal no puede leer. Abre el enlace en el navegador.': 'The server sent a reply that Raudal cannot read. Open the link in the browser.',
  'El servidor envió una página web en lugar del archivo: el enlace caducó, pide iniciar sesión o la red exige identificarse. Ábrelo en el navegador y usa «Renovar enlace».': 'The server sent a web page instead of the file: the link expired, needs signing in, or the network requires a login. Open it in the browser and use “Renew link”.',
  'El servidor no reconoce la parte pedida (HTTP 416): el archivo cambió. Reinicia la descarga.': 'The server does not recognise the requested part (HTTP 416): the file changed. Restart the download.',
  'El servidor pide ir más despacio (HTTP 429). Espera unos minutos o usa menos conexiones.': 'The server asks to slow down (HTTP 429). Wait a few minutes or use fewer connections.',
  'El servidor respondió HTTP {0}: el enlace caducó o exige iniciar sesión. Usa «Renovar enlace».': 'The server answered HTTP {0}: the link expired or requires signing in. Use “Renew link”.',
  'El servidor tiene un problema (HTTP {0}). No depende de ti: inténtalo más tarde.': 'The server has a problem (HTTP {0}). It is not on your side: try again later.',
  'La carpeta de destino no está disponible. Si está en un disco externo o de red, conéctalo y reanuda la descarga.': 'The destination folder is not available. If it is on an external or network drive, connect it and resume the download.',
  'No se puede escribir en la carpeta de destino. Comprueba tus permisos y que el antivirus no la proteja, o elige otra carpeta.': 'Cannot write to the destination folder. Check your permissions and that the antivirus is not protecting it, or choose another folder.',
  'Se perdió la conexión con el servidor. Comprueba tu conexión a Internet.': 'The connection to the server was lost. Check your Internet connection.',
  'El servidor no responde. Comprueba tu conexión a Internet o inténtalo más tarde.': 'The server does not respond. Check your Internet connection or try again later.',
  'La conexión se cortó. Comprueba tu conexión a Internet.': 'The connection dropped. Check your Internet connection.',
  'La conexión se quedó sin datos. Comprueba tu conexión a Internet.': 'The connection stopped sending data. Check your Internet connection.',
  'El servidor ha dejado de permitir la descarga por partes. Inténtalo más tarde o con menos conexiones.': 'The server stopped allowing downloads in parts. Try again later or with fewer connections.',
  'La descarga quedó incompleta. Reanúdala para bajar lo que falta.': 'The download was left incomplete. Resume it to get the rest.',
  'El archivo cambió en el servidor. Pulsa «Reiniciar» para bajarlo de nuevo.': 'The file changed on the server. Press “Restart” to download it again.',
  'El enlace nuevo no permite reanudar. Prueba con otro o reinicia la descarga.': 'The new link cannot resume. Try another one or restart the download.',
  'El enlace nuevo corresponde a otro archivo (tamaño distinto). Busca el enlace del archivo original o reinicia la descarga.': 'The new link is a different file (different size). Find the link to the original file or restart the download.',
  'El enlace nuevo corresponde a otro archivo (contenido distinto). Busca el enlace del archivo original o reinicia la descarga.': 'The new link is a different file (different content). Find the link to the original file or restart the download.',
  'El servidor devolvió una parte que no corresponde al archivo. Pulsa «Reiniciar» para bajarlo de nuevo.': 'The server returned a part that does not match the file. Press “Restart” to download it again.',
  'El archivo no coincide con la suma {0} indicada. Comprueba la suma y pulsa «Reiniciar»; si se repite, no lo uses.': 'The file does not match the given {0} checksum. Check it and press “Restart”; if it happens again, do not use the file.',
  'Uniendo vídeo y audio': 'Joining video and audio', 'Descargando FFmpeg para unir el vídeo ({0} %)': 'Downloading FFmpeg to join the video ({0}%)',
  'El vídeo se une con FFmpeg, un programa aparte con licencia LGPL.': 'Video is joined with FFmpeg, a separate program under the LGPL license.',
  'Calidad': 'Quality', 'Audio': 'Audio', 'Subtítulos': 'Subtitles', 'Sin subtítulos': 'No subtitles', 'Todos': 'All', 'Solo el audio': 'Audio only', 'Original': 'Original', 'Sin nombre': 'Unnamed',
  'Calidad de los vídeos si no la eliges': 'Video quality when you don’t choose one', 'La mejor': 'The best', 'Hasta {0}p': 'Up to {0}p', 'hasta {0}': 'up to {0}',
  'La primera vez se descarga también FFmpeg ({0} MB, de GitHub), que une el vídeo y el audio.': 'The first time, FFmpeg ({0} MB, from GitHub) is downloaded too. It joins the video and the audio.',
  'Para guardar vídeo hace falta FFmpeg y no hay una versión para este equipo. Instálalo y reintenta la descarga.': 'Saving video requires FFmpeg and there is no build for this computer. Install it and retry the download.',
  'El componente de vídeo descargado no coincide con su suma de verificación. Reintenta la descarga.': 'The downloaded video component does not match its checksum. Retry the download.',
  'No se pudo abrir el componente de vídeo. Comprueba el espacio libre del disco y reintenta la descarga.': 'The video component could not be opened. Check the free disk space and retry the download.',
  'El componente de vídeo no funciona en este equipo. Instala FFmpeg y reintenta la descarga.': 'The video component does not work on this computer. Install FFmpeg and retry the download.',
  'El componente de vídeo ya no está disponible. Actualiza Raudal o instala FFmpeg y reintenta la descarga.': 'The video component is no longer available. Update Raudal or install FFmpeg, then retry the download.',
  'El vídeo cambió en el servidor. Pulsa «Reiniciar» para bajarlo de nuevo.': 'The video changed on the server. Press “Restart” to download it again.',
  'El sitio no entregó la clave de este vídeo. Puede exigir iniciar sesión, o el vídeo está protegido.': 'The site did not provide the key for this video. It may require signing in, or the video is protected.',
  'Este vídeo está protegido contra copia (DRM) y no se puede guardar.': 'This video is copy-protected (DRM) and cannot be saved.',
  'Es una emisión en directo. Se podrá guardar cuando termine y el sitio publique el vídeo completo.': 'This is a live broadcast. It can be saved once it ends and the site publishes the full video.',
  'La dirección no contiene un vídeo que se pueda guardar. Puede haber caducado: vuelve a abrir la página del vídeo.': 'The address does not contain a video that can be saved. It may have expired: open the video page again.',
  'El servidor FTP no da acceso a esa carpeta. Revisa la dirección y el usuario.': 'The FTP server denies access to that folder. Check the address and the user.',
  'El servidor FTP rechazó el usuario o la contraseña. Revísalos en «Sitios con contraseña».': 'The FTP server rejected the user or password. Check them under “Sites with a password”.',
  'El archivo ya no existe en el servidor. Busca un enlace nuevo en la página de origen.': 'The file no longer exists on the server. Look for a new link on the original page.',
  'Demasiadas redirecciones: el enlace no lleva a ningún archivo. Ábrelo en el navegador para comprobarlo.': 'Too many redirects: the link does not lead to a file. Open it in the browser to check.',
  'Selecciona el texto y cópialo': 'Select the text and copy it', 'Aceptar': 'OK',
  'Copiar informe': 'Copy report',
  'Reintentar ya': 'Retry now',
  'Si algo falla': 'If something goes wrong',
  'Informe copiado. Pégalo donde quieras enviarlo.': 'Report copied. Paste it wherever you want to send it.',
  'El informe explica qué pasó sin incluir enlaces completos, nombres de archivos ni contraseñas.': 'The report explains what happened without including full links, file names or passwords.',
  'No se pudo guardar la lista de descargas: {0}': 'The download list could not be saved: {0}',
  'Se reintentará solo a las {0}.': 'It will retry by itself at {0}.',
};
export const DICTIONARIES = { en: EN };
export const LANGS = [['es', 'Español'], ['en', 'English']];

let current = 'es', original;
export const lang = () => current;
const fill = (s, a) => s.replace(/\{(\d)\}/g, (_, i) => a[i] ?? '');

/** Traduce un texto. Los mensajes del servicio llegan ya completos y se reconocen por su plantilla. */
export function t(s, ...a) {
  const d = DICTIONARIES[current];
  if (!d) return fill(s, a);
  if (Object.hasOwn(d, s)) return fill(d[s], a);
  if (!a.length) for (const [k, v] of Object.entries(d)) {
    if (!k.includes('{0}') || k.replace(/\{\d\}/g, '').length < 12) continue;
    const m = new RegExp('^' + k.split(/\{\d\}/).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*)') + '$', 's').exec(s);
    if (m) return fill(v, m.slice(1));
  }
  return fill(s, a);
}

/** Cambia el idioma de la página; devuelve true si cambió. */
export function setLang(l) {
  const next = LANGS.some(([k]) => k === l) ? l : globalThis.navigator?.language?.startsWith('es') ? 'es' : 'en';
  if (next === current && original) return false;
  current = next;
  if (!globalThis.document) return true;
  if (!original) {
    original = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode, s = n.data.trim(); if (s && !['SCRIPT', 'STYLE'].includes(n.parentNode.tagName)) original.push([v => { n.data = n.data.replace(n.data.trim(), v); }, s]); }
    for (const a of ['placeholder', 'title', 'aria-label']) for (const e of document.querySelectorAll(`[${a}]`)) original.push([v => e.setAttribute(a, v), e.getAttribute(a)]);
  }
  document.documentElement.lang = current;
  for (const [set, s] of original) set(t(s));
  return true;
}
