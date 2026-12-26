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

    public static void main(String[] a) throws Exception {
        new Random(1).nextBytes(DATOS);
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 50);
        s.setExecutor(Executors.newCachedThreadPool(r -> { Thread t = new Thread(r); t.setDaemon(true); return t; }));
        base = "http://127.0.0.1:" + s.getAddress().getPort();
        s.createContext("/r", x -> { x.getResponseHeaders().set("Location", "/f/final.bin"); x.sendResponseHeaders(302, -1); x.close(); });
        s.createContext("/no", x -> { x.sendResponseHeaders(404, -1); x.close(); });
        s.createContext("/pagina", x -> { x.getResponseHeaders().set("Content-Type", "text/html; charset=utf-8"); x.sendResponseHeaders(200, 2); x.getResponseBody().write(new byte[] { 65, 66 }); x.close(); });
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
            File f = nuevo(); cierto(motor(new Motor.Estado(base + "/pagina/indice.html"), 4, f).bajar(), "no guardó una página pedida"); igual(f.length(), 2L);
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
        caso("nombres seguros", () -> {
            URL u = new URL("https://e.test/dir/v%C3%ADdeo+1.mp4");
            igual(Motor.nombre(null, u), "vídeo+1.mp4");
            igual(Motor.nombre("attachment; filename=\"../../malo.apk\"", u), "malo.apk");
            igual(Motor.nombre("attachment; filename=x; filename*=UTF-8''a%C3%B1o.pdf", u), "año.pdf");
            igual(Motor.nombre("attachment; filename=\"..\"", u), "descarga");
            cierto(Motor.nombre("attachment; filename=\"" + "a".repeat(300) + ".zip\"", u).length() == 120, "largo");
        });
        System.out.println(fallos == 0 ? "Todo correcto" : fallos + " fallos");
        System.exit(fallos == 0 ? 0 : 1);
    }
}
