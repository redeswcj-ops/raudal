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
        long antes, cuando;
        int reintentos;
    }

    private static Gestor unico;
    static synchronized Gestor de(Context c) {
        if (unico == null) unico = new Gestor(c.getApplicationContext());
        return unico;
    }

    private final Context ctx;
    private final SharedPreferences ajustes;
    private volatile boolean buscando;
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

    boolean capturaCopiado() { return ajustes.getBoolean("copiado", false); }
    /** true la primera vez que se ve algo copiado; así cada enlace se ofrece una sola vez. */
    boolean copiadoNuevo(long cuando) {
        if (ajustes.getLong("copiadoVisto", 0) == cuando) return false;
        ajustes.edit().putLong("copiadoVisto", cuando).apply();
        return true;
    }

    void ajustar(int conexiones, int simultaneas, boolean soloWifi, boolean novedades, boolean copiado) {
        ajustes.edit().putInt("conexiones", conexiones).putInt("simultaneas", simultaneas).putBoolean("soloWifi", soloWifi).putBoolean("novedades", novedades).putBoolean("copiado", copiado).apply();
        if (Modulos.uso != null) Modulos.uso.seActualiza = novedades;
        orden.execute(this::planificar);
    }

    List<Descarga> lista() { synchronized (lista) { return new ArrayList<>(lista); } }

    int pendientes() {
        int n = 0;
        for (Descarga d : lista()) if (d.fase == Fase.COLA || d.fase == Fase.BAJANDO) n++;
        return n;
    }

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
        d.quitada = true;
        synchronized (lista) { lista.remove(d); }
        orden.execute(() -> {
            if (d.motor != null) d.motor.parar(); // al terminar su hilo borra lo descargado
            else borrarParcial(d);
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
            avisar(d, R.string.aviso_fin);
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
        int n = Math.max(1, pendientes());
        Notification.Builder b = new Notification.Builder(ctx, "curso").setSmallIcon(R.drawable.aviso).setColor(ctx.getColor(R.color.marca))
            .setContentTitle(ctx.getResources().getQuantityString(R.plurals.en_curso, n, n))
            .setContentText(hayRed() ? ctx.getString(R.string.velocidad, Pantalla.tamano(ctx, v)) : ctx.getString(soloWifi() ? R.string.esperando_wifi : R.string.esperando))
            .setContentIntent(abrirApp()).setOngoing(true).setOnlyAlertOnce(true);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE); // si no, tarda 10 s en verse
        return b.build();
    }

    private void avisar(Descarga d, int titulo) {
        String nombre = d.estado.nombre == null ? d.estado.url : d.estado.nombre;
        ctx.getSystemService(NotificationManager.class).notify(1000 + d.id, new Notification.Builder(ctx, "fin").setSmallIcon(R.drawable.aviso)
            .setColor(ctx.getColor(R.color.marca)).setContentTitle(ctx.getString(titulo)).setContentText(nombre).setContentIntent(abrirApp()).setAutoCancel(true).build());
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
                    .put("rangos", e.rangos).put("partes", partes).put("uri", d.uri).put("fase", d.fase.name()).put("error", d.error).put("codigo", d.codigo));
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
                Fase f = Fase.valueOf(o.getString("fase"));
                d.fase = f == Fase.BAJANDO ? Fase.COLA : f;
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
