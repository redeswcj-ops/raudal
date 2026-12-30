package app.raudal.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.MediaStore;
import android.util.AtomicFile;
import android.util.Log;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** La lista de descargas. Todos los cambios pasan por el hilo "orden". */
final class Gestor {
    enum Fase { COLA, BAJANDO, PAUSADA, ERROR, LISTA }
    enum Zip { NADA, OFRECER, ESPERA, ABRIENDO, HECHO, ERROR }
    static final int PREGUNTAR = 0, SIEMPRE = 1, NUNCA = 2;

    static final class Descarga {
        int id;
        Motor.Estado estado;
        volatile Fase fase = Fase.COLA;
        volatile String uri = "";
        volatile String error = "";
        volatile int codigo;
        volatile long velocidad;
        volatile Motor motor;
        volatile boolean quitada;
        long antes, cuando, creada; // creada: cuándo se añadió, 0 en las de versiones anteriores
        int reintentos;
        // Descompresión de un ZIP ya descargado
        volatile Zip zip = Zip.NADA;
        volatile int avance;
        volatile Comprimido.Fallo.Tipo fallo;
        volatile String carpeta = "", unico = "";
        volatile boolean parar, borrado;
        volatile String clave; // la que se acaba de escribir: nunca pasa a la lista guardada
        volatile boolean recordar, claveMala;
        boolean pideClave() { return zip == Zip.ERROR && fallo == Comprimido.Fallo.Tipo.CLAVE; }
        boolean esZip() { return fase == Fase.LISTA && Comprimido.es(estado.nombre); }
    }

    private static Gestor unico;
    static synchronized Gestor de(Context c) {
        if (unico == null) unico = new Gestor(c.getApplicationContext());
        return unico;
    }

    private final Context ctx;
    private final SharedPreferences ajustes;
    private volatile boolean buscando;
    final Claves claves;
    private final AtomicFile archivo;
    private final ConnectivityManager redes;
    private final ScheduledExecutorService orden = Executors.newSingleThreadScheduledExecutor(r -> new Thread(r, "orden"));
    private final List<Descarga> lista = new ArrayList<>(); // cerrojo: la propia lista
    private int ultimo;
    private Network usada; // la red con la que se abrieron las conexiones en curso
    volatile Runnable alVaciar; // lo pone el servicio

    private Gestor(Context c) {
        ctx = c;
        ajustes = c.getSharedPreferences("ajustes", Context.MODE_PRIVATE);
        claves = new Claves(ajustes);
        archivo = new AtomicFile(new File(c.getFilesDir(), "descargas.json"));
        redes = c.getSystemService(ConnectivityManager.class);
        NotificationManager n = c.getSystemService(NotificationManager.class);
        n.createNotificationChannel(new NotificationChannel("curso", c.getString(R.string.canal_curso), NotificationManager.IMPORTANCE_LOW));
        n.createNotificationChannel(new NotificationChannel("fin", c.getString(R.string.canal_fin), NotificationManager.IMPORTANCE_DEFAULT));
        try (java.io.InputStream e = c.getResources().openRawResource(R.raw.modulos)) {
            Modulos.uso = new Modulos(Pagina.leer(e), new File(c.getFilesDir(), "modulos.json"), Modulos.DIRECCION, Modulos.CLAVE);
            Modulos.uso.seActualiza = avisaNovedades();
        } catch (IOException x) { Log.w("Raudal", "Sin módulos", x); }
        cargar();
        redes.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
            @Override public void onCapabilitiesChanged(Network r, NetworkCapabilities k) { orden.execute(Gestor.this::planificar); }
            @Override public void onLost(Network r) { orden.execute(Gestor.this::planificar); }
        });
        orden.scheduleWithFixedDelay(this::latido, 1, 1, TimeUnit.SECONDS);
    }

    int conexiones() { return ajustes.getInt("conexiones", 8); }
    int simultaneas() { return ajustes.getInt("simultaneas", 3); }
    boolean soloWifi() { return ajustes.getBoolean("soloWifi", false); }
    boolean avisaNovedades() { return ajustes.getBoolean("novedades", true); }
    String novedad() { return avisaNovedades() ? ajustes.getString("ultima", null) : null; }

    /** Mira si hay una versión nueva, como mucho cada 6 horas. Sin conexión lo intenta la próxima vez que se abra la app. */
    void buscarNovedad() {
        long ahora = System.currentTimeMillis();
        if (!avisaNovedades() || buscando || Math.abs(ahora - ajustes.getLong("buscada", 0)) < 6 * 3600_000L) return;
        buscando = true;
        new Thread(() -> {
            try {
                String v = Novedad.ultima(Novedad.SITIO);
                if (v != null) ajustes.edit().putString("ultima", v).putLong("buscada", ahora).apply();
                if (Modulos.uso != null) Modulos.uso.actualizar();
            } catch (java.io.IOException x) { // se intenta más tarde
            } finally { buscando = false; }
        }, "novedad").start();
    }

    int descomprimir() { return ajustes.getInt("descomprimir", PREGUNTAR); }
    Orden.Grupo grupo() { return Orden.Grupo.values()[ajustes.getInt("grupo", 0)]; }
    Orden.Criterio criterio() { return Orden.Criterio.values()[ajustes.getInt("criterio", 0)]; }
    void organizar(Orden.Grupo g, Orden.Criterio c) { ajustes.edit().putInt("grupo", g.ordinal()).putInt("criterio", c.ordinal()).apply(); }
    /** Grupos que se ven solo por su título. */
    java.util.Set<String> plegados() { return new java.util.HashSet<>(ajustes.getStringSet("plegados", java.util.Collections.emptySet())); }
    void plegar(String clave) { java.util.Set<String> p = plegados(); if (!p.remove(clave)) p.add(clave); ajustes.edit().putStringSet("plegados", p).apply(); }
    boolean borraZip() { return ajustes.getBoolean("borrarZip", false); }
    boolean capturaCopiado() { return ajustes.getBoolean("copiado", false); }
    /** true la primera vez que se ve algo copiado; así cada enlace se ofrece una sola vez. */
    boolean copiadoNuevo(long cuando) {
        if (ajustes.getLong("copiadoVisto", 0) == cuando) return false;
        ajustes.edit().putLong("copiadoVisto", cuando).apply();
        return true;
    }

    void ajustar(int conexiones, int simultaneas, boolean soloWifi, boolean novedades, boolean copiado, int descomprimir, boolean borrarZip) {
        ajustes.edit().putInt("conexiones", conexiones).putInt("simultaneas", simultaneas).putBoolean("soloWifi", soloWifi).putBoolean("novedades", novedades).putBoolean("copiado", copiado)
            .putInt("descomprimir", descomprimir).putBoolean("borrarZip", borrarZip).apply();
        if (Modulos.uso != null) Modulos.uso.seActualiza = novedades;
        orden.execute(this::planificar);
    }

    List<Descarga> lista() { synchronized (lista) { return new ArrayList<>(lista); } }

    int pendientes() {
        int n = 0;
        for (Descarga d : lista()) if (d.fase == Fase.COLA || d.fase == Fase.BAJANDO || enZip(d)) n++;
        return n;
    }

    private static boolean enZip(Descarga d) { return d.zip == Zip.ESPERA || d.zip == Zip.ABRIENDO; }
    boolean abriendo() { for (Descarga d : lista()) if (enZip(d)) return true; return false; }

    boolean hayRed() {
        Network r = redes.getActiveNetwork();
        NetworkCapabilities k = r == null ? null : redes.getNetworkCapabilities(r);
        return k != null && k.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            && !(soloWifi() && k.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR));
    }

    // Órdenes de la pantalla. Se llaman con la app a la vista, así que el servicio puede arrancar.
    Descarga anadir(String url, String origen) {
        Motor.Estado e = new Motor.Estado(url);
        e.origen = origen;
        return anadir(e);
    }

    Descarga anadir(Motor.Estado e) {
        Descarga d = new Descarga();
        d.creada = System.currentTimeMillis();
        d.estado = e;
        synchronized (lista) { d.id = ++ultimo; lista.add(0, d); }
        arrancar();
        orden.execute(() -> { guardar(); planificar(); });
        return d;
    }

    void reanudar(Descarga d) {
        if (d.fase != Fase.PAUSADA && d.fase != Fase.ERROR) return;
        d.fase = Fase.COLA;
        d.reintentos = 0;
        d.cuando = 0;
        arrancar();
        orden.execute(() -> { guardar(); planificar(); });
    }

    void pausar(Descarga d) {
        orden.execute(() -> {
            if (d.fase != Fase.COLA && d.fase != Fase.BAJANDO) return;
            d.fase = Fase.PAUSADA;
            if (d.motor != null) d.motor.parar();
            guardar();
            planificar();
        });
    }

    void quitar(Descarga d) {
        d.quitada = d.parar = true;
        synchronized (lista) { lista.remove(d); }
        orden.execute(() -> {
            if (d.motor != null) d.motor.parar(); // al terminar su hilo borra lo descargado
            else if (d.zip != Zip.ABRIENDO) borrarParcial(d);
            guardar();
            planificar();
        });
    }

    /** Al abrir la app: retoma lo que quedó pendiente si Android la cerró. */
    void retomar() { if (pendientes() > 0) { arrancar(); orden.execute(this::planificar); } }

    private void arrancar() {
        try { ctx.startForegroundService(new Intent(ctx, Servicio.class)); }
        catch (RuntimeException x) { Log.w("Raudal", "No se pudo arrancar el servicio", x); }
    }

    void planificar() {
        boolean red = hayRed();
        Network actual = redes.getActiveNetwork();
        boolean otra = red && usada != null && !usada.equals(actual); // de wifi a datos o al revés
        if (red) usada = actual;
        int activas = 0;
        List<Descarga> todas = lista();
        for (Descarga d : todas) {
            if (d.motor == null) continue;
            // Las conexiones siguen atadas a la red anterior y tardarían 20 s en darse por perdidas. Sin rangos habría que empezar de cero: esa se deja acabar.
            if (d.fase == Fase.BAJANDO && (!red || (otra && d.estado.rangos))) { d.fase = Fase.COLA; d.motor.parar(); }
            activas++;
        }
        long ahora = System.currentTimeMillis();
        for (int i = todas.size() - 1; i >= 0 && red && activas < simultaneas(); i--) {
            Descarga d = todas.get(i);
            if (d.fase == Fase.COLA && d.motor == null && d.cuando <= ahora) { empezar(d); activas++; }
        }
        siguienteZip(todas);
        Runnable r = alVaciar;
        if (r != null && pendientes() == 0) r.run();
    }

    private void empezar(Descarga d) {
        Motor m = new Motor(d.estado, conexiones(), e -> destino(d));
        d.motor = m;
        d.fase = Fase.BAJANDO;
        d.error = "";
        d.antes = d.estado.recibido();
        new Thread(() -> {
            boolean lista = false;
            IOException fallo = null;
            try {
                lista = m.bajar();
                if (lista && !d.quitada) publicar(d);
            } catch (IOException x) {
                fallo = x;
            } catch (RuntimeException x) {
                fallo = new Motor.Fallo(Motor.Fallo.Tipo.DISCO, 0, String.valueOf(x.getMessage()));
            }
            boolean fin = lista && fallo == null;
            IOException f = fallo;
            orden.execute(() -> acabar(d, fin, f));
        }, "motor").start();
    }

    private void acabar(Descarga d, boolean fin, IOException x) {
        d.motor = null;
        d.velocidad = 0;
        if (d.quitada) {
            if (!fin) borrarParcial(d);
        } else if (fin) {
            d.fase = Fase.LISTA;
            if (d.esZip() && descomprimir() != NUNCA) d.zip = descomprimir() == SIEMPRE ? Zip.ESPERA : Zip.OFRECER;
            if (d.zip != Zip.ESPERA) avisar(d, R.string.aviso_fin);
        } else if (x != null && d.fase == Fase.BAJANDO) {
            Motor.Fallo f = x instanceof Motor.Fallo ? (Motor.Fallo) x : new Motor.Fallo(Motor.Fallo.Tipo.RED, 0, "");
            Log.w("Raudal", "Descarga detenida: " + f.tipo + " " + f.codigo);
            boolean pasajero = f.tipo == Motor.Fallo.Tipo.SERVIDOR && (f.codigo == 408 || f.codigo == 429 || f.codigo >= 500);
            if ((f.tipo == Motor.Fallo.Tipo.RED && !hayRed()) || ((f.tipo == Motor.Fallo.Tipo.RED || pasajero) && d.reintentos < 5)) {
                d.reintentos++;
                d.cuando = System.currentTimeMillis() + 3000L * d.reintentos;
                d.fase = Fase.COLA;
            } else {
                d.error = f.tipo.name();
                d.codigo = f.codigo;
                d.fase = Fase.ERROR;
                avisar(d, R.string.aviso_error);
            }
        }
        guardar();
        planificar();
    }

    // --- Descomprimir ---

    /** Con la app a la vista o desde el botón del aviso, así que el servicio puede arrancar. */
    void descomprimir(Descarga d) { descomprimir(d, null, false); }
    /** @param clave la que ha escrito el usuario, o null; si sirve y hay que recordarla, se prueba también con los siguientes */
    void descomprimir(Descarga d, String clave, boolean recordar) {
        if (!d.esZip() || enZip(d) || d.borrado) return;
        d.clave = clave;
        d.recordar = recordar;
        d.zip = Zip.ESPERA;
        d.parar = false;
        ctx.getSystemService(NotificationManager.class).cancel(1000 + d.id);
        arrancar();
        orden.execute(() -> { guardar(); planificar(); });
    }
    void descomprimir(int id) { for (Descarga d : lista()) if (d.id == id) descomprimir(d); }
    /** «Ahora no» o cancelar. */
    void dejarZip(Descarga d) {
        d.parar = true;
        orden.execute(() -> { if (d.zip == Zip.OFRECER || d.zip == Zip.ESPERA) d.zip = Zip.NADA; guardar(); planificar(); });
    }

    private boolean abriendo; // de uno en uno; solo se toca en el hilo "orden"
    private void siguienteZip(List<Descarga> todas) {
        for (int i = todas.size() - 1; i >= 0 && !abriendo; i--) {
            Descarga d = todas.get(i);
            if (d.zip != Zip.ESPERA) continue;
            abriendo = true;
            d.avance = 0;
            d.zip = Zip.ABRIENDO;
            new Thread(() -> {
                Comprimido.Fallo.Tipo f = null;
                boolean bien = false;
                try { bien = abrirZip(d); }
                catch (Comprimido.Fallo x) { f = x.tipo; }
                catch (IOException | RuntimeException | OutOfMemoryError x) { Log.w("Raudal", "No se pudo descomprimir", x); f = Comprimido.Fallo.Tipo.DISCO; }
                if (!bien) borrarCarpeta(d);
                boolean fin = bien;
                Comprimido.Fallo.Tipo t = f;
                orden.execute(() -> {
                    abriendo = false;
                    d.fallo = t;
                    d.claveMala = d.clave != null;
                    d.clave = null;
                    d.zip = fin ? Zip.HECHO : t == null ? Zip.NADA : Zip.ERROR;
                    if (fin && borraZip()) try { d.borrado = ctx.getContentResolver().delete(Uri.parse(d.uri), null, null) == 1; } catch (RuntimeException x) { Log.w("Raudal", "No se pudo borrar", x); }
                    if (!d.quitada && (fin || t != null)) avisar(d, fin ? R.string.aviso_zip : t == Comprimido.Fallo.Tipo.CLAVE ? R.string.zip_clave : R.string.aviso_zip_error);
                    guardar();
                    planificar();
                });
            }, "zip").start();
        }
    }

    private static final String RAIZ = Environment.DIRECTORY_DOWNLOADS + "/Raudal/";

    private boolean abrirZip(Descarga d) throws IOException {
        ContentResolver r = ctx.getContentResolver();
        List<Uri> hechos = new ArrayList<>();
        try (ParcelFileDescriptor p = r.openFileDescriptor(Uri.parse(d.uri), "r"); java.io.FileInputStream e = new java.io.FileInputStream(p.getFileDescriptor())) {
            Comprimido z = new Comprimido(e.getChannel());
            long libre = new StatFs(Environment.getExternalStorageDirectory().getPath()).getAvailableBytes();
            if (z.total > libre - (200L << 20)) throw new Comprimido.Fallo(Comprimido.Fallo.Tipo.ESPACIO);
            String una = z.carpetaComun(), nombre = d.estado.nombre;
            // Se apunta antes de escribir: si Android cierra la app, al volver se sabe qué borrar.
            d.carpeta = libre(una != null ? una : nombre.substring(0, nombre.length() - 4));
            orden.execute(this::guardar);
            List<String> pruebas = new ArrayList<>();
            List<String> guardadas = claves.todas();
            if (!z.cifrado()) pruebas.add(null);
            else {
                if (d.clave != null) { pruebas.add(d.clave); pruebas.add(d.clave.trim()); }
                pruebas.addAll(guardadas);
            }
            boolean abierto = false;
            for (String clave : pruebas) {
                if (d.parar) return false;
                if (clave != null && !z.clave(clave)) continue;
                try {
                    if (!z.sacar(ruta -> {
                        int i = ruta.lastIndexOf('/');
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.MediaColumns.DISPLAY_NAME, ruta.substring(i + 1));
                        v.put(MediaStore.MediaColumns.MIME_TYPE, tipo(ruta.substring(i + 1)));
                        v.put(MediaStore.MediaColumns.RELATIVE_PATH, RAIZ + d.carpeta + (i < 0 ? "" : "/" + ruta.substring(0, i)));
                        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                        Uri u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                        java.io.OutputStream o = u == null ? null : r.openOutputStream(u);
                        if (o == null) throw new IOException("No se pudo crear el archivo");
                        hechos.add(u);
                        return o;
                    }, n -> d.avance = n, () -> d.parar)) return false;
                    if (clave != null && (d.recordar || guardadas.contains(clave))) {
                        claves.guardar(clave);
                        if (!guardadas.contains(clave)) for (Descarga o : lista()) if (o != d && o.pideClave()) descomprimir(o); // esperaban una
                    }
                    abierto = true;
                    break;
                } catch (Comprimido.Fallo x) { // con el cifrado clásico, una contraseña mala puede no notarse hasta el final
                    if (x.tipo != Comprimido.Fallo.Tipo.CLAVE) throw x;
                    for (Uri u : hechos) r.delete(u, null, null);
                    hechos.clear();
                }
            }
            if (!abierto) throw new Comprimido.Fallo(Comprimido.Fallo.Tipo.CLAVE);
        } catch (FileNotFoundException | SecurityException x) { throw new Comprimido.Fallo(Comprimido.Fallo.Tipo.DISCO); }
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        for (Uri u : hechos) if (r.update(u, v, null, null) != 1) throw new IOException("No se pudo publicar");
        d.unico = hechos.size() == 1 ? hechos.get(0).toString() : "";
        return true;
    }

    private String libre(String nombre) {
        nombre = nombre.replaceAll("^[. ]+|[. ]+$", "");
        if (nombre.isEmpty()) nombre = "zip";
        String n = nombre;
        for (int i = 1; carpeta(n).exists() || hay(n); i++) n = nombre + " (" + i + ")";
        return n;
    }
    private static File carpeta(String n) { return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Raudal/" + n); }
    private static final String DENTRO = MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ? ESCAPE '\\'";
    private static String[] rutas(String n) { return new String[] { (RAIZ + n).replaceAll("[\\\\%_]", "\\\\$0") + "/%" }; }
    @SuppressWarnings("deprecation") // lo de Android 11 no existe en el 10
    private static Uri todo() { return MediaStore.setIncludePending(MediaStore.Downloads.EXTERNAL_CONTENT_URI); }
    private boolean hay(String n) {
        try (android.database.Cursor c = ctx.getContentResolver().query(todo(), new String[] { MediaStore.MediaColumns._ID }, DENTRO, rutas(n), null)) { return c != null && c.getCount() > 0; }
    }

    /** Borra lo que se sacó a medias. La carpeta era nueva, así que no contiene nada de otro. */
    private void borrarCarpeta(Descarga d) {
        String n = d.carpeta;
        d.carpeta = "";
        if (n.isEmpty()) return;
        try { ctx.getContentResolver().delete(todo(), DENTRO, rutas(n)); } catch (RuntimeException x) { Log.w("Raudal", "No se pudo borrar", x); }
        vaciar(carpeta(n));
    }
    private static void vaciar(File f) { // delete() no borra una carpeta con algo dentro
        File[] h = f.listFiles(File::isDirectory);
        if (h != null) for (File x : h) vaciar(x);
        f.delete();
    }

    private int pulso;
    private void latido() {
        try {
            boolean activa = false;
            for (Descarga d : lista()) {
                Motor m = d.motor;
                if (m == null) continue;
                activa = true;
                long n = d.estado.recibido(), v = Math.max(0, n - d.antes);
                if (v > 0) d.reintentos = 0;
                d.velocidad = d.velocidad == 0 ? v : (d.velocidad * 2 + v) / 3;
                d.antes = n;
            }
            if (pendientes() > 0) planificar();
            if (activa && ++pulso % 3 == 0) guardar();
        } catch (RuntimeException x) {
            Log.e("Raudal", "latido", x); // una excepción aquí detendría los siguientes
        }
    }

    // --- Archivos en Descargas/Raudal ---

    private FileChannel destino(Descarga d) throws IOException {
        ContentResolver r = ctx.getContentResolver();
        ParcelFileDescriptor p = null;
        if (!d.uri.isEmpty()) {
            try {
                ContentValues v = new ContentValues(); // Android borra lo pendiente a los 7 días: esto renueva el plazo
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                r.update(Uri.parse(d.uri), v, null, null);
                p = r.openFileDescriptor(Uri.parse(d.uri), "rw");
            } catch (FileNotFoundException | RuntimeException x) { p = null; }
        }
        if (p == null) {
            d.estado.reiniciar();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, d.estado.nombre);
            v.put(MediaStore.MediaColumns.MIME_TYPE, tipo(d.estado.nombre));
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Raudal");
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new Motor.Fallo(Motor.Fallo.Tipo.DISCO, 0, "No se pudo crear el archivo");
            d.uri = u.toString();
            p = r.openFileDescriptor(u, "rw");
            if (p == null) throw new Motor.Fallo(Motor.Fallo.Tipo.DISCO, 0, "No se pudo abrir el archivo");
        }
        FileChannel c = new Canal(p).getChannel();
        try { if (d.estado.recibido() == 0) c.truncate(0); } catch (IOException x) { c.close(); throw x; }
        return c;
    }

    /** Al cerrar el canal se cierra también el descriptor. */
    private static final class Canal extends FileOutputStream {
        private final ParcelFileDescriptor p;
        Canal(ParcelFileDescriptor p) { super(p.getFileDescriptor()); this.p = p; }
        @Override public void close() throws IOException { super.close(); p.close(); }
    }

    private void publicar(Descarga d) throws IOException {
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        if (ctx.getContentResolver().update(Uri.parse(d.uri), v, null, null) != 1) throw new Motor.Fallo(Motor.Fallo.Tipo.DISCO, 0, "No se pudo publicar");
    }

    private void borrarParcial(Descarga d) {
        if (d.fase == Fase.LISTA || d.uri.isEmpty()) return;
        try { ctx.getContentResolver().delete(Uri.parse(d.uri), null, null); } catch (RuntimeException x) { Log.w("Raudal", "No se pudo borrar", x); }
    }

    static String tipo(String nombre) {
        String ext = nombre.substring(nombre.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String t = nombre.contains(".") ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) : null;
        return t == null ? "application/octet-stream" : t;
    }

    // --- Avisos ---

    Notification resumen() {
        long v = 0;
        for (Descarga d : lista()) v += d.velocidad;
        int n = Math.max(1, pendientes()), abierto = 0;
        boolean solo = abriendo();
        String nombre = "";
        for (Descarga d : lista()) if (d.fase == Fase.COLA || d.fase == Fase.BAJANDO) solo = false; else if (d.zip == Zip.ABRIENDO) { nombre = d.estado.nombre; abierto = d.avance; }
        Notification.Builder b = new Notification.Builder(ctx, "curso").setSmallIcon(R.drawable.aviso).setColor(ctx.getColor(R.color.marca))
            .setContentTitle(solo ? ctx.getString(R.string.descomprimiendo, abierto) : ctx.getResources().getQuantityString(R.plurals.en_curso, n, n))
            .setContentText(solo ? nombre : hayRed() ? ctx.getString(R.string.velocidad, Pantalla.tamano(ctx, v)) : ctx.getString(soloWifi() ? R.string.esperando_wifi : R.string.esperando))
            .setContentIntent(abrirApp()).setOngoing(true).setOnlyAlertOnce(true);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE); // si no, tarda 10 s en verse
        return b.build();
    }

    private void avisar(Descarga d, int titulo) {
        String nombre = d.estado.nombre == null ? d.estado.url : d.estado.nombre;
        Notification.Builder b = new Notification.Builder(ctx, "fin").setSmallIcon(R.drawable.aviso)
            .setColor(ctx.getColor(R.color.marca)).setContentTitle(ctx.getString(titulo)).setContentText(nombre).setContentIntent(abrirApp()).setAutoCancel(true);
        if (d.zip == Zip.OFRECER) b.addAction(new Notification.Action.Builder(null, ctx.getString(R.string.descomprimir),
            PendingIntent.getForegroundService(ctx, d.id, new Intent(ctx, Servicio.class).putExtra("descomprimir", d.id), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
        ctx.getSystemService(NotificationManager.class).notify(1000 + d.id, b.build());
    }

    private PendingIntent abrirApp() { return PendingIntent.getActivity(ctx, 0, new Intent(ctx, Pantalla.class), PendingIntent.FLAG_IMMUTABLE); }

    // --- Guardado ---

    private void guardar() {
        FileOutputStream f = null;
        try {
            JSONArray a = new JSONArray();
            for (Descarga d : lista()) {
                Motor.Estado e = d.estado;
                JSONArray partes = new JSONArray(); // se anota la posición antes de asegurar los datos, nunca al revés
                for (long[] p : e.copia()) partes.put(new JSONArray().put(p[0]).put(p[1]).put(p[2]));
                a.put(new JSONObject().put("id", d.id).put("url", e.url).put("origen", e.origen).put("nombre", e.nombre).put("validador", e.validador).put("total", e.total)
                    .put("rangos", e.rangos).put("partes", partes).put("uri", d.uri).put("fase", d.fase.name()).put("error", d.error).put("codigo", d.codigo).put("creada", d.creada)
                    .put("zip", d.zip.name()).put("zipFallo", d.fallo == null ? "" : d.fallo.name()).put("carpeta", d.carpeta).put("unico", d.unico).put("borrado", d.borrado));
                if (d.motor != null) d.motor.asegurar();
            }
            f = archivo.startWrite();
            f.write(a.toString().getBytes(StandardCharsets.UTF_8));
            archivo.finishWrite(f);
        } catch (IOException | JSONException x) {
            if (f != null) archivo.failWrite(f);
            Log.e("Raudal", "No se pudo guardar la lista", x);
        }
    }

    private void cargar() {
        try {
            JSONArray a = new JSONArray(new String(archivo.readFully(), StandardCharsets.UTF_8));
            boolean malas = false;
            for (int i = 0; i < a.length(); i++) try {
                JSONObject o = a.getJSONObject(i);
                Descarga d = new Descarga();
                d.id = o.getInt("id");
                ultimo = Math.max(ultimo, d.id);
                Motor.Estado e = d.estado = new Motor.Estado(o.getString("url"));
                e.origen = o.has("origen") ? o.getString("origen") : null;
                e.nombre = o.has("nombre") ? o.getString("nombre") : null;
                e.validador = o.getString("validador");
                e.total = o.getLong("total");
                e.rangos = o.getBoolean("rangos");
                JSONArray p = o.getJSONArray("partes");
                for (int j = 0; j < p.length(); j++) {
                    JSONArray q = p.getJSONArray(j);
                    e.partes.add(new Motor.Parte(q.getLong(0), q.getLong(1), q.getLong(2)));
                }
                d.uri = o.getString("uri");
                d.error = o.getString("error");
                d.codigo = o.getInt("codigo");
                d.creada = o.optLong("creada");
                Fase f = Fase.valueOf(o.getString("fase"));
                d.fase = f == Fase.BAJANDO ? Fase.COLA : f;
                d.carpeta = o.optString("carpeta");
                d.unico = o.optString("unico");
                d.borrado = o.optBoolean("borrado");
                String zf = o.optString("zipFallo");
                if (!zf.isEmpty()) d.fallo = Comprimido.Fallo.Tipo.valueOf(zf);
                d.zip = Zip.valueOf(o.optString("zip", "NADA"));
                if (d.zip == Zip.ABRIENDO) { borrarCarpeta(d); d.zip = Zip.ESPERA; }
                lista.add(d);
            } catch (JSONException | IllegalArgumentException x) { // una entrada dañada no se lleva las demás
                Log.e("Raudal", "Entrada ilegible en la lista", x);
                malas = true;
            }
            if (malas) apartar();
        } catch (FileNotFoundException x) { // primera vez
        } catch (IOException | JSONException x) {
            Log.e("Raudal", "No se pudo leer la lista", x);
            apartar();
        }
    }

    /** Copia la lista dañada: al guardar la siguiente se perdería. */
    private void apartar() {
        try {
            Files.copy(archivo.getBaseFile().toPath(), new File(ctx.getFilesDir(), "descargas.json.corrupto").toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException x) { Log.e("Raudal", "No se pudo apartar", x); }
    }
}
