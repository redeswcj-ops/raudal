package app.raudal.android;

import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

/** Mantiene las descargas en marcha con la app cerrada. */
public final class Servicio extends Service {
    private final Handler h = new Handler(Looper.getMainLooper());
    private Gestor g;
    private PowerManager.WakeLock despierto;
    private int ultimo;

    @Override public void onCreate() {
        g = Gestor.de(this);
        despierto = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "raudal:descargas");
        despierto.setReferenceCounted(false);
        g.alVaciar = () -> h.post(this::terminar);
        h.post(aviso);
    }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        ultimo = id;
        int zip = i == null ? 0 : i.getIntExtra("descomprimir", 0);
        if (zip != 0) g.descomprimir(zip); // el botón del aviso
        try {
            startForeground(1, g.resumen(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } catch (RuntimeException x) { // Android puede negarlo al reiniciar el servicio en segundo plano
            Log.w("Raudal", "Sin permiso para seguir en segundo plano", x);
            stopSelf(id);
            return START_NOT_STICKY;
        }
        terminar();
        return START_STICKY;
    }

    private void terminar() { if (g.pendientes() == 0) stopSelf(ultimo); }

    private final Runnable aviso = new Runnable() {
        @Override public void run() {
            if (g.pendientes() > 0) {
                getSystemService(NotificationManager.class).notify(1, g.resumen());
                if (g.hayRed() || g.abriendo()) despierto.acquire(60_000); else if (despierto.isHeld()) despierto.release();
            }
            h.postDelayed(this, 1500);
        }
    };

    @Override public void onDestroy() {
        g.alVaciar = null;
        h.removeCallbacksAndMessages(null);
        if (despierto.isHeld()) despierto.release();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
