package app.raudal.android;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pregunta a GitHub cuál es la última versión publicada. No usa clases de Android para poder probarla en Java. */
final class Novedad {
    static final String SITIO = "https://github.com/redeswcj-ops/raudal";
    static final String APK = SITIO + "/releases/latest/download/Raudal.apk";
    private static final Pattern VERSION = Pattern.compile("(\\d{1,5})\\.(\\d{1,5})\\.(\\d{1,5})");
    private static final Pattern DESTINO = Pattern.compile("/releases/tag/v(" + VERSION.pattern() + ")$");

    private Novedad() { }

    /** La versión publicada, o null si la respuesta no es la esperada. */
    static String ultima(String sitio) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(sitio + "/releases/latest").openConnection();
        try {
            c.setInstanceFollowRedirects(false); // basta con ver a qué versión lleva
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            c.setUseCaches(false);
            c.setRequestProperty("User-Agent", "Raudal (Android)");
            c.getResponseCode();
            String a = c.getHeaderField("Location");
            Matcher m = DESTINO.matcher(a == null ? "" : a);
            return m.find() ? m.group(1) : null;
        } finally { c.disconnect(); }
    }

    static boolean mayor(String a, String b) {
        Matcher x = VERSION.matcher(a == null ? "" : a), y = VERSION.matcher(b == null ? "" : b);
        if (!x.matches() || !y.matches()) return false;
        for (int i = 1; i <= 3; i++) {
            int d = Integer.parseInt(x.group(i)) - Integer.parseInt(y.group(i));
            if (d != 0) return d > 0;
        }
        return false;
    }
}
