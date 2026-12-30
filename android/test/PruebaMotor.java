package app.raudal.android;

import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.net.URL;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Base64;
import java.util.Random;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** Pruebas del motor con un servidor local. Se ejecutan con node android/crear.js --pruebas */
public final class PruebaMotor {
    static final byte[] DATOS = new byte[12 * 1024 * 1024 + 123];
    static final AtomicLong servido = new AtomicLong();
    static final AtomicInteger juntas = new AtomicInteger(), maximo = new AtomicInteger(), peticiones = new AtomicInteger();
    static volatile String etag = "\"a\"";
    static volatile int limite = 99, freno = 0, cortes = 0;
    static volatile boolean rangos = true, tamano = true;
    static volatile String destino = "";
    static String base;
    static int fallos;

    interface Caso { void probar() throws Exception; }

    static void caso(String nombre, Caso c) {
        etag = "\"a\""; limite = 99; freno = 0; cortes = 0; rangos = true; tamano = true;
        servido.set(0); maximo.set(0); peticiones.set(0);
        try { c.probar(); System.out.println("ok  " + nombre); }
        catch (Throwable x) { fallos++; System.out.println("MAL " + nombre); x.printStackTrace(System.out); }
    }

    static void igual(Object a, Object b) { if (!a.equals(b)) throw new AssertionError(a + " no es " + b); }
    static void cierto(boolean b, String s) { if (!b) throw new AssertionError(s); }

    static File nuevo() throws IOException { File f = File.createTempFile("raudal", ".bin"); f.deleteOnExit(); return f; }
    static Motor motor(Motor.Estado e, int n, File f) { return new Motor(e, n, x -> new RandomAccessFile(f, "rw").getChannel()); }
    static void completo(File f) throws IOException { cierto(Arrays.equals(Files.readAllBytes(f.toPath()), DATOS), "el contenido no coincide"); }

    static byte[] zip(String[] nombres, byte[]... datos) throws IOException {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(o)) {
            for (int i = 0; i < nombres.length; i++) { z.putNextEntry(new java.util.zip.ZipEntry(nombres[i])); z.write(datos[i]); z.closeEntry(); }
        }
        return o.toByteArray();
    }
    static String abrir(byte[] b) throws IOException {
        File f = nuevo();
        Files.write(f.toPath(), b);
        java.util.List<String> l = new java.util.ArrayList<>();
        try (java.nio.channels.FileChannel c = java.nio.channels.FileChannel.open(f.toPath())) {
            new Comprimido(c).sacar(r -> { l.add(r); return new java.io.ByteArrayOutputStream(); }, n -> { }, () -> false);
            return l.toString();
        } catch (Comprimido.Fallo x) { return x.tipo.name(); }
    }

    static String partes(java.util.List<Orden.Ficha<String>> l, Orden.Grupo g, Orden.Criterio c, long ahora) {
        StringBuilder s = new StringBuilder();
        for (Orden.Parte<String> p : Orden.organizar(l, g, c, ahora, new java.util.Locale("es"))) s.append(p.clave).append(p.cosas).append(' ');
        return s.toString();
    }

    public static void main(String[] a) throws Exception {
        new Random(1).nextBytes(DATOS);
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 50);
        s.setExecutor(Executors.newCachedThreadPool(r -> { Thread t = new Thread(r); t.setDaemon(true); return t; }));
        base = "http://127.0.0.1:" + s.getAddress().getPort();
        s.createContext("/r", x -> { x.getResponseHeaders().set("Location", "/f/final.bin"); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/no", x -> { x.sendResponseHeaders(404, -1); x.close(); });
        s.createContext("/pagina", x -> { x.getResponseHeaders().set("Content-Type", "text/html; charset=utf-8"); x.sendResponseHeaders(200, 2); x.getResponseBody().write(new byte[] { 65, 66 }); x.close(); });
        s.createContext("/origen", x -> { byte[] r = String.valueOf(x.getRequestHeaders().getFirst("Referer")).getBytes(); x.sendResponseHeaders(200, r.length); x.getResponseBody().write(r); x.close(); });
        s.createContext("/vacio", x -> { x.sendResponseHeaders(416, -1); x.close(); });
        s.createContext("/web/releases/latest", x -> { x.getResponseHeaders().set("Location", destino); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/f", x -> {
            int n = peticiones.incrementAndGet();
            int j = juntas.incrementAndGet();
            maximo.accumulateAndGet(j, Math::max);
            try {
                if (j > limite) { x.sendResponseHeaders(503, -1); return; }
                String r = x.getRequestHeaders().getFirst("Range"), si = x.getRequestHeaders().getFirst("If-Range");
                int ini = 0, fin = DATOS.length - 1;
                boolean parcial = rangos && r != null && (si == null || si.equals(etag));
                if (parcial) {
                    String[] p = r.substring(6).split("-");
                    ini = Integer.parseInt(p[0]);
                    if (p.length > 1) fin = Integer.parseInt(p[1]);
                    x.getResponseHeaders().set("Content-Range", "bytes " + ini + "-" + fin + "/" + DATOS.length);
                }
                x.getResponseHeaders().set("ETag", etag);
                x.sendResponseHeaders(parcial ? 206 : 200, tamano ? fin - ini + 1 : 0);
                OutputStream o = x.getResponseBody();
                boolean cortar = n <= cortes;
                for (int i = ini, k = 0; i <= fin; i += 16384, k++) {
                    if (cortar && k == 10) return; // sin cerrar bien: el cliente ve un corte
                    int m = Math.min(16384, fin - i + 1);
                    o.write(DATOS, i, m);
                    servido.addAndGet(m);
                    if (freno > 0) { o.flush(); Thread.sleep(freno); }
                }
                o.close();
            } catch (IOException | InterruptedException ignorado) {
            } finally { juntas.decrementAndGet(); x.close(); }
        });
        java.security.KeyPairGenerator kg = java.security.KeyPairGenerator.getInstance("EC");
        kg.initialize(256);
        java.security.KeyPair claves = kg.generateKeyPair();
        String publica = Base64.getEncoder().encodeToString(claves.getPublic().getEncoded());
        String host = base.replace(".", "\\\\.");
        java.util.function.IntFunction<String> reglas = v -> "{\"format\":1,\"version\":" + v + ",\"modules\":[{\"id\":\"p\",\"name\":\"Prueba\",\"rules\":["
            + "{\"match\":\"^" + host + "/ver/(\\\\w+)\",\"page\":\"" + base + "/ficha/{1}\",\"find\":[{\"re\":\"nuevo=\\\"([^\\\"]+)\"},{\"re\":\"" + (v == 1 ? "x" : "") + "cod=\\\"([^\\\"]+)\",\"base64\":true}],\"hosts\":[\"127.0.0.1\"]},"
            + "{\"match\":\"^" + host + "/dir/(\\\\w+)\",\"page\":\"" + base + "/ficha/{1}?k={q:k}\",\"items\":\"<a href=\\\"([^\\\"]+)\\\">([^<]*)<\"}]}]}";
        s.createContext("/ficha", x -> {
            String q = x.getRequestURI().toString(), h;
            if (q.endsWith("/uno")) h = "<a nuevo=\"" + base + "/origen/a.zip?a=1&amp;b=2\">";
            else if (q.endsWith("/cod")) h = "<a cod=\"" + Base64.getEncoder().encodeToString((base + "/f/x.bin").getBytes()) + "\">";
            else if (q.endsWith("/fuera")) h = "<a nuevo=\"https://otro.test/x.zip\">";
            else if (q.endsWith("/web")) h = "<a nuevo=\"" + base + "/pagina/x\">";
            else if (q.endsWith("/tope")) h = "<a nuevo=\"" + base + "/tope/x\">";
            else if (q.endsWith("/c1?k=a%2Bb")) h = "<a href=\"/ver/uno\">Uno &amp; m\u00e1s.zip</a><a href=\"/dir/c2\">Sub</a><a href=\"https://otro.test/x\">no</a>";
            else if (q.endsWith("/c2?k=")) h = "<a href=\"/ver/dos\">dos.zip</a><a href=\"/dir/c1?k=a%2Bb\">vuelta</a>";
            else h = "nada";
            byte[] b = h.getBytes("UTF-8");
            x.getResponseHeaders().set("Content-Type", "text/html"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close();
        });
        s.createContext("/tope", x -> { byte[] b = "<html><head>\n<title>Google Drive - Quota exceeded</title>\n</head></html>".getBytes("UTF-8"); x.getResponseHeaders().set("Content-Type", "text/html"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });
        s.createContext("/modulos", x -> { byte[] b = destino.getBytes("UTF-8"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });
        s.start();

        caso("descarga completa con 8 conexiones", () -> {
            File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/f/a%20b.bin"); freno = 2;
            cierto(motor(e, 8, f).bajar(), "no terminó"); completo(f); igual(e.nombre, "a b.bin"); cierto(maximo.get() >= 6, "solo " + maximo + " conexiones");
        });
        caso("pausa y continúa sin repetir lo descargado", () -> {
            File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/f/x"); freno = 8;
            Motor m = motor(e, 4, f);
            new Thread(() -> { try { while (e.recibido() < DATOS.length / 3) Thread.sleep(10); } catch (InterruptedException x) { } m.parar(); }).start();
            cierto(!m.bajar(), "no se paró"); long tenia = e.recibido(); cierto(tenia < DATOS.length, "ya había terminado");
            Thread.sleep(200); servido.set(0); freno = 1; // sin freno contaría lo que el sistema guarda en memoria y nadie recibe
            cierto(motor(e, 4, f).bajar(), "no terminó"); completo(f);
            cierto(servido.get() < DATOS.length - tenia + 3_000_000, "repitió datos: " + servido); freno = 0;
        });
        caso("no mezcla dos versiones del archivo", () -> {
            File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/f/x"); freno = 8;
            Motor m = motor(e, 4, f);
            new Thread(() -> { try { while (e.recibido() < 2_000_000) Thread.sleep(10); } catch (InterruptedException x) { } m.parar(); }).start();
            m.bajar(); etag = "\"b\""; freno = 0;
            try { motor(e, 4, f).bajar(); throw new AssertionError("no avisó"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.CAMBIADO); }
            igual(e.recibido(), 0L); cierto(motor(e, 4, f).bajar(), "no terminó"); completo(f);
        });
        caso("el archivo cambia a mitad de descarga", () -> {
            File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/f/x"); freno = 6; cortes = 4;
            new Thread(() -> { try { while (e.recibido() < 300_000) Thread.sleep(5); } catch (InterruptedException x) { } etag = "\"c\""; }).start();
            try { motor(e, 4, f).bajar(); throw new AssertionError("no avisó"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.CAMBIADO); }
        });
        caso("servidor sin rangos", () -> { rangos = false; File f = nuevo(); cierto(motor(new Motor.Estado(base + "/f/x"), 8, f).bajar(), "no terminó"); completo(f); igual(peticiones.get(), 1); });
        caso("servidor sin rangos ni tamaño", () -> { rangos = false; tamano = false; File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/f/x"); cierto(motor(e, 8, f).bajar(), "no terminó"); completo(f); igual(e.total, (long) DATOS.length); });
        caso("servidor que solo admite dos conexiones", () -> { limite = 2; freno = 1; File f = nuevo(); cierto(motor(new Motor.Estado(base + "/f/x"), 8, f).bajar(), "no terminó"); completo(f); });
        caso("se recupera de cortes", () -> { cortes = 6; File f = nuevo(); cierto(motor(new Motor.Estado(base + "/f/x"), 4, f).bajar(), "no terminó"); completo(f); });
        caso("sigue redirecciones", () -> { File f = nuevo(); Motor.Estado e = new Motor.Estado(base + "/r"); cierto(motor(e, 4, f).bajar(), "no terminó"); completo(f); igual(e.nombre, "final.bin"); });
        caso("archivo vacío", () -> { File f = nuevo(); cierto(motor(new Motor.Estado(base + "/vacio"), 4, f).bajar(), "no terminó"); igual(f.length(), 0L); });
        caso("avisa de un enlace que no existe", () -> { try { motor(new Motor.Estado(base + "/no"), 4, nuevo()).bajar(); throw new AssertionError("no avisó"); } catch (Motor.Fallo x) { igual(x.codigo, 404); } });
        caso("no guarda una página web como si fuera el archivo", () -> {
            try { motor(new Motor.Estado(base + "/pagina/a.zip"), 4, nuevo()).bajar(); throw new AssertionError("no avisó"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.PAGINA); }
            try { motor(new Motor.Estado(base + "/pagina/5wi3UEUQ"), 4, nuevo()).bajar(); throw new AssertionError("no avisó"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.PAGINA); }
            File f = nuevo(); cierto(motor(new Motor.Estado(base + "/pagina/indice.html"), 4, f).bajar(), "no guardó una página pedida"); igual(f.length(), 2L);
        });
        caso("consulta los datos sin descargar", () -> {
            freno = 5;
            Motor.Estado e = new Motor.Estado(base + "/r");
            motor(e, 8, nuevo()).consultar();
            igual(e.nombre, "final.bin"); igual(e.total, (long) DATOS.length); igual(e.recibido(), 0L); igual(peticiones.get(), 1);
            Thread.sleep(300); cierto(servido.get() < DATOS.length / 2, "descargó " + servido); freno = 0;
            File f = nuevo(); cierto(motor(e, 4, f).bajar(), "no terminó tras consultar"); completo(f);
            rangos = false; tamano = false; e = new Motor.Estado(base + "/f/x"); motor(e, 1, nuevo()).consultar(); igual(e.total, -1L);
            for (Object[] x : new Object[][] { { "/no", Motor.Fallo.Tipo.SERVIDOR, 404 }, { "/pagina/x", Motor.Fallo.Tipo.PAGINA, 200 } })
                try { motor(new Motor.Estado(base + x[0]), 1, nuevo()).consultar(); throw new AssertionError(x[0]); } catch (Motor.Fallo y) { igual(y.tipo, x[1]); igual(y.codigo, x[2]); }
            limite = 0;
            try { motor(new Motor.Estado(base + "/f/x"), 1, nuevo()).consultar(); throw new AssertionError("503"); } catch (Motor.Fallo y) { igual(y.codigo, 503); }
            try { motor(new Motor.Estado("http://127.0.0.1:1/x"), 1, nuevo()).consultar(); throw new AssertionError("sin red"); } catch (Motor.Fallo y) { igual(y.tipo, Motor.Fallo.Tipo.RED); }
        });
        caso("encuentra los archivos de una página", () -> {
            StringBuilder t = new StringBuilder();
            for (Pagina.Archivo z : Pagina.buscar("<img src='/logo.png'><a href=\"/inicio\">x</a><a href=\"b/v%C3%ADdeo 1.mp4#t\">v</a><a href=/bajar.php?id=1&amp;f=manual.pdf>m</a>"
                + "<a href=\"javascript:x()\">j</a><script>{\"u\":\"https:\\/\\/cdn.test\\/curso.zip\"}</script> mira https://e.test/x.7z. <a href=\"/b/v%C3%ADdeo%201.mp4\">otra vez</a>", new URL("https://e.test/p")))
                t.append(z.nombre).append(z.imagen ? "*" : "").append(' ').append(z.url).append('|');
            igual(t.toString(), "vídeo 1.mp4 https://e.test/b/v%C3%ADdeo%201.mp4|manual.pdf https://e.test/bajar.php?id=1&f=manual.pdf|curso.zip https://cdn.test/curso.zip|x.7z https://e.test/x.7z|logo.png* https://e.test/logo.png|");
            igual(Pagina.archivos(base + "/pagina/x").size(), 0);
            try { Pagina.archivos(base + "/no"); throw new AssertionError("404"); } catch (java.io.IOException x) { igual(x.getMessage(), "HTTP 404"); }
        });
        caso("envía la página de origen", () -> {
            Motor.Estado e = new Motor.Estado(base + "/origen/a.zip");
            e.origen = base + "/pagina/x";
            File f = nuevo(); cierto(motor(e, 1, f).bajar(), "no terminó"); igual(f.length(), (long) e.origen.length());
        });
        caso("reconoce la última versión publicada", () -> {
            destino = "https://e.test/r/releases/tag/v0.10.2"; igual(Novedad.ultima(base + "/web"), "0.10.2");
            for (String d : new String[] { "https://e.test/login", "https://e.test/releases/tag/v1.2.3-beta", "https://e.test/releases/tag/v1" }) { destino = d; cierto(Novedad.ultima(base + "/web") == null, d); }
            cierto(Novedad.ultima(base + "/no") == null, "404");
        });
        caso("compara versiones por número", () -> {
            cierto(Novedad.mayor("0.10.0", "0.9.9") && Novedad.mayor("1.0.0", "0.99.0"), "mayores");
            cierto(!Novedad.mayor("0.4.0", "0.4.0") && !Novedad.mayor("0.3.9", "0.4.0") && !Novedad.mayor(null, "0.4.0") && !Novedad.mayor("x", "0.4.0"), "no mayores");
        });
        caso("lee las reglas y la firma publicadas", () -> {
            String deSerie = new String(Files.readAllBytes(new File(a[0]).toPath()), "UTF-8"), sobre = new String(Files.readAllBytes(new File(a[1]).toPath()), "UTF-8");
            destino = sobre;
            File g = nuevo();
            Modulos m = new Modulos(deSerie.replaceFirst("\"version\": *\\d+", "\"version\": 0"), g, base + "/modulos", Modulos.CLAVE);
            cierto(m.actualizar() && m.version() > 0 && !m.actualizar(), "no cambió a las publicadas");
            cierto(new Modulos(deSerie.replaceFirst("\"version\": *\\d+", "\"version\": 0"), g, "", Modulos.CLAVE).version() == m.version(), "no se guardaron");
            igual(m.directa("https://drive.google.com/file/d/0B9P1L--7Wd2vU3VUVlFnbTgtS2c/view?resourcekey=0-ab").url, "https://drive.usercontent.google.com/download?id=0B9P1L--7Wd2vU3VUVlFnbTgtS2c&export=download&confirm=t&resourcekey=0-ab");
            igual(m.directa("https://docs.google.com/document/d/abcdefghij123/edit").url, "https://docs.google.com/document/d/abcdefghij123/export?format=docx");
            igual(m.directa("https://www.dropbox.com/scl/fi/ab1/a.zip?rlkey=k1&st=s1&dl=0").url, "https://www.dropbox.com/scl/fi/ab1/a.zip?rlkey=k1&st=s1&dl=1");
            igual(m.directa("https://demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1?e=ab1").url, "https://demo-my.sharepoint.com/:u:/g/personal/ana_demo/EXyz_-1?e=ab1&download=1");
            cierto(m.directa("https://docs.google.com/document/d/abcdefghij123/export?format=pdf") == null, "enlace ya directo");
            cierto(m.carpeta("https://drive.google.com/drive/folders/abcdefghij123?usp=sharing") && m.directa("https://e.test/a.zip") == null, "carpeta");
            for (String malo : new String[] { sobre.replaceFirst("ediafire", "ediafirx"), sobre.substring(0, 50), "{}", "" }) {
                destino = malo;
                try { m.actualizar(); throw new AssertionError("aceptó unas reglas alteradas"); } catch (java.io.IOException x) { }
            }
        });
        caso("saca el archivo con un módulo", () -> {
            Modulos m = Modulos.uso = new Modulos(reglas.apply(1), new File(nuevo().getPath() + ".m"), base + "/modulos", publica);
            try {
                Motor.Estado e = new Motor.Estado(base + "/ver/uno"); e.origen = "http://otra.test/";
                File f = nuevo(); cierto(motor(e, 1, f).bajar(), "no terminó");
                igual(new String(Files.readAllBytes(f.toPath())), base + "/ficha/uno"); igual(e.url, base + "/ver/uno"); igual(e.nombre, "a.zip");
                for (String n : new String[] { "fuera", "web", "nada" }) // otro servidor, una página o ningún enlace
                    try { motor(new Motor.Estado(base + "/ver/" + n), 1, nuevo()).bajar(); throw new AssertionError(n); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.NEGADO); }
                try { motor(new Motor.Estado(base + "/ver/tope"), 1, nuevo()).bajar(); throw new AssertionError("tope"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.LIMITE); }
                try { motor(new Motor.Estado(base + "/dir/c1"), 1, nuevo()).bajar(); throw new AssertionError("carpeta"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.PAGINA); }
                StringBuilder t = new StringBuilder();
                for (Pagina.Archivo z : Pagina.archivos(base + "/dir/c1?k=a%2Bb")) t.append(z.nombre).append('=').append(z.url.substring(base.length())).append('|');
                igual(t.toString(), "Uno & m\u00e1s.zip=/ver/uno|dos.zip=/ver/dos|");
                // El sitio cambió: el módulo falla, se traen las reglas nuevas y la misma descarga sale.
                java.security.Signature w = java.security.Signature.getInstance("SHA256withECDSA");
                w.initSign(claves.getPrivate()); w.update(reglas.apply(2).getBytes("UTF-8"));
                destino = "{\"modulos\":\"" + reglas.apply(2).replace("\\", "\\\\").replace("\"", "\\\"") + "\",\"firma\":\"" + Base64.getEncoder().encodeToString(w.sign()) + "\"}";
                Modulos.uso = m = new Modulos(reglas.apply(1), new File(nuevo().getPath() + ".m"), base + "/modulos", publica);
                f = nuevo(); cierto(motor(new Motor.Estado(base + "/ver/cod"), 4, f).bajar(), "no terminó"); completo(f); igual(m.version(), 2L);
            } finally { Modulos.uso = null; }
        });
        // El nombre cifrado y su clave son los de un archivo público de transfer.it, tal como los da su API.
        s.createContext("/cs", x -> {
            String id = x.getRequestURI().getQuery().substring(2), q = Pagina.leer(x.getRequestBody()), r;
            String uno = "{\"h\":\"carpeta1\",\"t\":1,\"k\":\"AAAAAAAAAAAAAAAAAAAAAA\",\"a\":\"x\"},{\"h\":\"archivo1\",\"t\":0,\"s\":1906,\"r\":1.5,\"k\":\"BV2bjxLmCCS319I3ERaOZIFR9L8S0T-IyCkEW4O6hDU\",\"a\":\"E8LQqKLGGWbWGsjdG1Gvt5SGLPYcWV1cvWuyhbBE59ojID-zjlENGWSMlqZb1yWgQjqMVelg6PMfMQA6nrkKqg\"}";
            if (id.equals("caducada0000")) r = "[-8]";
            else if (q.contains("\"f\"")) r = "[{\"f\":[" + uno + (id.startsWith("varias") ? ",{\"h\":\"archivo2\",\"t\":0,\"k\":\"no\",\"a\":\"no\"}" : "") + "]}]";
            else r = "[{\"g\":\"" + (id.startsWith("fuera") ? "https://otro.test/x" : base + (q.contains("\"pt\":1") ? "/f/x.bin" : "/no")) + "\"}]";
            byte[] b = r.getBytes("UTF-8"); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close();
        });
        caso("transfer.it con su API", () -> {
            String j = new String(Files.readAllBytes(new File(a[0]).toPath()), "UTF-8").replace("https://g.api.mega.co.nz/cs", base + "/cs").replace("\"mega.nz\"", "\"127.0.0.1\""), t = "https://transfer.it/t/";
            Modulos.uso = new Modulos(j, new File(nuevo().getPath() + ".m"), "", Modulos.CLAVE);
            try {
                Motor.Estado e = new Motor.Estado(t + "una000000000"); File f = nuevo();
                cierto(motor(e, 4, f).bajar(), "no terminó"); completo(f); igual(e.nombre, "README.md");
                f = nuevo(); cierto(motor(new Motor.Estado(t + "varias000000#archivo2"), 4, f).bajar(), "no terminó"); completo(f);
                StringBuilder n = new StringBuilder();
                for (Pagina.Archivo z : Pagina.archivos(t + "varias000000")) n.append(z.nombre).append('=').append(z.url.substring(t.length())).append('|');
                igual(n.toString(), "README.md=varias000000#archivo1|archivo2=varias000000#archivo2|");
                try { motor(new Motor.Estado(t + "varias000000"), 1, nuevo()).bajar(); throw new AssertionError("varias"); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.PAGINA); }
                for (String m : new String[] { "caducada0000", "fuera0000000", "varias000000#noexiste" })
                    try { motor(new Motor.Estado(t + m), 1, nuevo()).bajar(); throw new AssertionError(m); } catch (Motor.Fallo x) { igual(x.tipo, Motor.Fallo.Tipo.NEGADO); }
            } finally { Modulos.uso = null; }
        });
        if (a.length > 2) caso("los sitios de los módulos, de verdad", () -> {
            Modulos.uso = new Modulos(new String(Files.readAllBytes(new File(a[0]).toPath()), "UTF-8"), new File(nuevo().getPath() + ".m"), Modulos.DIRECCION, Modulos.CLAVE);
            for (String u : new String[] { "https://www.mediafire.com/file/ipnyzofjcwri357/test-10mb.bin/file", "https://drive.google.com/file/d/0B9P1L--7Wd2vU3VUVlFnbTgtS2c/view",
                "https://www.dropbox.com/scl/fi/b7fenj0wmhzqx64bj82t1/DrivAerNetPlusPlus_CarDesign_Areas.csv?rlkey=usbunuupxwmx6g49r9r7dh8zk&st=xcmc3gm7&dl=0",
                "https://fbk.sharepoint.com/:u:/s/BENCHMARKS/EVy9uWyQkfNEiRRTF1EvhkgBT_pJJ99hPuiXEVuiSOUNUQ" }) {
                Motor.Estado e = new Motor.Estado(u); File f = nuevo();
                cierto(motor(e, 4, f).bajar(), "no terminó"); System.out.println("    " + e.nombre + " " + f.length() + (e.rangos ? " reanudable" : ""));
            }
            if (a.length > 3) for (Pagina.Archivo z : Pagina.archivos(a[3])) { // los enlaces de transfer.it caducan: se pasa uno
                Motor.Estado e = new Motor.Estado(z.url); File f = nuevo();
                if (z.nombre.endsWith(".c")) { cierto(motor(e, 4, f).bajar(), "no terminó"); System.out.println("    " + e.nombre + " " + f.length() + (e.rangos ? " reanudable" : "")); }
            }
            Modulos.uso = null;
        });
        s.createContext("/entrada", x -> { x.getResponseHeaders().add("Set-Cookie", "paso=ok; path=/; HttpOnly"); x.getResponseHeaders().set("Location", "/conpase"); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/conpase", x -> { boolean si = "paso=ok".equals(x.getRequestHeaders().getFirst("Cookie")); byte[] b = "dentro".getBytes(); x.sendResponseHeaders(si ? 200 : 403, si ? b.length : -1); if (si) x.getResponseBody().write(b); x.close(); });
        caso("conserva las cookies al redirigir", () -> {
            File f = nuevo(); cierto(motor(new Motor.Estado(base + "/entrada"), 1, f).bajar(), "no terminó");
            igual(new String(Files.readAllBytes(f.toPath())), "dentro");
        });
        s.createContext("/robot", x -> { x.getResponseHeaders().add("Cf-Mitigated", "challenge"); x.sendResponseHeaders(403, -1); x.close(); });
        caso("reconoce que el sitio pide una comprobación", () -> {
            Motor.Fallo.Tipo baja = null, lee = null;
            try { motor(new Motor.Estado(base + "/robot"), 4, nuevo()).bajar(); } catch (Motor.Fallo x) { baja = x.tipo; }
            try { Pagina.leer(base + "/robot"); } catch (Motor.Fallo x) { lee = x.tipo; }
            igual(baja, Motor.Fallo.Tipo.COMPROBAR); igual(lee, Motor.Fallo.Tipo.COMPROBAR);
        });
        caso("nombres seguros", () -> {
            URL u = new URL("https://e.test/dir/v%C3%ADdeo+1.mp4");
            igual(Motor.nombre(null, u), "vídeo+1.mp4");
            igual(Motor.nombre("attachment; filename=\"../../malo.apk\"", u), "malo.apk");
            igual(Motor.nombre("attachment; filename=x; filename*=UTF-8''a%C3%B1o.pdf", u), "año.pdf");
            igual(Motor.nombre("attachment; filename=\"..\"", u), "descarga");
            cierto(Motor.nombre("attachment; filename=\"" + "a".repeat(300) + ".zip\"", u).length() == 120, "largo");
        });
        caso("abre un ZIP con carpetas y acentos", () -> {
            File f = nuevo();
            Files.write(f.toPath(), zip(new String[] { "juego/uno.bin", "juego/ñ/日本.txt", "juego/vacío" }, DATOS, "hola".getBytes(), new byte[0]));
            java.util.Map<String, java.io.ByteArrayOutputStream> m = new java.util.TreeMap<>();
            int[] fin = { 0 };
            try (java.nio.channels.FileChannel c = java.nio.channels.FileChannel.open(f.toPath())) {
                Comprimido z = new Comprimido(c);
                igual(z.carpetaComun(), "juego");
                cierto(z.sacar(r -> { java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); m.put(r, o); return o; }, n -> fin[0] = n, () -> false), "cancelado");
                cierto(!z.sacar(r -> new java.io.ByteArrayOutputStream(), n -> { }, () -> true), "no se canceló");
            }
            igual(m.keySet().toString(), "[uno.bin, vacío, ñ/日本.txt]");
            cierto(Arrays.equals(m.get("uno.bin").toByteArray(), DATOS), "contenido");
            igual(m.get("ñ/日本.txt").toString("UTF-8"), "hola");
            igual(fin[0], 100);
        });
        caso("abre un ZIP con contraseña", () -> { // hechos con WinRAR: AES y cifrado clásico
            String[][] l = {
                { "clave 1", "UEsDBBQACQBjAFBlnl0TPrGAJQAAABQAAAAKAB8AaG9sYSCkLnR4dAGZBwABAEFFAwgAdXAQAAEY8nUpaG9sYSDDsS50eHQIHsXSNWxiFXBi3JILshNEbVRWprgDugOV74xbrtQYUzCwAuD8UEsHCBM+sYAlAAAAFAAAAFBLAQIfABQACQBjAFBlnl0TPrGAJQAAABQAAAAKAEMAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BAZkHAAEAQUUDCAB1cBAAARjydSlob2xhIMOxLnR4dFBLBQYAAAAAAQABAHsAAAB8AAAAAAA=" },
                { "cláve ñ1", "UEsDBBQACQBjAFBlnl0TPrGAJQAAABQAAAAKAB8AaG9sYSCkLnR4dAGZBwABAEFFAwgAdXAQAAEY8nUpaG9sYSDDsS50eHQW8MzwUzz1jsCv8fzGaXMcJrxNLe/xF1rf3vIUTHS4NVw2KY08UEsHCBM+sYAlAAAAFAAAAFBLAQIfABQACQBjAFBlnl0TPrGAJQAAABQAAAAKAEMAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BAZkHAAEAQUUDCAB1cBAAARjydSlob2xhIMOxLnR4dFBLBQYAAAAAAQABAHsAAAB8AAAAAAA=" },
                { "clave1", "UEsDBBQACQAIAFBlnl0TPrGAFQAAABQAAAAKABQAaG9sYSCkLnR4dHVwEAABGPJ1KWhvbGEgw7EudHh0IhJLfc4UrV/kwgoVcT3PnumXBXClUEsHCBM+sYAVAAAAFAAAAFBLAQIfABQACQAIAFBlnl0TPrGAFQAAABQAAAAKADgAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BdXAQAAEY8nUpaG9sYSDDsS50eHRQSwUGAAAAAAEAAQBwAAAAYQAAAAAA" },
                { "cláve ñ1", "UEsDBBQACQAIAFBlnl0TPrGAFQAAABQAAAAKABQAaG9sYSCkLnR4dHVwEAABGPJ1KWhvbGEgw7EudHh08j4+017NPhBCadouzXKdq71jB+seUEsHCBM+sYAVAAAAFAAAAFBLAQIfABQACQAIAFBlnl0TPrGAFQAAABQAAAAKADgAAAAAAAAAIAAAAAAAAABob2xhIKQudHh0CgAgAAAAAAABABgArk1m21KY3QGuTWbbUpjdAQYoZttSmN0BdXAQAAEY8nUpaG9sYSDDsS50eHRQSwUGAAAAAAEAAQBwAAAAYQAAAAAA" } };
            for (String[] p : l) {
                byte[] b = java.util.Base64.getDecoder().decode(p[1]);
                igual(abrir(b), "CLAVE");
                File f = nuevo();
                Files.write(f.toPath(), b);
                try (java.nio.channels.FileChannel c = java.nio.channels.FileChannel.open(f.toPath())) {
                    Comprimido z = new Comprimido(c);
                    cierto(z.cifrado() && !z.clave("mala") && !z.clave(""), "contraseña mala");
                    cierto(z.clave(p[0]), "contraseña buena");
                    java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
                    cierto(z.sacar(r -> o, n -> { }, () -> false), "cancelado");
                    igual(o.toString("UTF-8"), "hola hola hola hola\n");
                }
            }
        });
        caso("rechaza un ZIP dañado, con contraseña o peligroso", () -> {
            byte[] b = zip(new String[] { "a.bin" }, DATOS);
            igual(abrir(Arrays.copyOf(b, 5000)), "DANADO");
            igual(abrir(new byte[0]), "DANADO");
            byte[] mal = b.clone(); mal[600000] ^= 1;
            igual(abrir(mal), "DANADO");
            int i = b.length - 22 - 46 - 5; // la entrada del índice
            byte[] clave = b.clone(); clave[i + 8] |= 1;
            igual(abrir(clave), "CLAVE");
            byte[] otro = b.clone(); otro[i + 10] = 14;
            igual(abrir(otro), "FORMATO");
            byte[] miente = b.clone(); miente[i + 26] = 1;
            igual(abrir(miente), "DANADO");
            igual(abrir(zip(new String[] { "a", "../fuera" }, DATOS, DATOS)), "PELIGRO");
            igual(abrir(zip(new String[] { "a\\..\\..\\fuera" }, DATOS)), "PELIGRO");
            igual(abrir(zip(new String[] { "/abs/C:x.", "b" }, DATOS, DATOS)), "[abs/C_x, b]");
        });
        caso("ordena y agrupa la lista", () -> {
            java.util.Calendar c = java.util.Calendar.getInstance();
            c.set(2026, 11, 30, 9, 0, 0);
            long hoy = c.getTimeInMillis(), dia = 86400000L;
            java.util.List<Orden.Ficha<String>> l = Arrays.asList(
                new Orden.Ficha<>("a", "parte 10.rar", "https://www.uno.com/x?a b=|", "COLA", 10, hoy),
                new Orden.Ficha<>("b", "Ártico.mp4", "https://dos.org/x", "LISTA", -1, hoy - dia),
                new Orden.Ficha<>("c", "parte 2.rar", "https://uno.com/y", "CURSO", 30, hoy - 5 * dia),
                new Orden.Ficha<>("d", "sin", "nada", "LISTA", 20, 0));
            igual(partes(l, Orden.Grupo.ESTADO, Orden.Criterio.RECIENTES, hoy), "CURSO[c] COLA[a] LISTA[b, d] ");
            igual(partes(l, Orden.Grupo.TIPO, Orden.Criterio.NOMBRE, hoy), "VIDEO[b] COMPRIMIDO[c, a] OTRO[d] ");
            igual(partes(l, Orden.Grupo.FECHA, Orden.Criterio.RECIENTES, hoy), "HOY[a] AYER[b] SEMANA[c] SIN_FECHA[d] ");
            igual(partes(l, Orden.Grupo.FECHA, Orden.Criterio.ANTIGUAS, hoy), "SEMANA[c] AYER[b] HOY[a] SIN_FECHA[d] ");
            igual(partes(l, Orden.Grupo.SITIO, Orden.Criterio.RECIENTES, hoy), "dos.org[b] uno.com[a, c] [d] ");
            igual(partes(l, Orden.Grupo.NINGUNO, Orden.Criterio.TAMANO, hoy), "null[c, d, a, b] ");
            igual(Orden.fecha(hoy - 29 * dia, hoy) + Orden.fecha(hoy - 40 * dia, hoy), "MESANTES");
        });
        System.out.println(fallos == 0 ? "Todo correcto" : fallos + " fallos");
        System.exit(fallos == 0 ? 0 : 1);
    }
}
