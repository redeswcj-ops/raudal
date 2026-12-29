package app.raudal.android;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import java.util.zip.CRC32;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/** Lector de archivos ZIP. No usa nada de Android para poder probarlo en el ordenador. */
final class Comprimido {
    static final class Fallo extends IOException {
        enum Tipo { CLAVE, DANADO, PELIGRO, FORMATO, ESPACIO, DISCO }
        final Tipo tipo;
        Fallo(Tipo t) { super(t.name()); tipo = t; }
    }

    static final class Archivo {
        /** Ruta ya limpia, separada por «/». */
        String ruta;
        long tamano, comprimido, crc, inicio;
        int metodo;
    }

    /** Crea el archivo de esa ruta. */
    interface Destino { OutputStream crear(String ruta) throws IOException; }

    final List<Archivo> archivos = new ArrayList<>();
    long total;
    private final FileChannel c;

    static boolean es(String nombre) { return nombre != null && nombre.toLowerCase(Locale.ROOT).endsWith(".zip"); }

    Comprimido(FileChannel c) throws IOException {
        this.c = c;
        long largo = c.size();
        ByteBuffer cola = leer(Math.max(0, largo - 65557), (int) Math.min(largo, 65557));
        int p = cola.limit() - 22;
        while (p >= 0 && !(cola.getInt(p) == 0x06054b50 && p + 22 + corto(cola, p + 20) <= cola.limit())) p--;
        if (p < 0) throw new Fallo(Fallo.Tipo.DANADO);
        long fin = largo - cola.limit() + p, n = corto(cola, p + 10), tam = largo(cola, p + 12), indice = largo(cola, p + 16);
        if (corto(cola, p + 4) != 0 && corto(cola, p + 4) != 0xffff) throw new Fallo(Fallo.Tipo.FORMATO); // repartido en varios discos
        if ((n == 0xffff || tam == 0xffffffffL || indice == 0xffffffffL) && fin >= 20) {
            ByteBuffer l = leer(fin - 20, 20);
            if (l.getInt(0) == 0x07064b50) {
                fin = l.getLong(8);
                ByteBuffer z = leer(fin, 56);
                if (z.getInt(0) != 0x06064b50) throw new Fallo(Fallo.Tipo.DANADO);
                n = z.getLong(32); tam = z.getLong(40); indice = z.getLong(48);
            }
        }
        long base = fin - tam - indice; // lo que haya delante, como en un autoextraíble
        if (tam < 0 || tam > 64 << 20 || n < 0 || n > tam / 46 || base < 0) throw new Fallo(Fallo.Tipo.DANADO);
        ByteBuffer d = leer(fin - tam, (int) tam);
        int q = 0;
        for (long i = 0; i < n; i++) {
            if (q + 46 > d.limit() || d.getInt(q) != 0x02014b50) throw new Fallo(Fallo.Tipo.DANADO);
            int marcas = corto(d, q + 8), ln = corto(d, q + 28), le = corto(d, q + 30), lc = corto(d, q + 32), sigue = q + 46 + ln + le + lc;
            if (sigue > d.limit()) throw new Fallo(Fallo.Tipo.DANADO);
            Archivo a = new Archivo();
            a.metodo = corto(d, q + 10);
            a.crc = largo(d, q + 16);
            a.comprimido = largo(d, q + 20);
            a.tamano = largo(d, q + 24);
            a.inicio = largo(d, q + 42);
            byte[] nombre = new byte[ln];
            for (int j = 0; j < ln; j++) nombre[j] = d.get(q + 46 + j);
            for (int e = q + 46 + ln; e + 4 <= q + 46 + ln + le; ) {
                int id = corto(d, e), t = corto(d, e + 2), v = e + 4, hasta = Math.min(v + t, q + 46 + ln + le);
                if (id == 1) { // tamaños de 64 bits, solo los que no caben arriba
                    if (a.tamano == 0xffffffffL && v + 8 <= hasta) { a.tamano = d.getLong(v); v += 8; }
                    if (a.comprimido == 0xffffffffL && v + 8 <= hasta) { a.comprimido = d.getLong(v); v += 8; }
                    if (a.inicio == 0xffffffffL && v + 8 <= hasta) a.inicio = d.getLong(v);
                }
                e += 4 + t;
            }
            boolean enlace = (d.getInt(q + 38) >>> 16 & 0xf000) == 0xa000;
            q = sigue;
            if ((marcas & 1) != 0) throw new Fallo(Fallo.Tipo.CLAVE);
            String s = texto(nombre, (marcas & 0x800) != 0);
            if (s.endsWith("/") || s.endsWith("\\") || enlace) { limpia(s); continue; }
            if (a.metodo != 0 && a.metodo != 8) throw new Fallo(Fallo.Tipo.FORMATO);
            a.inicio += base;
            if (a.tamano < 0 || a.comprimido < 0 || a.inicio < 0 || a.inicio > largo) throw new Fallo(Fallo.Tipo.DANADO);
            a.ruta = limpia(s);
            if (a.ruta.isEmpty()) throw new Fallo(Fallo.Tipo.DANADO);
            if ((total += a.tamano) < 0) throw new Fallo(Fallo.Tipo.DANADO);
            archivos.add(a);
        }
        if (archivos.isEmpty()) throw new Fallo(Fallo.Tipo.DANADO);
    }

    /** Si todo está dentro de una misma carpeta, su nombre; se quita de las rutas. */
    String carpetaComun() {
        String una = null;
        for (Archivo a : archivos) {
            int i = a.ruta.indexOf('/');
            if (i < 0 || (una != null && !una.equals(a.ruta.substring(0, i)))) return null;
            una = a.ruta.substring(0, i);
        }
        for (Archivo a : archivos) a.ruta = a.ruta.substring(una.length() + 1);
        return una;
    }

    /** Escribe todos los archivos. Devuelve false si se canceló. */
    boolean sacar(Destino destino, IntConsumer avance, BooleanSupplier parar) throws IOException {
        long hecho = 0;
        byte[] entra = new byte[1 << 16], sale = new byte[1 << 17];
        for (Archivo a : archivos) {
            if (parar.getAsBoolean()) return false;
            ByteBuffer l = leer(a.inicio, 30);
            if (l.getInt(0) != 0x04034b50) throw new Fallo(Fallo.Tipo.DANADO);
            long pos = a.inicio + 30 + corto(l, 26) + corto(l, 28), queda = a.comprimido, escrito = 0;
            CRC32 suma = new CRC32();
            Inflater z = a.metodo == 8 ? new Inflater(true) : null;
            try (OutputStream o = destino.crear(a.ruta)) {
                while (z == null ? queda > 0 : !z.finished()) {
                    if (parar.getAsBoolean()) return false;
                    int n;
                    byte[] b = sale;
                    if (z == null || z.needsInput()) {
                        int m = (int) Math.min(queda, entra.length);
                        if (m == 0) throw new Fallo(Fallo.Tipo.DANADO);
                        leer(pos, ByteBuffer.wrap(entra, 0, m));
                        pos += m; queda -= m;
                        if (z != null) z.setInput(entra, 0, m);
                        n = m; b = entra;
                    } else n = 0;
                    if (z != null) {
                        b = sale;
                        n = z.inflate(sale);
                        if (n == 0 && z.needsDictionary()) throw new Fallo(Fallo.Tipo.DANADO);
                    }
                    if ((escrito += n) > a.tamano) throw new Fallo(Fallo.Tipo.DANADO); // ocupa más de lo que dice
                    suma.update(b, 0, n);
                    o.write(b, 0, n);
                    hecho += n;
                    avance.accept(total == 0 ? 100 : (int) (hecho * 100 / total));
                }
            } catch (DataFormatException x) {
                throw new Fallo(Fallo.Tipo.DANADO);
            } finally { if (z != null) z.end(); }
            if (escrito != a.tamano || suma.getValue() != a.crc) throw new Fallo(Fallo.Tipo.DANADO);
        }
        return true;
    }

    /** Ninguna ruta puede salir de la carpeta de destino. */
    private static String limpia(String s) throws Fallo {
        StringBuilder r = new StringBuilder();
        for (String p : s.split("[/\\\\]")) {
            if (p.equals("..")) throw new Fallo(Fallo.Tipo.PELIGRO);
            p = p.replaceAll("[\\x00-\\x1f\\x7f<>:\"|?*]", "_").replaceAll("[. ]+$", "").trim();
            if (p.isEmpty()) continue;
            if (p.length() > 120) { // se conserva la extensión
                int i = p.lastIndexOf('.');
                String ext = i > 0 && p.length() - i <= 12 ? p.substring(i) : "";
                p = p.substring(0, 120 - ext.length()) + ext;
            }
            if (r.length() > 0) r.append('/');
            r.append(p);
        }
        return r.toString();
    }

    private static String texto(byte[] b, boolean utf8) {
        try { return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(b)).toString(); }
        catch (CharacterCodingException x) {
            return new String(b, utf8 ? StandardCharsets.UTF_8 : Charset.isSupported("IBM437") ? Charset.forName("IBM437") : StandardCharsets.ISO_8859_1);
        }
    }

    private static int corto(ByteBuffer b, int i) { return b.getShort(i) & 0xffff; }
    private static long largo(ByteBuffer b, int i) { return b.getInt(i) & 0xffffffffL; }
    private ByteBuffer leer(long pos, int n) throws IOException {
        ByteBuffer b = ByteBuffer.allocate(n).order(ByteOrder.LITTLE_ENDIAN);
        leer(pos, b);
        b.flip();
        return b;
    }
    private void leer(long pos, ByteBuffer b) throws IOException {
        if (pos < 0) throw new Fallo(Fallo.Tipo.DANADO);
        while (b.hasRemaining()) {
            int n = c.read(b, pos);
            if (n < 0) throw new Fallo(Fallo.Tipo.DANADO);
            pos += n;
        }
    }
}
