package app.raudal.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Outline;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.View;
import android.view.ViewOutlineProvider;
import java.util.Collections;
import java.util.List;

/** Muestra qué trozos del archivo están ya descargados. */
public final class Barra extends View {
    private final Paint fondo = new Paint(), lleno = new Paint();
    private List<long[]> partes = Collections.emptyList();
    private long total;

    public Barra(Context c, AttributeSet a) {
        super(c, a);
        fondo.setColor(c.getColor(R.color.linea));
        lleno.setColor(c.getColor(R.color.acento));
        setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), v.getHeight() / 2f); }
        });
        setClipToOutline(true);
    }

    void poner(List<long[]> partes, long total) { this.partes = partes; this.total = total; invalidate(); }

    @Override protected void onDraw(Canvas c) {
        float w = getWidth(), h = getHeight();
        c.drawRect(0, 0, w, h, fondo);
        if (total > 0) for (long[] p : partes) if (p[1] > p[0]) c.drawRect(w * p[0] / total, 0, w * p[1] / total, h, lleno);
    }
}
