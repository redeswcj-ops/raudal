package app.raudal.android;

import java.net.URI;
import java.text.Collator;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/** Ordena la lista y la reparte en grupos, igual que public/orden.js en el PC. No usa clases de Android para poder probarla en Java. */
final class Orden {
    enum Grupo { ESTADO, TIPO, FECHA, SITIO, NINGUNO }
    enum Criterio { RECIENTES, ANTIGUAS, NOMBRE, TAMANO }
    /** Claves de los grupos, en el orden en que se ven. La pantalla les pone el texto; en SITIO la clave es el propio sitio. */
    static final List<String> ESTADOS = Arrays.asList("CURSO", "COLA", "PAUSA", "ERROR", "LISTA");
    static final List<String> TIPOS = Arrays.asList("VIDEO", "MUSICA", "IMAGEN", "DOCUMENTO", "COMPRIMIDO", "PROGRAMA", "OTRO");
    static final List<String> FECHAS = Arrays.asList("HOY", "AYER", "SEMANA", "MES", "ANTES", "SIN_FECHA");
    static final String SIN_SITIO = "";
    // Los mismos que CATEGORIES en src/util.js
    static final String[] EXTENSIONES = {
        "mp4 mkv avi mov webm wmv flv m4v ts mpg mpeg 3gp",
        "mp3 flac wav aac ogg m4a wma opus",
        "jpg jpeg png gif webp svg bmp tif tiff heic avif psd",
        "pdf doc docx xls xlsx ppt pptx txt csv odt ods epub rtf",
        "zip rar 7z tar gz bz2 xz zst iso img",
        "exe msi apk dmg pkg deb rpm appimage msix",
    };

    static final class Ficha<T> {
        final T cosa; final String nombre, url, estado; final long total, creada;
        /** @param total bytes, o negativo si no se sabe. @param creada milisegundos, o 0 si no se sabe */
        Ficha(T cosa, String nombre, String url, String estado, long total, long creada) { this.cosa = cosa; this.nombre = nombre; this.url = url; this.estado = estado; this.total = total; this.creada = creada; }
    }
    static final class Parte<T> {
        final String clave; final List<T> cosas = new ArrayList<>();
        Parte(String clave) { this.clave = clave; }
    }

    /** @param lista con lo más reciente primero. Sin grupos devuelve una sola parte, de clave null. */
    static <T> List<Parte<T>> organizar(List<Ficha<T>> lista, Grupo grupo, Criterio criterio, long ahora, Locale idioma) {
        List<Ficha<T>> l = new ArrayList<>(lista);
        if (criterio == Criterio.ANTIGUAS) Collections.reverse(l);
        else if (criterio == Criterio.NOMBRE) l.sort((a, b) -> porNombre(a.nombre, b.nombre, idioma));
        else if (criterio == Criterio.TAMANO) l.sort((a, b) -> Long.compare(b.total, a.total));
        List<Parte<T>> r = new ArrayList<>();
        if (grupo == Grupo.NINGUNO) {
            Parte<T> p = new Parte<>(null);
            for (Ficha<T> f : l) p.cosas.add(f.cosa);
            r.add(p);
            return r;
        }
        Map<String, Parte<T>> hay = new TreeMap<>();
        for (Ficha<T> f : l) hay.computeIfAbsent(clave(f, grupo, ahora), Parte::new).cosas.add(f.cosa);
        List<String> claves = new ArrayList<>(grupo == Grupo.ESTADO ? ESTADOS : grupo == Grupo.TIPO ? TIPOS : grupo == Grupo.FECHA ? FECHAS : hay.keySet());
        if (grupo == Grupo.SITIO && claves.remove(SIN_SITIO)) claves.add(SIN_SITIO);
        if (grupo == Grupo.FECHA && criterio == Criterio.ANTIGUAS) Collections.reverse(claves.subList(0, claves.size() - 1)); // «Sin fecha» sigue al final
        for (String c : claves) if (hay.containsKey(c)) r.add(hay.get(c));
        return r;
    }

    private static String clave(Ficha<?> f, Grupo grupo, long ahora) {
        return grupo == Grupo.ESTADO ? f.estado : grupo == Grupo.TIPO ? tipo(f.nombre) : grupo == Grupo.FECHA ? fecha(f.creada, ahora) : sitio(f.url);
    }

    static String tipo(String nombre) {
        String ext = nombre.substring(nombre.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        for (int i = 0; i < EXTENSIONES.length; i++) if (Arrays.asList(EXTENSIONES[i].split(" ")).contains(ext)) return TIPOS.get(i);
        return "OTRO";
    }

    static String fecha(long creada, long ahora) {
        if (creada <= 0) return "SIN_FECHA";
        int[] dias = { 0, 1, 6, 29 };
        for (int i = 0; i < dias.length; i++) {
            Calendar c = Calendar.getInstance();
            c.setTimeInMillis(ahora);
            c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
            c.add(Calendar.DAY_OF_MONTH, -dias[i]); // así cuenta bien los días de 23 y 25 horas
            if (creada >= c.getTimeInMillis()) return FECHAS.get(i);
        }
        return "ANTES";
    }

    static String sitio(String url) {
        try {
            String h = new URI(url.split("[?#]", 2)[0].replace(" ", "%20")).getHost();
            return h == null ? SIN_SITIO : h.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
        } catch (Exception x) { return SIN_SITIO; }
    }

    /** Sin distinguir mayúsculas ni tildes, y con «parte 2» antes que «parte 10». */
    static int porNombre(String a, String b, Locale idioma) {
        Collator c = Collator.getInstance(idioma);
        c.setStrength(Collator.PRIMARY);
        String[] x = trozos(a), y = trozos(b);
        for (int i = 0; i < Math.min(x.length, y.length); i++) {
            boolean num = numero(x[i]) && numero(y[i]);
            int r = num ? new java.math.BigInteger(x[i]).compareTo(new java.math.BigInteger(y[i])) : c.compare(x[i], y[i]);
            if (r != 0) return r;
        }
        return Integer.compare(x.length, y.length);
    }
    private static String[] trozos(String s) { return s.split("(?<=[0-9])(?=[^0-9])|(?<=[^0-9])(?=[0-9])"); }
    private static boolean numero(String s) { return !s.isEmpty() && s.charAt(0) >= '0' && s.charAt(0) <= '9'; }

    private Orden() { }
}
