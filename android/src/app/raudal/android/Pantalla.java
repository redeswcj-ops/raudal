package app.raudal.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.text.format.DateUtils;
import android.text.format.Formatter;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.Switch;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.NumberPicker;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class Pantalla extends Activity {
    private static final Pattern ENLACE = Pattern.compile("https?://[^\\s\"<>]+", Pattern.CASE_INSENSITIVE);
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Lista filas = new Lista();
    private Gestor g;
    private String visto, version;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.pantalla);
        g = Gestor.de(this);
        ((ListView) findViewById(R.id.lista)).setAdapter(filas);
        findViewById(R.id.anadir).setOnClickListener(v -> pedir(copiado()));
        findViewById(R.id.ajustes).setOnClickListener(v -> ajustes());
        try { version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException x) { version = ""; }
        findViewById(R.id.novedad).setOnClickListener(v -> bajarNovedad());
        if (b == null) recibir(getIntent());
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); recibir(i); }
    @Override protected void onResume() { super.onResume(); g.retomar(); g.buscarNovedad(); h.post(refresco); }
    /** Android solo deja leer lo copiado a la app que está delante, así que se mira al volver a ella. */
    @Override public void onWindowFocusChanged(boolean delante) {
        super.onWindowFocusChanged(delante);
        if (!delante || !g.capturaCopiado()) return;
        ClipDescription c = getSystemService(ClipboardManager.class).getPrimaryClipDescription();
        if (c == null || !c.hasMimeType("text/*") || c.getExtras() != null && c.getExtras().getBoolean("android.content.extra.IS_SENSITIVE")) return;
        if (!g.copiadoNuevo(c.getTimestamp())) return;
        String u = copiado();
        for (Gestor.Descarga d : g.lista()) if (d.estado.url.equals(u)) return;
        if (!u.isEmpty()) pedir(u);
    }
    @Override protected void onPause() { h.removeCallbacks(refresco); super.onPause(); }

    private final Runnable refresco = new Runnable() {
        @Override public void run() { refrescar(); h.postDelayed(this, 1000); }
    };

    private void mostrarNovedad() {
        Button b = findViewById(R.id.novedad);
        String v = g.novedad();
        boolean hay = Novedad.mayor(v, version);
        if (hay) {
            String t = getString(R.string.novedad, v);
            if (!t.contentEquals(b.getText())) b.setText(t);
        }
        b.setVisibility(hay ? View.VISIBLE : View.GONE);
    }

    /** La baja el navegador, que después ofrece instalarla: así la app no necesita permiso para instalar otras. */
    private void bajarNovedad() {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Novedad.APK))); } catch (ActivityNotFoundException x) { avisar(R.string.sin_navegador); }
    }

    private void refrescar() {
        mostrarNovedad();
        List<Gestor.Descarga> datos = g.lista();
        ofrecerZip(datos);
        StringBuilder s = new StringBuilder();
        for (Gestor.Descarga d : datos) s.append(d.id).append(d.fase).append(d.estado.nombre).append(detalle(d)).append('\n');
        if (s.toString().equals(visto)) return; // sin cambios no se molesta al lector de pantalla
        visto = s.toString();
        filas.datos = datos;
        filas.notifyDataSetChanged();
        findViewById(R.id.vacio).setVisibility(filas.datos.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private AlertDialog pregunta;
    /** Con el ajuste «Preguntar», al terminar un ZIP o al volver a la app. */
    private void ofrecerZip(List<Gestor.Descarga> datos) {
        if (pregunta != null && pregunta.isShowing() || !hasWindowFocus()) return;
        List<Gestor.Descarga> z = new ArrayList<>();
        for (Gestor.Descarga d : datos) if (d.zip == Gestor.Zip.OFRECER) z.add(d);
        if (z.isEmpty()) return;
        pregunta = mostrar(new AlertDialog.Builder(this).setCancelable(false)
            .setMessage(z.size() == 1 ? getString(R.string.zip_pregunta, z.get(0).estado.nombre) : getString(R.string.zip_pregunta_varios, z.size()))
            .setNegativeButton(R.string.ahora_no, (x, w) -> { for (Gestor.Descarga d : z) g.dejarZip(d); })
            .setPositiveButton(R.string.descomprimir, (x, w) -> { for (Gestor.Descarga d : z) g.descomprimir(d); }));
    }

    private static boolean enZip(Gestor.Descarga d) { return d.zip == Gestor.Zip.ESPERA || d.zip == Gestor.Zip.ABRIENDO; }
    /** Lo que el lector propio no abre (con contraseña, otro método) puede abrirlo otra app. */
    private static boolean otraApp(Gestor.Descarga d) {
        return d.zip == Gestor.Zip.ERROR && d.fallo != Comprimido.Fallo.Tipo.ESPACIO && d.fallo != Comprimido.Fallo.Tipo.DISCO;
    }
    private int boton(Gestor.Descarga d) {
        if (d.fase == Gestor.Fase.LISTA) return !d.esZip() || otraApp(d) ? R.string.abrir : enZip(d) ? R.string.cancelar : d.zip == Gestor.Zip.HECHO ? R.string.ver_archivos : R.string.descomprimir;
        return d.fase == Gestor.Fase.COLA || d.fase == Gestor.Fase.BAJANDO ? R.string.pausar : esPagina(d) ? R.string.buscar_archivos : R.string.reanudar;
    }

    /** Si dentro solo había un archivo se abre; si no, se enseña la carpeta. */
    private void verArchivos(Gestor.Descarga d) {
        String nombre = "Raudal/" + d.carpeta;
        Uri u = d.unico.isEmpty() ? android.provider.DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Download/" + nombre) : Uri.parse(d.unico);
        try {
            String tipo = d.unico.isEmpty() ? android.provider.DocumentsContract.Document.MIME_TYPE_DIR : getContentResolver().getType(u);
            if ("application/vnd.android.package-archive".equals(tipo)) { avisar(R.string.abrir_apk); return; }
            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, tipo).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (ActivityNotFoundException | SecurityException x) { Toast.makeText(this, getString(R.string.zip_hecho, nombre), Toast.LENGTH_LONG).show(); }
    }

    private String detalleZip(Gestor.Descarga d) {
        switch (d.zip) {
            case ESPERA: return getString(R.string.zip_espera);
            case ABRIENDO: return getString(R.string.descomprimiendo, d.avance);
            case HECHO: return getString(R.string.zip_hecho, "Raudal/" + d.carpeta);
            case ERROR: return getString(d.fallo == Comprimido.Fallo.Tipo.CLAVE ? R.string.zip_clave : d.fallo == Comprimido.Fallo.Tipo.DANADO ? R.string.zip_danado : d.fallo == Comprimido.Fallo.Tipo.PELIGRO ? R.string.zip_peligro
                : d.fallo == Comprimido.Fallo.Tipo.FORMATO ? R.string.zip_formato : d.fallo == Comprimido.Fallo.Tipo.ESPACIO ? R.string.zip_espacio : R.string.zip_disco);
            default: return getString(R.string.completada);
        }
    }

    private static boolean esPagina(Gestor.Descarga d) {
        return d.fase == Gestor.Fase.ERROR && Motor.Fallo.Tipo.PAGINA.name().equals(d.error) && d.estado.recibido() == 0;
    }

    /** El enlace lleva a una página: se ofrecen los archivos que contiene. @param d la descarga que falló por eso, o null */
    private void buscar(String url, Gestor.Descarga d) {
        avisar(R.string.buscando);
        new Thread(() -> {
            List<Pagina.Archivo> hay = null;
            try { hay = Pagina.archivos(url); } catch (java.io.IOException x) { /* se avisa abajo */ }
            List<Pagina.Archivo> r = hay;
            h.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (r == null) avisar(R.string.error_red);
                else if (r.isEmpty()) mostrar(new AlertDialog.Builder(this).setMessage(R.string.pagina_vacia).setNegativeButton(R.string.cerrar, null));
                else elegir(url, d, r);
            });
        }, "pagina").start();
    }

    private void elegir(String url, Gestor.Descarga d, List<Pagina.Archivo> hay) {
        String[] nombres = new String[hay.size()];
        boolean[] marcas = new boolean[hay.size()];
        for (int i = 0; i < nombres.length; i++) {
            nombres[i] = hay.get(i).nombre;
            marcas[i] = !hay.get(i).imagen || hay.get(0).imagen; // las imágenes solo si no hay otra cosa
        }
        mostrar(new AlertDialog.Builder(this).setTitle(getString(R.string.pagina_archivos, nombres.length)).setNegativeButton(R.string.cancelar, null)
            .setMultiChoiceItems(nombres, marcas, (x, i, si) -> marcas[i] = si)
            .setPositiveButton(R.string.descargar, (x, w) -> {
                boolean alguno = false;
                for (int i = marcas.length - 1; i >= 0; i--) if (marcas[i]) { g.anadir(hay.get(i).url, url); alguno = true; }
                if (alguno && d != null) g.quitar(d);
                refrescar();
                if (alguno) permisoAvisos();
            }));
    }

    private void recibir(Intent i) {
        if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        boolean ver = Intent.ACTION_VIEW.equals(i.getAction()); // así entregan las descargas los navegadores
        if (!ver && !Intent.ACTION_SEND.equals(i.getAction())) return;
        String u = enlace(ver ? i.getDataString() : i.getCharSequenceExtra(Intent.EXTRA_TEXT));
        if (u == null) avisar(R.string.enlace_malo); else ficha(u); // siempre se confirma: otra app no puede descargar por su cuenta
    }

    private static String enlace(CharSequence t) {
        Matcher m = ENLACE.matcher(t == null ? "" : t);
        return m.find() ? m.group() : null;
    }

    private String copiado() {
        ClipData c = getSystemService(ClipboardManager.class).getPrimaryClip();
        String u = c == null || c.getItemCount() == 0 ? null : enlace(c.getItemAt(0).getText());
        return u == null ? "" : u;
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private AlertDialog mostrar(AlertDialog.Builder b) {
        AlertDialog d = b.show();
        d.getWindow().setBackgroundDrawable(new android.graphics.drawable.InsetDrawable(getDrawable(R.drawable.tarjeta), dp(24)));
        for (int i : new int[] { AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE }) {
            Button x = d.getButton(i);
            if (x == null) continue;
            x.setAllCaps(false);
            x.setTextSize(16);
            x.setTextColor(getColor(R.color.acento));
        }
        return d;
    }

    private LinearLayout caja() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(24), dp(12), dp(24), 0);
        return l;
    }

    private void pedir(String url) {
        LinearLayout l = caja();
        EditText t = new EditText(this);
        t.setHint(R.string.enlace);
        t.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        t.setMaxLines(5);
        t.setBackgroundResource(R.drawable.campo);
        t.setPadding(dp(14), dp(12), dp(14), dp(12));
        t.setText(url);
        l.addView(t);
        mostrar(new AlertDialog.Builder(this).setTitle(R.string.anadir).setView(l).setNegativeButton(R.string.cancelar, null)
            .setPositiveButton(R.string.continuar, (d, w) -> {
                String u = enlace(t.getText());
                if (u == null) avisar(R.string.enlace_malo); else ficha(u);
            }));
    }

    private void permisoAvisos() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
    }

    /** Enseña qué es el archivo antes de descargarlo. No se baja nada hasta aceptar. */
    private void ficha(String url) {
        Motor.Estado e = new Motor.Estado(url);
        Motor m = new Motor(e, 1, x -> { throw new java.io.IOException("Solo consulta"); });
        LinearLayout l = caja();
        TextView estado = new TextView(this);
        estado.setText(R.string.consultando);
        estado.setTextSize(16);
        estado.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        l.addView(estado);
        dato(l, R.string.ficha_sitio, Uri.parse(url).getHost());
        android.widget.ScrollView s = new android.widget.ScrollView(this);
        s.addView(l);
        AlertDialog d = mostrar(new AlertDialog.Builder(this).setTitle(R.string.ficha).setView(s).setNegativeButton(R.string.cancelar, null)
            .setPositiveButton(R.string.descargar, (x, w) -> { g.anadir(e); refrescar(); permisoAvisos(); }));
        Button bajar = d.getButton(AlertDialog.BUTTON_POSITIVE);
        bajar.setVisibility(View.GONE);
        d.setOnDismissListener(x -> new Thread(m::parar, "consulta").start());
        boolean red = g.hayRed(); // con «No usar datos móviles» tampoco se consulta con ellos
        new Thread(() -> {
            Motor.Fallo fallo = null;
            try {
                if (!red) throw new Motor.Fallo(Motor.Fallo.Tipo.RED, 0, "Sin red");
                m.consultar();
            } catch (Motor.Fallo x) { fallo = x;
            } catch (java.io.IOException | RuntimeException x) { fallo = new Motor.Fallo(Motor.Fallo.Tipo.SERVIDOR, 0, String.valueOf(x.getMessage())); }
            Motor.Fallo f = fallo;
            h.post(() -> {
                if (!d.isShowing() || isFinishing() || isDestroyed()) return;
                if (f == null) {
                    l.removeAllViews();
                    dato(l, R.string.ficha_nombre, e.nombre);
                    dato(l, R.string.ficha_tamano, e.total < 0 ? getString(R.string.ficha_sin_tamano) : tamano(this, e.total));
                    dato(l, R.string.ficha_tipo, clase(e));
                    dato(l, R.string.ficha_sitio, Uri.parse(url).getHost());
                    bajar.setVisibility(View.VISIBLE);
                } else if (f.tipo == Motor.Fallo.Tipo.PAGINA) {
                    d.dismiss();
                    buscar(url, null);
                } else if (f.tipo == Motor.Fallo.Tipo.RED || pasajero(f.codigo)) {
                    estado.setText(R.string.ficha_sin_datos);
                    bajar.setVisibility(View.VISIBLE);
                } else {
                    estado.setText(error(f.tipo, f.codigo));
                    estado.setTextColor(getColor(R.color.error));
                    d.getButton(AlertDialog.BUTTON_NEGATIVE).setText(R.string.cerrar);
                }
            });
        }, "consulta").start();
    }

    private void dato(LinearLayout l, int nombre, String valor) {
        TextView t = new TextView(this);
        android.text.SpannableStringBuilder s = new android.text.SpannableStringBuilder(getString(nombre));
        s.setSpan(new android.text.style.ForegroundColorSpan(getColor(R.color.suave)), 0, s.length(), 0);
        s.setSpan(new android.text.style.RelativeSizeSpan(.85f), 0, s.length(), 0);
        t.setText(s.append('\n').append(valor));
        t.setTextColor(getColor(R.color.texto));
        t.setTextSize(16);
        t.setPadding(0, dp(6), 0, dp(6));
        l.addView(t);
    }

    /** «ZIP (application/zip)»: la extensión y lo que anuncia el servidor, si dice algo. */
    private String clase(Motor.Estado e) {
        String mime = e.tipo == null ? "" : e.tipo.split(";", 2)[0].trim().toLowerCase(java.util.Locale.ROOT);
        if (mime.endsWith("/octet-stream") || mime.endsWith("/force-download") || mime.endsWith("/x-download")) mime = "";
        int p = e.nombre.lastIndexOf('.');
        String ext = p > 0 && e.nombre.substring(p + 1).matches("[A-Za-z0-9]{1,8}") ? e.nombre.substring(p + 1).toUpperCase(java.util.Locale.ROOT) : "";
        return ext.isEmpty() ? mime.isEmpty() ? getString(R.string.ficha_sin_tipo) : mime : mime.isEmpty() ? ext : ext + " (" + mime + ")";
    }

    private NumberPicker numero(LinearLayout l, int texto, int max, int valor) {
        TextView t = new TextView(this);
        t.setText(texto);
        t.setTextSize(16);
        l.addView(t);
        NumberPicker n = new NumberPicker(this);
        n.setMinValue(1);
        n.setMaxValue(max);
        n.setValue(valor);
        n.setWrapSelectorWheel(false);
        l.addView(n, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(120)));
        return n;
    }

    private Switch casilla(LinearLayout l, int texto, boolean valor) {
        Switch c = new Switch(this);
        c.setText(texto);
        c.setTextSize(16);
        c.setMinHeight(dp(48));
        c.setChecked(valor);
        l.addView(c);
        return c;
    }

    private void ajustes() {
        LinearLayout l = caja();
        NumberPicker conexiones = numero(l, R.string.conexiones, 16, g.conexiones());
        NumberPicker simultaneas = numero(l, R.string.simultaneas, 5, g.simultaneas());
        Switch wifi = casilla(l, R.string.solo_wifi, g.soloWifi()), copiado = casilla(l, R.string.capturar_copiado, g.capturaCopiado()), novedades = casilla(l, R.string.avisar_novedad, g.avisaNovedades());
        TextView al = new TextView(this);
        al.setText(R.string.al_terminar_zip);
        al.setTextSize(16);
        al.setPadding(0, dp(12), 0, 0);
        l.addView(al);
        android.widget.RadioGroup zip = new android.widget.RadioGroup(this);
        int[] modos = { R.string.zip_preguntar, R.string.zip_siempre, R.string.zip_nunca };
        for (int i = 0; i < modos.length; i++) {
            android.widget.RadioButton o = new android.widget.RadioButton(this);
            o.setId(modos[i]);
            o.setText(modos[i]);
            o.setTextSize(16);
            o.setMinHeight(dp(48));
            zip.addView(o);
        }
        zip.check(modos[g.descomprimir()]);
        l.addView(zip);
        Switch borrar = casilla(l, R.string.zip_borrar, g.borraZip());
        if (!getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName())) {
            TextView t = new TextView(this);
            t.setText(R.string.bateria);
            t.setTextSize(16);
            t.setPadding(0, dp(12), 0, 0);
            l.addView(t);
            Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
            b.setText(R.string.bateria_abrir);
            b.setAllCaps(false);
            b.setTextColor(getColor(R.color.acento));
            b.setOnClickListener(v -> bateria());
            l.addView(b);
        }
        TextView esta = new TextView(this);
        esta.setText(getString(R.string.version, version));
        esta.setTextColor(getColor(R.color.suave));
        l.addView(esta);
        android.widget.ScrollView s = new android.widget.ScrollView(this);
        s.addView(l);
        mostrar(new AlertDialog.Builder(this).setTitle(R.string.ajustes).setView(s).setNegativeButton(R.string.cancelar, null)
            .setPositiveButton(R.string.guardar, (d, w) -> {
                conexiones.clearFocus();
                simultaneas.clearFocus();
                g.ajustar(conexiones.getValue(), simultaneas.getValue(), wifi.isChecked(), novedades.isChecked(), copiado.isChecked(),
                    zip.getCheckedRadioButtonId() == modos[1] ? Gestor.SIEMPRE : zip.getCheckedRadioButtonId() == modos[2] ? Gestor.NUNCA : Gestor.PREGUNTAR, borrar.isChecked());
                g.buscarNovedad();
                refrescar();
            }));
    }

    /** La ficha de la app es la única pantalla que lleva al ahorro de batería en todas las marcas. */
    private void bateria() {
        try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))); } catch (ActivityNotFoundException x) { avisar(R.string.sin_app_ajustes); }
    }

    private void avisar(int texto) { Toast.makeText(this, texto, Toast.LENGTH_LONG).show(); }

    private void abrir(Gestor.Descarga d) {
        String tipo = Gestor.tipo(d.estado.nombre);
        if (tipo.equals("application/vnd.android.package-archive")) { avisar(R.string.abrir_apk); return; }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(d.uri), tipo).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (ActivityNotFoundException | SecurityException x) { avisar(R.string.sin_app); }
    }

    private void accion(Gestor.Descarga d) {
        if (esPagina(d)) { buscar(d.estado.url, d); return; }
        switch (d.fase) {
            case LISTA:
                int b = boton(d);
                if (b == R.string.abrir) abrir(d); else if (b == R.string.cancelar) g.dejarZip(d); else if (b == R.string.ver_archivos) verArchivos(d); else g.descomprimir(d);
                break;
            case COLA: case BAJANDO: g.pausar(d); break;
            default: g.reanudar(d);
        }
        h.postDelayed(this::refrescar, 80);
    }

    private void quitar(Gestor.Descarga d) {
        if (d.fase == Gestor.Fase.LISTA || d.estado.recibido() == 0) { g.quitar(d); refrescar(); return; }
        mostrar(new AlertDialog.Builder(this).setMessage(R.string.quitar_pregunta).setNegativeButton(R.string.cancelar, null)
            .setPositiveButton(R.string.quitar, (x, w) -> { g.quitar(d); refrescar(); }));
    }

    static String tamano(Context c, long n) { return Formatter.formatShortFileSize(c, n); }

    private String detalle(Gestor.Descarga d) {
        long hecho = d.estado.recibido(), total = d.estado.total;
        List<String> t = new ArrayList<>();
        if (total > 0 && d.fase != Gestor.Fase.LISTA) t.add(getString(R.string.de_total, tamano(this, hecho), tamano(this, total), hecho * 100 / total));
        else if (hecho > 0) t.add(tamano(this, hecho));
        Motor m = d.motor;
        switch (d.fase) {
            case COLA: t.add(getString(g.hayRed() ? R.string.en_cola : g.soloWifi() ? R.string.esperando_wifi : R.string.esperando)); break;
            case PAUSADA: t.add(getString(R.string.pausada)); break;
            case LISTA: t.add(detalleZip(d)); break;
            case ERROR: t.add(error(Motor.Fallo.Tipo.valueOf(d.error), d.codigo)); break;
            default:
                int n = m == null ? 0 : m.activas();
                if (n == 0) { t.add(getString(R.string.conectando)); break; }
                if (d.velocidad > 0) {
                    t.add(getString(R.string.velocidad, tamano(this, d.velocidad)));
                    if (total > 0) t.add(getString(R.string.faltan, DateUtils.formatElapsedTime((total - hecho) / d.velocidad)));
                }
                t.add(getString(R.string.conexiones_n, n));
        }
        return String.join(", ", t);
    }

    private static boolean pasajero(int codigo) { return codigo == 408 || codigo == 429 || codigo >= 500; }

    private String error(Motor.Fallo.Tipo tipo, int codigo) {
        switch (tipo) {
            case SERVIDOR:
                if (codigo == 401 || codigo == 403) return getString(R.string.error_permiso, codigo);
                if (codigo == 404 || codigo == 410) return getString(R.string.error_no_existe, codigo);
                if (pasajero(codigo)) return getString(R.string.error_pasajero, codigo);
                return getString(R.string.error_servidor);
            case PAGINA: return getString(R.string.error_pagina);
            case NEGADO: return getString(R.string.error_negado);
            case CAMBIADO: return getString(R.string.error_cambiado);
            case INSEGURO: return getString(R.string.error_inseguro);
            case DISCO: return getString(R.string.error_disco);
            default: return getString(R.string.error_red);
        }
    }

    private final class Lista extends BaseAdapter {
        List<Gestor.Descarga> datos = new ArrayList<>();
        @Override public int getCount() { return datos.size(); }
        @Override public Object getItem(int i) { return datos.get(i); }
        @Override public long getItemId(int i) { return datos.get(i).id; }
        @Override public boolean hasStableIds() { return true; }
        @Override public boolean areAllItemsEnabled() { return false; }
        @Override public boolean isEnabled(int i) { return false; }
        @Override public View getView(int i, View v, ViewGroup padre) {
            if (v == null) v = getLayoutInflater().inflate(R.layout.fila, padre, false);
            Gestor.Descarga d = datos.get(i);
            String nombre = d.estado.nombre == null ? d.estado.url : d.estado.nombre;
            ((TextView) v.findViewById(R.id.nombre)).setText(nombre);
            TextView t = v.findViewById(R.id.detalle);
            t.setText(detalle(d));
            t.setTextColor(getColor(d.fase == Gestor.Fase.ERROR || d.zip == Gestor.Zip.ERROR ? R.color.error : R.color.suave));
            Barra barra = v.findViewById(R.id.barra);
            barra.setVisibility(d.fase == Gestor.Fase.LISTA ? View.GONE : View.VISIBLE);
            barra.poner(d.estado.copia(), d.estado.total);
            Button a = v.findViewById(R.id.accion);
            a.setText(boton(d));
            a.setContentDescription(getString(R.string.boton_de, a.getText(), nombre)); // el lector de pantalla dice de qué descarga es
            a.setOnClickListener(x -> accion(d));
            View q = v.findViewById(R.id.quitar);
            q.setContentDescription(getString(R.string.boton_de, getString(R.string.quitar), nombre));
            q.setOnClickListener(x -> quitar(d));
            return v;
        }
    }
}
