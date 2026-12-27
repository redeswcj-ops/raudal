package app.raudal.android;

import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Reglas para sacar el archivo de sitios que lo enseñan en una página (MediaFire, Google Drive…). Son las mismas
 * que usa el PC (src/modulos.json, src/modules.js). No usa clases de Android para poder probarla en Java.
 */
final class Modulos {
    static final String DIRECCION = "https://raudal.wicer.app/modulos.json";
    /** Solo valen las reglas firmadas con la clave privada de Raudal: quien controle la web no puede cambiar de dónde se descarga. */
    static final String CLAVE = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbxuQDzxvwJxNGoyuteU1NIEBjU9xkSSVSMFE0Hhacv20rEMaCTkR2SjvniGoJKRfJ93n+FGuonusBuf28ICTtA==";
    private static final int CARPETAS = 50, ARCHIVOS = 1000, PAUSA = 200, ESPERA = 10 * 60_000;
    private static final Pattern HUECO = Pattern.compile("\\{(?:(\\d)|q:(\\w+))\\}");
    private static final Pattern ENTIDAD = Pattern.compile("&(?:#(\\d{1,7})|#[xX]([\\da-fA-F]{1,6})|(amp|lt|gt|quot|apos));");

    /** Las que usa la app; null si no se han podido cargar. */
    static volatile Modulos uso;

    static final class Directa {
        final String url, pagina, nombre; // pagina: de dónde se sacó, o null; nombre: el que da el sitio, o null
        Directa(String url, String pagina) { this(url, pagina, null); }
        Directa(String url, String pagina, String nombre) { this.url = url; this.pagina = pagina; this.nombre = nombre; }
    }

    private static final class Busca { Pattern re; boolean base64; }
    private static final class Regla {
        Pattern enlace, elementos;
        String directa, pagina, nombre, api;
        final List<Busca> busca = new ArrayList<>();
        final List<String> sitios = new ArrayList<>();
    }
    private static final class Modulo { String id; final List<Regla> reglas = new ArrayList<>(); }
    private static final class Juego { long version; final List<Modulo> modulos = new ArrayList<>(); }
    private static final class Acierto {
        final Modulo modulo; final Regla regla; final String[] g;
        Acierto(Modulo m, Regla r, String[] g) { modulo = m; regla = r; this.g = g; }
        boolean carpeta() { return regla.elementos != null || regla.api != null && g[2].isEmpty(); }
    }

    private final File archivo;
    private final String direccion, clave;
    private volatile Juego juego;
    volatile boolean seActualiza = true;
    private long probado;

    /** @param deSerie las reglas que trae la app; @param archivo donde se guardan las nuevas */
    Modulos(String deSerie, File archivo, String direccion, String clave) throws IOException {
        this.archivo = archivo;
        this.direccion = direccion;
        this.clave = clave;
        juego = preparar(deSerie);
        try {
            Juego g = abrir(new String(Files.readAllBytes(archivo.toPath()), StandardCharsets.UTF_8), clave);
            if (g.version > juego.version) juego = g;
        } catch (IOException x) { /* no hay, está dañado o es de otra versión: valen las de la app */ }
    }

    long version() { return juego.version; }

    /** Lee el sobre firmado: { modulos: "<json>", firma: "<base64>" }. */
    private static Juego abrir(String sobre, String clave) throws IOException {
        try {
            Map<?, ?> s = (Map<?, ?>) new Json(sobre).leer();
            String datos = (String) s.get("modulos");
            Signature f = Signature.getInstance("SHA256withECDSA");
            f.initVerify(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(clave))));
            f.update(datos.getBytes(StandardCharsets.UTF_8));
            if (!f.verify(Base64.getDecoder().decode((String) s.get("firma")))) throw new IOException("La firma de los módulos no es válida");
            return preparar(datos);
        } catch (GeneralSecurityException | RuntimeException x) { throw new IOException("Módulos no válidos", x); }
    }

    private static Juego preparar(String json) throws IOException {
        try {
            Map<?, ?> d = (Map<?, ?>) new Json(json).leer();
            if ((Long) d.get("format") != 1) throw new IOException("Formato de módulos no admitido");
            Juego j = new Juego();
            j.version = (Long) d.get("version");
            for (Object o : (List<?>) d.get("modules")) {
                Map<?, ?> m = (Map<?, ?>) o;
                Modulo n = new Modulo();
                n.id = (String) m.get("id");
                for (Object q : (List<?>) m.get("rules")) {
                    Map<?, ?> r = (Map<?, ?>) q;
                    Regla x = new Regla();
                    x.enlace = patron(r.get("match"));
                    if (r.get("items") != null) x.elementos = patron(r.get("items"));
                    x.directa = (String) r.get("direct");
                    x.pagina = (String) r.get("page");
                    x.nombre = (String) r.get("name");
                    x.api = (String) r.get("api");
                    if (x.directa == null && x.pagina == null && x.api == null) throw new IOException("Regla de módulo no válida");
                    if (r.get("find") != null) for (Object f : (List<?>) r.get("find")) {
                        Busca b = new Busca();
                        b.re = patron(((Map<?, ?>) f).get("re"));
                        b.base64 = Boolean.TRUE.equals(((Map<?, ?>) f).get("base64"));
                        x.busca.add(b);
                    }
                    if (r.get("hosts") != null) for (Object h : (List<?>) r.get("hosts")) x.sitios.add((String) h);
                    n.reglas.add(x);
                }
                j.modulos.add(n);
            }
            return j;
        } catch (RuntimeException x) { throw new IOException("Módulos no válidos", x); }
    }

    private static Pattern patron(Object s) { return Pattern.compile((String) s, Pattern.CASE_INSENSITIVE); }

    private Acierto acierto(String url) {
        for (Modulo m : juego.modulos) for (Regla r : m.reglas) {
            Matcher x = r.enlace.matcher(url);
            if (!x.find()) continue;
            String[] g = new String[x.groupCount() + 1];
            g[0] = url;
            for (int i = 1; i < g.length; i++) g[i] = x.group(i) == null ? "" : x.group(i);
            return new Acierto(m, r, g);
        }
        return null;
    }

    /** {0} es el enlace, {1}… los grupos de la regla y {q:x} el parámetro x del enlace. */
    private static String rellenar(String t, String[] g) {
        Matcher m = HUECO.matcher(t);
        StringBuffer b = new StringBuffer(); // appendReplacement con StringBuilder no existe antes de Android 14
        while (m.find()) {
            String v;
            if (m.group(2) != null) v = parametro(g[0], m.group(2));
            else { int i = Integer.parseInt(m.group(1)); v = i < g.length ? g[i] : ""; }
            m.appendReplacement(b, Matcher.quoteReplacement(v));
        }
        return m.appendTail(b).toString();
    }

    private static String parametro(String url, String nombre) {
        try {
            String q = new URL(url).getQuery();
            if (q != null) for (String p : q.split("&"))
                if (p.startsWith(nombre + "=")) return URLEncoder.encode(URLDecoder.decode(p.substring(nombre.length() + 1), "UTF-8"), "UTF-8");
        } catch (IOException | IllegalArgumentException x) { /* sin ese parámetro */ }
        return "";
    }

    private static String llano(String s) {
        Matcher m = ENTIDAD.matcher(s);
        StringBuffer b = new StringBuffer();
        while (m.find()) {
            String v = m.group();
            if (m.group(3) != null) switch (m.group(3)) {
                case "amp": v = "&"; break;
                case "lt": v = "<"; break;
                case "gt": v = ">"; break;
                case "quot": v = "\""; break;
                default: v = "'";
            } else {
                int c = m.group(1) != null ? Integer.parseInt(m.group(1)) : Integer.parseInt(m.group(2), 16);
                if (Character.isValidCodePoint(c)) v = new String(Character.toChars(c));
            }
            m.appendReplacement(b, Matcher.quoteReplacement(v));
        }
        return m.appendTail(b).toString();
    }

    boolean carpeta(String url) { Acierto a = acierto(url); return a != null && a.carpeta(); }

    /** Dirección directa del archivo en este momento; null si ningún módulo se ocupa del enlace. */
    Directa directa(String url) throws IOException {
        Acierto a = acierto(url);
        if (a == null) return null;
        if (a.regla.elementos != null) throw new Motor.Fallo(Motor.Fallo.Tipo.PAGINA, 200, "Es una carpeta");
        if (a.regla.directa != null) return new Directa(rellenar(a.regla.directa, a.g), null);
        Directa d = pedir(a);
        if (d == null && refrescar()) {
            a = acierto(url);
            if (a != null) d = pedir(a);
        }
        if (d == null) throw new Motor.Fallo(Motor.Fallo.Tipo.NEGADO, 200, "El sitio no entregó el archivo");
        return d;
    }

    private static Directa pedir(Acierto a) throws IOException {
        return a.regla.api != null ? transferencia(a) : a.regla.busca.isEmpty() ? null : buscar(a);
    }

    /** transfer.it: el archivo se pide a la API abierta de la propia web, que lo entrega ya descifrado. null si no lo da. */
    private static Directa transferencia(Acierto a) throws IOException {
        Map<String, String> hay = nodos(a);
        String id = a.g[2];
        if (id.isEmpty()) {
            if (hay.size() > 1) throw new Motor.Fallo(Motor.Fallo.Tipo.PAGINA, 200, "Son varios archivos");
            for (String x : hay.keySet()) id = x;
        }
        if (!hay.containsKey(id)) return null;
        Map<?, ?> r = preguntar(a, "{\"a\":\"g\",\"n\":\"" + id + "\",\"pt\":1,\"g\":1,\"ssl\":1}");
        Object s = r == null ? null : r.get("g");
        try { return s instanceof String && propio(new URL((String) s), a.regla) ? new Directa((String) s, null, hay.get(id)) : null; }
        catch (java.net.MalformedURLException x) { return null; }
    }

    /** Los archivos de la transferencia: identificador y nombre (null si no se puede leer). */
    private static Map<String, String> nodos(Acierto a) throws IOException {
        Map<String, String> l = new LinkedHashMap<>();
        Map<?, ?> r = preguntar(a, "{\"a\":\"f\",\"c\":1,\"r\":1,\"xnc\":1}");
        if (r != null && r.get("f") instanceof List) for (Object o : (List<?>) r.get("f")) {
            if (!(o instanceof Map) || l.size() >= ARCHIVOS) continue;
            Map<?, ?> n = (Map<?, ?>) o;
            String h = String.valueOf(n.get("h"));
            if (Long.valueOf(0).equals(n.get("t")) && h.matches("[\\w-]{8}")) l.put(h, nombreDe(n));
        }
        return l;
    }

    /** El nombre va cifrado con la clave que la propia API entrega junto a él. */
    private static String nombreDe(Map<?, ?> n) {
        try {
            byte[] k = Base64.getUrlDecoder().decode((String) n.get("k")), c = Arrays.copyOf(k, 16);
            if (k.length == 32) for (int i = 0; i < 16; i++) c[i] ^= k[i + 16];
            Cipher x = Cipher.getInstance("AES/CBC/NoPadding");
            x.init(Cipher.DECRYPT_MODE, new SecretKeySpec(c, "AES"), new IvParameterSpec(new byte[16]));
            String s = new String(x.doFinal(Base64.getUrlDecoder().decode((String) n.get("a"))), StandardCharsets.UTF_8);
            Object v = s.startsWith("MEGA{") ? ((Map<?, ?>) new Json(s.substring(4, s.lastIndexOf('}') + 1)).leer()).get("n") : null;
            return v instanceof String && !((String) v).isEmpty() ? (String) v : null;
        } catch (GeneralSecurityException | RuntimeException x) { return null; }
    }

    /** Una pregunta a la API; null si contesta con un código de error (caducado, con contraseña…). */
    private static Map<?, ?> preguntar(Acierto a, String que) throws IOException {
        for (int i = 0; ; i++) {
            Object r;
            try { r = new Json(Pagina.leer(a.regla.api + "?x=" + a.g[1], "[" + que + "]").html).leer(); } catch (RuntimeException x) { return null; }
            if (r instanceof List) r = ((List<?>) r).isEmpty() ? null : ((List<?>) r).get(0);
            if (Long.valueOf(-3).equals(r) && i < 3) { // está ocupada
                try { Thread.sleep(PAUSA << i); } catch (InterruptedException x) { Thread.currentThread().interrupt(); return null; }
                continue;
            }
            return r instanceof Map && !((Map<?, ?>) r).containsKey("err") ? (Map<?, ?>) r : null;
        }
    }

    /** Ni la página ni la API deciden a qué servidor se va: solo valen los del propio sitio. */
    private static boolean propio(URL u, Regla r) {
        if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) return false;
        String h = u.getHost().toLowerCase(Locale.ROOT);
        for (String x : r.sitios) if (h.equals(x) || h.endsWith("." + x)) return true;
        return false;
    }

    private static Directa buscar(Acierto a) throws IOException {
        Pagina.Leida p = Pagina.leer(rellenar(a.regla.pagina, a.g));
        for (Busca b : a.regla.busca) {
            Matcher m = b.re.matcher(p.html);
            if (!m.find()) continue;
            try {
                String s = b.base64 ? new String(Base64.getMimeDecoder().decode(m.group(1)), StandardCharsets.UTF_8) : llano(m.group(1));
                if (propio(new URL(s), a.regla)) return new Directa(s, p.url.toString());
            } catch (java.net.MalformedURLException | IllegalArgumentException x) { /* se prueba la siguiente */ }
        }
        return null;
    }

    /** Archivos de una carpeta compartida y de sus subcarpetas. */
    List<Pagina.Archivo> lista(String url) throws IOException {
        Acierto t = acierto(url);
        if (t != null && t.regla.api != null) {
            List<Pagina.Archivo> l = new ArrayList<>();
            for (Map.Entry<String, String> n : nodos(t).entrySet())
                l.add(new Pagina.Archivo(url.replaceAll("#.*", "") + "#" + n.getKey(), n.getValue() == null ? n.getKey() : n.getValue(), false));
            return l;
        }
        Map<String, Pagina.Archivo> r = new LinkedHashMap<>();
        Set<String> vistas = new HashSet<>();
        ArrayDeque<String> cola = new ArrayDeque<>();
        cola.add(url);
        while (!cola.isEmpty() && vistas.size() < CARPETAS && r.size() < ARCHIVOS) {
            Acierto a = acierto(cola.remove());
            if (a == null || a.regla.elementos == null) continue;
            String pagina = rellenar(a.regla.pagina, a.g);
            if (!vistas.add(pagina)) continue;
            Pagina.Leida p;
            try {
                if (vistas.size() > 1) Thread.sleep(PAUSA);
                p = Pagina.leer(pagina);
            } catch (InterruptedException x) { Thread.currentThread().interrupt(); break;
            } catch (IOException x) { if (vistas.size() == 1) throw x; continue; }
            for (Matcher m = a.regla.elementos.matcher(p.html); m.find() && r.size() < ARCHIVOS;) {
                String s;
                try { s = new URL(p.url, llano(m.group(1))).toString(); } catch (IOException x) { continue; }
                Acierto b = acierto(s);
                if (b == null || !b.modulo.id.equals(a.modulo.id)) continue;
                if (b.regla.elementos != null) { cola.add(s); continue; }
                String n = m.groupCount() > 1 && m.group(2) != null ? llano(m.group(2)).trim() : "";
                r.put(s, new Pagina.Archivo(s, n.isEmpty() ? s : n, false));
            }
        }
        return new ArrayList<>(r.values());
    }

    /** Tras un fallo se mira si hay reglas nuevas, sin insistir. */
    private boolean refrescar() {
        synchronized (this) {
            long ahora = System.currentTimeMillis();
            if (!seActualiza || Math.abs(ahora - probado) < ESPERA) return false;
            probado = ahora;
        }
        try { return actualizar(); } catch (IOException x) { return false; }
    }

    /** Trae las reglas publicadas; solo se cambian por unas firmadas y más nuevas. */
    synchronized boolean actualizar() throws IOException {
        String s = Pagina.leer(direccion).html;
        Juego j = abrir(s, clave);
        if (j.version <= juego.version) return false;
        File t = new File(archivo.getPath() + ".tmp");
        Files.write(t.toPath(), s.getBytes(StandardCharsets.UTF_8));
        Files.move(t.toPath(), archivo.toPath(), StandardCopyOption.REPLACE_EXISTING);
        juego = j;
        return true;
    }

    /** Lector de JSON mínimo: org.json no existe fuera de Android. Objetos en Map, listas en List y números enteros en Long. */
    private static final class Json {
        private final String s;
        private int i;
        Json(String s) { this.s = s; }

        Object leer() { Object o = valor(0); if (sig() != 0) throw mal(); return o; }

        private RuntimeException mal() { return new IllegalArgumentException("JSON no válido en " + i); }
        /** El siguiente carácter que no es un espacio, sin pasarlo; 0 al final. */
        private char sig() { while (i < s.length() && " \t\r\n".indexOf(s.charAt(i)) >= 0) i++; return i < s.length() ? s.charAt(i) : 0; }
        private void pasar(char c) { if (sig() != c) throw mal(); i++; }

        private Object valor(int fondo) {
            if (fondo > 20) throw mal();
            char c = sig();
            if (c == '{') {
                Map<String, Object> m = new LinkedHashMap<>();
                i++;
                if (sig() != '}') while (true) {
                    String k = texto();
                    pasar(':');
                    m.put(k, valor(fondo + 1));
                    if (sig() != ',') break;
                    i++;
                }
                pasar('}');
                return m;
            }
            if (c == '[') {
                List<Object> l = new ArrayList<>();
                i++;
                if (sig() != ']') while (true) { l.add(valor(fondo + 1)); if (sig() != ',') break; i++; }
                pasar(']');
                return l;
            }
            if (c == '"') return texto();
            int a = i;
            while (i < s.length() && ",]} \t\r\n".indexOf(s.charAt(i)) < 0) i++;
            switch (s.substring(a, i)) {
                case "true": return true;
                case "false": return false;
                case "null": return null;
                default: String n = s.substring(a, i); return n.matches("-?\\d+") ? (Object) Long.valueOf(n) : (Object) Double.valueOf(n);
            }
        }

        private String texto() {
            pasar('"');
            StringBuilder b = new StringBuilder();
            while (true) {
                if (i >= s.length()) throw mal();
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c != '\\') { b.append(c); continue; }
                if (i >= s.length()) throw mal();
                c = s.charAt(i++);
                int k = "nrtbf".indexOf(c);
                if (c == 'u') { b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; }
                else b.append(k >= 0 ? "\n\r\t\b\f".charAt(k) : c);
            }
        }
    }
}
