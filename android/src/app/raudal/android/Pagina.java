package app.raudal.android;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Busca los archivos que ofrece una página web. No usa clases de Android para poder probarla en Java. */
final class Pagina {
    static final int MAXIMO = 500;
    private static final int LEER = 5_000_000;
    private static final Set<String> IMAGENES = tipos("jpg jpeg png gif webp svg bmp tif tiff heic avif psd");
    private static final Set<String> ARCHIVOS = tipos("mp4 mkv avi mov webm wmv flv m4v ts mpg mpeg 3gp mp3 flac wav aac ogg m4a wma opus pdf doc docx xls xlsx ppt pptx txt csv odt ods epub rtf "
        + "zip rar 7z tar gz bz2 xz zst iso img exe msi apk dmg pkg deb rpm appimage msix");
    private static final Pattern BASE = Pattern.compile("<base\\s[^>]*href\\s*=\\s*[\"']?([^\"'\\s>]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern ATRIBUTO = Pattern.compile("\\b(?:href|src|poster|data-(?:src|href|url|file|link|download(?:-url)?))\\s*=\\s*(?:\"([^\"]+)\"|'([^']+)'|([^\\s>]+))", Pattern.CASE_INSENSITIVE);
    private static final Pattern SUELTO = Pattern.compile("\\bhttps?://[^\\s\"'<>\\\\`]+", Pattern.CASE_INSENSITIVE);

    static final class Archivo {
        final String url, nombre;
        final boolean imagen;
        Archivo(String url, String nombre, boolean imagen) { this.url = url; this.nombre = nombre; this.imagen = imagen; }
    }

    private Pagina() { }

    private static Set<String> tipos(String s) { return new HashSet<>(Arrays.asList(s.split(" "))); }

    static final class Leida {
        final String html;
        final URL url; // donde acabó tras las redirecciones
        Leida(String html, URL url) { this.html = html; this.url = url; }
    }

    /** Los archivos de la página, con las imágenes al final: suelen ser el adorno. */
    static List<Archivo> archivos(String url) throws IOException {
        Modulos m = Modulos.uso;
        if (m != null && m.carpeta(url)) return m.lista(url);
        Leida p = leer(url);
        return buscar(p.html, p.url);
    }

    static Leida leer(String url) throws IOException { return leer(url, null); }

    /** @param datos lo que se envía por POST, o null */
    static Leida leer(String url, String datos) throws IOException {
        URL u = new URL(url);
        for (int i = 0; i < 10; i++) {
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) break;
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                c.setUseCaches(false);
                c.setRequestProperty("User-Agent", "Mozilla/5.0 Raudal"); // con «Android» algunos sitios, como MediaFire, dan una página con pasos intermedios
                if (datos != null) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream o = c.getOutputStream()) { o.write(datos.getBytes("UTF-8")); }
                }
                int codigo = c.getResponseCode();
                String a = c.getHeaderField("Location");
                if (datos == null && codigo >= 300 && codigo < 400 && a != null) {
                    URL v = new URL(u, a);
                    if (u.getProtocol().equals("https") && !v.getProtocol().equals("https")) throw new Motor.Fallo(Motor.Fallo.Tipo.INSEGURO, codigo, "Redirección sin cifrar");
                    u = v;
                    continue;
                }
                if (Motor.comprobacion(c)) throw new Motor.Fallo(Motor.Fallo.Tipo.COMPROBAR, codigo, "El sitio pide una comprobación");
                if (codigo != 200) throw new Motor.Fallo(Motor.Fallo.Tipo.SERVIDOR, codigo, "HTTP " + codigo);
                try (InputStream e = c.getInputStream()) { return new Leida(leer(e), u); }
            } finally { c.disconnect(); }
        }
        throw new IOException("Dirección no admitida");
    }

    static String leer(InputStream e) throws IOException { // readNBytes no existe antes de Android 13
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; o.size() < LEER && (n = e.read(b)) > 0;) o.write(b, 0, n);
        return o.toString("UTF-8");
    }

    static List<Archivo> buscar(String html, URL base) {
        Matcher m = BASE.matcher(html);
        if (m.find()) try { base = new URL(base, m.group(1)); } catch (IOException x) { /* se usa la de la página */ }
        Map<String, Archivo> hay = new LinkedHashMap<>();
        for (m = ATRIBUTO.matcher(html); m.find();) {
            String v = m.group(1) != null ? m.group(1) : m.group(2) != null ? m.group(2) : m.group(3);
            poner(hay, base, v.replace("&amp;", "&").trim());
        }
        // Muchas páginas llevan el archivo en un guion o en el texto y no en un enlace.
        String llano = html.replace("\\/", "/").replace("\\u002F", "/").replace("\\u002f", "/").replace("\\u0026", "&").replace("&amp;", "&");
        for (m = SUELTO.matcher(llano); m.find();) poner(hay, base, m.group().replaceAll("&quot;.*|[).,;:!?\\]}]+$", ""));
        return ordenar(hay.values());
    }

    private static List<Archivo> ordenar(Collection<Archivo> todos) {
        List<Archivo> r = new ArrayList<>();
        for (Archivo a : todos) if (!a.imagen) r.add(a);
        for (Archivo a : todos) if (a.imagen) r.add(a);
        return r.size() > MAXIMO ? new ArrayList<>(r.subList(0, MAXIMO)) : r;
    }

    private static void poner(Map<String, Archivo> hay, URL base, String v) {
        try {
            URL u = new URL(base, v.replace(" ", "%20"));
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) return;
            String s = u.toString();
            if (s.indexOf('#') >= 0) s = s.substring(0, s.indexOf('#'));
            if (hay.containsKey(s)) return;
            String nombre = Motor.nombre(null, u);
            if (!conocido(nombre) && u.getQuery() != null) // descarga.php?archivo=manual.pdf
                for (String p : u.getQuery().split("&")) {
                    String x = p.substring(p.indexOf('=') + 1);
                    try { x = URLDecoder.decode(x, "UTF-8"); } catch (IllegalArgumentException e) { continue; }
                    x = x.substring(Math.max(x.lastIndexOf('/'), x.lastIndexOf('\\')) + 1);
                    if (conocido(x)) { nombre = x; break; }
                }
            if (conocido(nombre)) hay.put(s, new Archivo(s, nombre, IMAGENES.contains(extension(nombre))));
        } catch (IOException | RuntimeException x) { /* no es una dirección */ }
    }

    private static String extension(String n) { return n.substring(n.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT); }
    private static boolean conocido(String n) { return n.lastIndexOf('.') > 0 && (ARCHIVOS.contains(extension(n)) || IMAGENES.contains(extension(n))); }
}
