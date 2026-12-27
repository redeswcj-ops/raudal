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
    private Gestor.Descarga recien; // la última añadida aquí: si resulta ser una página, se buscan sus archivos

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
        if (recien != null && recien.fase == Gestor.Fase.ERROR) {
            Gestor.Descarga d = recien;
            recien = null;
            if (esPagina(d)) buscar(d);
        }
        List<Gestor.Descarga> datos = g.lista();
        StringBuilder s = new StringBuilder();
        for (Gestor.Descarga d : datos) s.append(d.id).append(d.fase).append(d.estado.nombre).append(detalle(d)).append('\n');
        if (s.toString().equals(visto)) return; // sin cambios no se molesta al lector de pantalla
        visto = s.toString();
        filas.datos = datos;
        filas.notifyDataSetChanged();
        findViewById(R.id.vacio).setVisibility(filas.datos.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private static boolean esPagina(Gestor.Descarga d) {
        return d.fase == Gestor.Fase.ERROR && Motor.Fallo.Tipo.PAGINA.name().equals(d.error) && d.estado.recibido() == 0;
    }

    /** El enlace llevaba a una página: se ofrecen los archivos que contiene. */
    private void buscar(Gestor.Descarga d) {
        avisar(R.string.buscando);
        new Thread(() -> {
            List<Pagina.Archivo> hay = null;
            try { hay = Pagina.archivos(d.estado.url); } catch (java.io.IOException x) { /* se avisa abajo */ }
            List<Pagina.Archivo> r = hay;
            h.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (r == null) avisar(R.string.error_red);
                else if (r.isEmpty()) mostrar(new AlertDialog.Builder(this).setMessage(R.string.pagina_vacia).setNegativeButton(R.string.cerrar, null));
                else elegir(d, r);
            });
        }, "pagina").start();
    }

    private void elegir(Gestor.Descarga d, List<Pagina.Archivo> hay) {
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
                for (int i = marcas.length - 1; i >= 0; i--) if (marcas[i]) { g.anadir(hay.get(i).url, d.estado.url); alguno = true; }
                if (alguno) g.quitar(d);
                refrescar();
            }));
    }

    private void recibir(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction()) || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        CharSequence t = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String u = enlace(t);
        if (u == null) avisar(R.string.enlace_malo); else pedir(u); // siempre se confirma: otra app no puede descargar por su cuenta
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

    private void mostrar(AlertDialog.Builder b) {
        AlertDialog d = b.show();
        d.getWindow().setBackgroundDrawable(new android.graphics.drawable.InsetDrawable(getDrawable(R.drawable.tarjeta), dp(24)));
        for (int i : new int[] { AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE }) {
            Button x = d.getButton(i);
            if (x == null) continue;
            x.setAllCaps(false);
            x.setTextSize(16);
            x.setTextColor(getColor(R.color.acento));
        }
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
            .setPositiveButton(R.string.descargar, (d, w) -> {
                String u = enlace(t.getText());
                if (u == null) { avisar(R.string.enlace_malo); return; }
                recien = g.anadir(u, null);
                refrescar();
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
            }));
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
                g.ajustar(conexiones.getValue(), simultaneas.getValue(), wifi.isChecked(), novedades.isChecked(), copiado.isChecked());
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
        if (esPagina(d)) { buscar(d); return; }
        switch (d.fase) {
            case LISTA: abrir(d); break;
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
            case LISTA: t.add(getString(R.string.completada)); break;
            case ERROR: t.add(error(d)); break;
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

    private String error(Gestor.Descarga d) {
        switch (Motor.Fallo.Tipo.valueOf(d.error)) {
            case SERVIDOR:
                if (d.codigo == 401 || d.codigo == 403) return getString(R.string.error_permiso, d.codigo);
                if (d.codigo == 404 || d.codigo == 410) return getString(R.string.error_no_existe, d.codigo);
                if (d.codigo == 408 || d.codigo == 429 || d.codigo >= 500) return getString(R.string.error_pasajero, d.codigo);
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
            t.setTextColor(getColor(d.fase == Gestor.Fase.ERROR ? R.color.error : R.color.suave));
            Barra barra = v.findViewById(R.id.barra);
            barra.setVisibility(d.fase == Gestor.Fase.LISTA ? View.GONE : View.VISIBLE);
            barra.poner(d.estado.copia(), d.estado.total);
            Button a = v.findViewById(R.id.accion);
            a.setText(d.fase == Gestor.Fase.LISTA ? R.string.abrir : d.fase == Gestor.Fase.COLA || d.fase == Gestor.Fase.BAJANDO ? R.string.pausar : esPagina(d) ? R.string.buscar_archivos : R.string.reanudar);
            a.setContentDescription(getString(R.string.boton_de, a.getText(), nombre)); // el lector de pantalla dice de qué descarga es
            a.setOnClickListener(x -> accion(d));
            View q = v.findViewById(R.id.quitar);
            q.setContentDescription(getString(R.string.boton_de, getString(R.string.quitar), nombre));
            q.setOnClickListener(x -> quitar(d));
            return v;
        }
    }
}
