package app.raudal.android;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Descarga un archivo con varias conexiones y reparto dinámico. No usa nada de Android para poder probarlo en Java. */
final class Motor {
    static final long CORTE_MINIMO = 512 * 1024;
    private static final int INTENTOS = 6;

    static final class Fallo extends IOException {
        enum Tipo { RED, SERVIDOR, CAMBIADO, INSEGURO, DISCO, PAGINA, NEGADO, LIMITE, COMPROBAR }
        final Tipo tipo;
        final int codigo;
        Fallo(Tipo tipo, int codigo, String texto) { super(texto); this.tipo = tipo; this.codigo = codigo; }
    }

    /** El servidor no quiere otra conexión, pero las demás pueden seguir. */
    private static final class Rechazo extends IOException {
        final int codigo;
        Rechazo(int codigo) { super("HTTP " + codigo); this.codigo = codigo; }
    }

    static final class Parte {
        final long inicio;
        long pos, fin; // fin incluido; se leen y cambian con el cerrojo de la parte
        boolean ocupada;
        double velocidad;
        Parte(long inicio, long pos, long fin) { this.inicio = inicio; this.pos = pos; this.fin = fin; }
        synchronized boolean hecha() { return pos > fin; }
        synchronized long resta() { return Math.max(0, fin - pos + 1); }
        synchronized long[] copia() { return new long[] { inicio, pos, fin }; }
    }

    static final class Estado {
        final String url;
        volatile String origen; // página donde estaba el enlace: muchos servidores la exigen
        volatile String nombre;
        volatile String tipo; // el que anuncia el servidor; solo se usa en la ficha
        volatile String validador = "";
        volatile long total = -1;
        volatile boolean rangos;
        final List<Parte> partes = new ArrayList<>(); // cerrojo: la propia lista
        Estado(String url) { this.url = url; }

        long recibido() {
            long n = 0;
            for (long[] p : copia()) n += p[1] - p[0];
            return n;
        }
        List<long[]> copia() {
            synchronized (partes) {
                List<long[]> r = new ArrayList<>();
                for (Parte p : partes) r.add(p.copia());
                return r;
            }
        }
        void reiniciar() { synchronized (partes) { partes.clear(); } }
    }

    interface Destino {
        /** Abre el archivo. Si lo que había ya no existe, crea otro y llama a e.reiniciar(). */
        FileChannel abrir(Estado e) throws IOException;
    }

    private final Estado e;
    private final Destino destino;
    private final int conexiones;
    private final Set<HttpURLConnection> abiertas = Collections.synchronizedSet(new HashSet<>());
    private volatile boolean parado;
    private volatile IOException fallo;
    private volatile String urlFinal;
    private volatile String origen; // la página de la que salió el enlace que se está usando
    private FileChannel canal;
    private int vivos;

    Motor(Estado e, int conexiones, Destino destino) {
        this.e = e;
        this.conexiones = Math.max(1, Math.min(16, conexiones));
        this.destino = destino;
    }

    /** Detiene la descarga. Cierra conexiones, así que no se llama desde el hilo de la pantalla. */
    void parar() {
        parado = true;
        cerrarTodas();
    }

    int activas() { synchronized (e.partes) { return vivos; } }

    /** Pregunta el nombre, el tamaño y el tipo, que quedan en el estado, sin descargar ni reintentar. */
    void consultar() throws IOException {
        try {
            cerrar(preguntar());
        } catch (Fallo x) {
            throw x;
        } catch (Rechazo x) {
            throw new Fallo(Fallo.Tipo.SERVIDOR, x.codigo, x.getMessage());
        } catch (IOException x) {
            throw new Fallo(Fallo.Tipo.RED, 0, String.valueOf(x.getMessage()));
        } finally {
            cerrarTodas();
        }
    }

    /** Vuelve con true si terminó y con false si se paró. */
    boolean bajar() throws IOException {
        HttpURLConnection primera = preparar();
        if (parado) { cerrar(primera); return false; }
        try (FileChannel c = destino.abrir(e)) {
            canal = c;
            List<Thread> hilos = new ArrayList<>();
            synchronized (e.partes) {
                if (e.partes.isEmpty()) repartir();
                int n = e.rangos ? conexiones : 1;
                boolean usada = false;
                while (hilos.size() < n) {
                    Parte p = siguiente();
                    if (p == null) break;
                    // La primera respuesta empieza en el byte 0: solo sirve a una parte sin empezar.
                    HttpURLConnection suya = !usada && p.pos == 0 ? primera : null;
                    usada |= suya != null;
                    vivos++;
                    hilos.add(new Thread(() -> trabajar(p, suya), "descarga"));
                }
                if (!usada) cerrar(primera);
            }
            for (Thread t : hilos) t.start();
            for (Thread t : hilos) esperar(t);
            if (fallo != null) throw fallo;
            if (parado) return false;
            for (long[] p : e.copia()) if (p[1] <= p[2]) throw new Fallo(Fallo.Tipo.RED, 0, "Faltan datos");
            c.force(true);
            return true;
        } finally {
            cerrarTodas();
        }
    }

    /** Guarda en disco lo escrito hasta ahora. */
    void asegurar() {
        FileChannel c = canal;
        try { if (c != null && c.isOpen()) c.force(false); } catch (IOException ignorado) { }
    }

    private void esperar(Thread t) {
        boolean interrumpido = false;
        while (true) {
            try { t.join(); break; } catch (InterruptedException x) { interrumpido = true; parar(); }
        }
        if (interrumpido) Thread.currentThread().interrupt();
    }

    private HttpURLConnection preparar() throws IOException {
        for (int intento = 0; ; intento++) {
            try {
                return preguntar();
            } catch (Fallo x) {
                throw x;
            } catch (IOException x) {
                if (parado) return null;
                if (intento >= 3) {
                    if (x instanceof Rechazo) throw new Fallo(Fallo.Tipo.SERVIDOR, ((Rechazo) x).codigo, x.getMessage());
                    throw new Fallo(Fallo.Tipo.RED, 0, String.valueOf(x.getMessage()));
                }
                dormir(500L << intento);
            }
        }
    }

    private HttpURLConnection preguntar() throws IOException {
        // La dirección que da un módulo caduca: se pide en cada intento y se guarda el enlace original.
        Modulos m = Modulos.uso;
        Modulos.Directa directa = m == null ? null : m.directa(e.url);
        origen = directa != null && directa.pagina != null ? directa.pagina : e.origen;
        HttpURLConnection c = abrir(directa != null ? directa.url : e.url, "bytes=0-", null);
        try {
            int codigo = c.getResponseCode();
            long total;
            boolean rangos = false;
            if (codigo == 206) {
                long[] r = rango(c.getHeaderField("Content-Range"));
                if (r == null || r[0] != 0) throw new Fallo(Fallo.Tipo.SERVIDOR, codigo, "Respuesta parcial no válida");
                total = r[2];
                rangos = total > 0;
            } else if (codigo == 416) {
                total = 0; // un archivo vacío no tiene ningún rango válido
            } else if (codigo == 200) {
                total = c.getContentLengthLong();
            } else {
                throw error(c, codigo);
            }
            if (codigo < 300 && pagina(c)) throw new Fallo(directa == null ? Fallo.Tipo.PAGINA : limite(c) ? Fallo.Tipo.LIMITE : Fallo.Tipo.NEGADO, codigo, "Página web en lugar del archivo");
            String validador = validador(c);
            boolean mismo = rangos && e.rangos && total == e.total && validador.equals(e.validador);
            if (e.recibido() > 0 && !mismo) {
                boolean reanudable = e.rangos;
                e.reiniciar();
                e.rangos = false;
                if (reanudable) throw new Fallo(Fallo.Tipo.CAMBIADO, codigo, "El archivo ha cambiado");
            }
            e.total = total;
            e.rangos = rangos;
            e.validador = validador;
            e.tipo = c.getContentType();
            if (e.nombre == null) e.nombre = directa != null && directa.nombre != null ? limpio(directa.nombre) : nombre(c.getHeaderField("Content-Disposition"), c.getURL());
            urlFinal = c.getURL().toString();
            return c;
        } catch (IOException x) {
            cerrar(c);
            throw x;
        }
    }

    /** Una página en lugar de un archivo: enlace caducado, inicio de sesión, portal de la wifi o enlace a una web. Solo se guarda si el enlace la pide. */
    private boolean pagina(HttpURLConnection c) throws IOException {
        String tipo = c.getContentType(), cabecera = c.getHeaderField("Content-Disposition");
        if (tipo == null || !tipo.toLowerCase(Locale.ROOT).matches("(text/html|application/xhtml).*")) return false;
        if (cabecera != null && cabecera.toLowerCase(Locale.ROOT).contains("filename")) return false;
        boolean aMedias = e.rangos && e.recibido() > 0 && e.nombre != null && !e.nombre.matches("(?i).*\\.html?");
        return aMedias || !new URL(e.url).getPath().matches("(?i).*\\.[xs]?html?");
    }

    /** Google Drive dice en el título de la página que el archivo ha superado su límite de descargas. */
    private static boolean limite(HttpURLConnection c) {
        try (InputStream s = c.getInputStream()) { return Pagina.leer(s).matches("(?is).*<title>[^<]*quota exceeded.*"); } catch (IOException x) { return false; }
    }

    /** ¿Es una comprobación de Cloudflare? Solo la resuelve una persona en su navegador. */
    static boolean comprobacion(HttpURLConnection c) { return "challenge".equals(c.getHeaderField("Cf-Mitigated")); }

    private static IOException error(HttpURLConnection c, int codigo) {
        if (comprobacion(c)) return new Fallo(Fallo.Tipo.COMPROBAR, codigo, "El sitio pide una comprobación");
        if (codigo == 429 || codigo == 408 || codigo >= 500) return new Rechazo(codigo);
        return new Fallo(Fallo.Tipo.SERVIDOR, codigo, "HTTP " + codigo);
    }

    private void repartir() {
        if (e.total == 0) return;
        if (!e.rangos) {
            e.partes.add(new Parte(0, 0, e.total > 0 ? e.total - 1 : Long.MAX_VALUE - 1));
            return;
        }
        long n = Math.max(1, Math.min(conexiones, e.total / CORTE_MINIMO));
        for (long i = 0; i < n; i++) {
            long a = e.total / n * i;
            long b = i == n - 1 ? e.total - 1 : e.total / n * (i + 1) - 1;
            e.partes.add(new Parte(a, a, b));
        }
    }

    /** Con el cerrojo de la lista: una parte libre o la mitad de la que terminaría más tarde. */
    private Parte siguiente() {
        double suma = 0;
        int medidas = 0;
        for (Parte p : e.partes) {
            if (!p.ocupada && !p.hecha()) { p.ocupada = true; return p; }
            if (p.ocupada && p.velocidad > 0) { suma += p.velocidad; medidas++; }
        }
        if (!e.rangos) return null;
        double media = medidas > 0 ? suma / medidas : 1;
        Parte lenta = null;
        double peor = 0;
        for (Parte p : e.partes) {
            long resta = p.resta();
            if (resta < CORTE_MINIMO) continue;
            double tiempo = resta / (p.velocidad > 0 ? p.velocidad : media);
            if (tiempo > peor) { peor = tiempo; lenta = p; }
        }
        if (lenta == null) return null;
        Parte nueva;
        synchronized (lenta) {
            long resta = lenta.fin - lenta.pos + 1;
            if (resta < CORTE_MINIMO) return null;
            long corte = lenta.pos + resta / 2;
            nueva = new Parte(corte, corte, lenta.fin);
            lenta.fin = corte - 1;
        }
        nueva.ocupada = true;
        e.partes.add(e.partes.indexOf(lenta) + 1, nueva);
        return nueva;
    }

    private void trabajar(Parte p, HttpURLConnection c) {
        try {
            while (p != null) {
                if (!completar(p, c)) return; // completar() ya se ha descontado de los vivos
                c = null;
                synchronized (e.partes) {
                    p.ocupada = false;
                    p = parado || fallo != null ? null : siguiente();
                    if (p == null) vivos--;
                }
            }
        } catch (IOException | RuntimeException x) {
            fallar(x instanceof IOException ? (IOException) x : new IOException(x));
            synchronized (e.partes) { vivos--; }
        }
    }

    private boolean completar(Parte p, HttpURLConnection c) throws IOException {
        int intentos = 0;
        while (!p.hecha()) {
            if (parado || fallo != null) break;
            long antes = p.copia()[1];
            try {
                leer(p, c);
            } catch (Fallo x) {
                throw x;
            } catch (IOException x) {
                if (parado || fallo != null) break;
                if (p.copia()[1] > antes) intentos = 0;
                intentos++;
                boolean rechazo = x instanceof Rechazo;
                synchronized (e.partes) {
                    if (vivos > 1 && (rechazo || intentos > INTENTOS)) { p.ocupada = false; vivos--; return false; }
                }
                if (intentos > INTENTOS) {
                    throw rechazo ? new Fallo(Fallo.Tipo.SERVIDOR, ((Rechazo) x).codigo, x.getMessage())
                                  : new Fallo(Fallo.Tipo.RED, 0, String.valueOf(x.getMessage()));
                }
                dormir(Math.min(8000, 250L << intentos));
            }
            c = null;
        }
        return true;
    }

    private void leer(Parte p, HttpURLConnection c) throws IOException {
        if (c == null) {
            if (e.rangos) {
                long[] t = p.copia();
                c = abrir(urlFinal, "bytes=" + t[1] + "-" + t[2], e.validador);
                comprobar(c, t[1]);
            } else {
                synchronized (p) { p.pos = 0; }
                c = abrir(urlFinal, null, null);
                int codigo = c.getResponseCode();
                if (codigo != 200) { IOException x = error(c, codigo); cerrar(c); throw x; }
            }
        }
        try (InputStream in = c.getInputStream()) {
            byte[] b = new byte[64 * 1024];
            long t0 = System.nanoTime(), bytes = 0;
            int n;
            while (!parado && fallo == null && (n = in.read(b)) >= 0) {
                synchronized (p) {
                    int util = (int) Math.min(n, p.fin - p.pos + 1);
                    if (util > 0) escribir(b, util, p.pos);
                    p.pos += util;
                    if (p.pos > p.fin) return;
                }
                bytes += n;
                long t = System.nanoTime() - t0;
                if (t > 400_000_000L) {
                    double v = bytes * 1e9 / t;
                    p.velocidad = p.velocidad > 0 ? p.velocidad * .6 + v * .4 : v;
                    t0 += t;
                    bytes = 0;
                }
            }
            if (parado || fallo != null) return;
            if (!e.rangos && e.total < 0) { // sin tamaño anunciado, el final lo marca el servidor
                synchronized (p) { p.fin = p.pos - 1; e.total = p.pos; }
                return;
            }
            throw new IOException("La conexión se cortó");
        } finally {
            cerrar(c);
        }
    }

    private void comprobar(HttpURLConnection c, long pos) throws IOException {
        try {
            int codigo = c.getResponseCode();
            if (codigo == 206) {
                long[] r = rango(c.getHeaderField("Content-Range"));
                if (r == null || r[0] != pos) throw new Fallo(Fallo.Tipo.SERVIDOR, codigo, "Respuesta parcial no válida");
                if (r[2] != e.total || !validador(c).equals(e.validador)) throw new Fallo(Fallo.Tipo.CAMBIADO, codigo, "El archivo ha cambiado");
                return;
            }
            // Un 200 con el mismo archivo solo indica que esta conexión no admite rangos.
            if (codigo == 200 && c.getContentLengthLong() == e.total && validador(c).equals(e.validador)) throw new Rechazo(codigo);
            if (codigo == 200 || codigo == 412 || codigo == 416) throw new Fallo(Fallo.Tipo.CAMBIADO, codigo, "El archivo ha cambiado");
            throw error(c, codigo);
        } catch (IOException x) {
            cerrar(c);
            throw x;
        }
    }

    private void escribir(byte[] b, int n, long pos) throws Fallo {
        try {
            ByteBuffer d = ByteBuffer.wrap(b, 0, n);
            while (d.hasRemaining()) pos += canal.write(d, pos);
        } catch (IOException x) {
            throw new Fallo(Fallo.Tipo.DISCO, 0, String.valueOf(x.getMessage()));
        }
    }

    private void fallar(IOException x) {
        synchronized (this) { if (fallo == null) fallo = x; }
        cerrarTodas();
    }

    /** Cookies que da cada servidor al redirigir; solo vuelven a ese servidor (SharePoint las exige). */
    private final Map<String, Map<String, String>> cookies = new ConcurrentHashMap<>();

    private static String servidor(URL u) { return u.getProtocol() + "://" + u.getAuthority(); }

    private void guardarCookies(HttpURLConnection c) {
        for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(h.getKey())) continue;
            for (String s : h.getValue()) {
                String par = s.split(";", 2)[0];
                int i = par.indexOf('=');
                if (i > 0) cookies.computeIfAbsent(servidor(c.getURL()), k -> new ConcurrentHashMap<>()).put(par.substring(0, i).trim(), par.substring(i + 1).trim());
            }
        }
    }

    private HttpURLConnection abrir(String url, String rango, String validador) throws IOException {
        URL u = new URL(url);
        for (int i = 0; i < 10; i++) {
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) throw new Fallo(Fallo.Tipo.SERVIDOR, 0, "Enlace no admitido");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setRequestProperty("User-Agent", "Raudal (Android)");
            if (origen != null && !(origen.startsWith("https:") && u.getProtocol().equals("http"))) c.setRequestProperty("Referer", origen);
            Map<String, String> suyas = cookies.get(servidor(u));
            if (suyas != null) c.setRequestProperty("Cookie", suyas.entrySet().stream().map(x -> x.getKey() + "=" + x.getValue()).collect(Collectors.joining("; ")));
            if (rango != null) c.setRequestProperty("Range", rango);
            if (validador != null && !validador.isEmpty()) c.setRequestProperty("If-Range", validador);
            abiertas.add(c);
            if (parado) { cerrar(c); throw new IOException("Parado"); }
            int codigo;
            try { codigo = c.getResponseCode(); } catch (IOException x) { cerrar(c); throw x; }
            String a = c.getHeaderField("Location");
            if (codigo < 300 || codigo > 308 || codigo == 304 || a == null) return c;
            guardarCookies(c);
            cerrar(c);
            URL v = new URL(u, a);
            if (u.getProtocol().equals("https") && !v.getProtocol().equals("https")) throw new Fallo(Fallo.Tipo.INSEGURO, codigo, "Redirección sin cifrar");
            u = v;
        }
        throw new Fallo(Fallo.Tipo.SERVIDOR, 0, "Demasiadas redirecciones");
    }

    private void cerrar(HttpURLConnection c) {
        if (c == null) return;
        abiertas.remove(c);
        c.disconnect();
    }

    private void cerrarTodas() {
        List<HttpURLConnection> todas;
        synchronized (abiertas) { todas = new ArrayList<>(abiertas); }
        for (HttpURLConnection c : todas) cerrar(c);
    }

    private void dormir(long ms) {
        long hasta = System.nanoTime() + ms * 1_000_000;
        while (!parado && fallo == null && System.nanoTime() < hasta) {
            try { Thread.sleep(50); } catch (InterruptedException x) { Thread.currentThread().interrupt(); parado = true; }
        }
    }

    private static String validador(HttpURLConnection c) {
        String etag = c.getHeaderField("ETag");
        if (etag != null && !etag.startsWith("W/")) return etag;
        String fecha = c.getHeaderField("Last-Modified");
        return fecha == null ? "" : fecha;
    }

    private static final Pattern RANGO = Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)");

    static long[] rango(String s) {
        Matcher m = RANGO.matcher(s == null ? "" : s.trim());
        try {
            return m.matches() ? new long[] { Long.parseLong(m.group(1)), Long.parseLong(m.group(2)), Long.parseLong(m.group(3)) } : null;
        } catch (NumberFormatException x) {
            return null;
        }
    }

    private static final Pattern NOMBRE_UTF8 = Pattern.compile("filename\\*\\s*=\\s*UTF-8'[^']*'([^;]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern NOMBRE = Pattern.compile("filename\\s*=\\s*(?:\"([^\"]*)\"|([^;]+))", Pattern.CASE_INSENSITIVE);

    static String nombre(String cabecera, URL url) {
        String s = null;
        if (cabecera != null) {
            Matcher m = NOMBRE_UTF8.matcher(cabecera);
            if (m.find()) s = decodificar(m.group(1).trim());
            else if ((m = NOMBRE.matcher(cabecera)).find()) {
                s = m.group(1) != null ? m.group(1) : m.group(2).trim();
                // Las cabeceras llegan como Latin-1 aunque muchos servidores escriban UTF-8.
                String utf = new String(s.getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8);
                if (utf.indexOf('\uFFFD') < 0 && s.chars().allMatch(ch -> ch < 256)) s = utf;
            }
        }
        if (s == null || s.trim().isEmpty()) s = decodificar(url.getPath());
        return limpio(s);
    }

    private static String limpio(String s) {
        s = s.substring(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1);
        s = s.replaceAll("[\\p{Cntrl}\\u202A-\\u202E\\u2066-\\u2069<>:\"|?*]", "_").trim().replaceAll("^\\.+|[. ]+$", "");
        if (s.length() > 120) {
            int punto = s.lastIndexOf('.');
            String ext = punto > 0 && s.length() - punto <= 12 ? s.substring(punto) : "";
            s = s.substring(0, 120 - ext.length()) + ext;
        }
        return s.isEmpty() ? "descarga" : s;
    }

    private static String decodificar(String s) {
        try { return URLDecoder.decode(s.replace("+", "%2B"), "UTF-8"); } catch (Exception x) { return s; }
    }
}
