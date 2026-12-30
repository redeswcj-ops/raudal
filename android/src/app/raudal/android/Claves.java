package app.raudal.android;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;

/** Contraseñas de archivos comprimidos, cifradas con una clave que no sale del almacén de claves de Android. La primera es la última que sirvió. */
final class Claves {
    private static final String ALIAS = "claves", FORMA = "AES/GCM/NoPadding";
    private static final int MAX = 100;
    private final SharedPreferences ajustes;
    private List<String> lista;

    Claves(SharedPreferences a) { ajustes = a; }

    synchronized List<String> todas() {
        if (lista != null) return new ArrayList<>(lista);
        List<String> l = new ArrayList<>();
        String s = ajustes.getString("claves", null);
        if (s != null) try {
            byte[] b = Base64.decode(s, Base64.NO_WRAP);
            Cipher c = Cipher.getInstance(FORMA);
            c.init(Cipher.DECRYPT_MODE, llave(), new GCMParameterSpec(128, b, 0, 12));
            JSONArray a = new JSONArray(new String(c.doFinal(b, 12, b.length - 12), StandardCharsets.UTF_8));
            for (int i = 0; i < a.length(); i++) l.add(a.getString(i));
        } catch (GeneralSecurityException | java.io.IOException | JSONException | RuntimeException x) { Log.w("Raudal", "No se pudieron leer las contraseñas", x); }
        lista = l;
        return new ArrayList<>(l);
    }

    /** Pone la contraseña la primera. */
    synchronized void guardar(String clave) {
        List<String> l = todas();
        if (!l.isEmpty() && l.get(0).equals(clave)) return;
        l.remove(clave);
        l.add(0, clave);
        if (l.size() > MAX) l = new ArrayList<>(l.subList(0, MAX));
        try {
            Cipher c = Cipher.getInstance(FORMA);
            c.init(Cipher.ENCRYPT_MODE, llave());
            byte[] iv = c.getIV(), t = c.doFinal(new JSONArray(l).toString().getBytes(StandardCharsets.UTF_8)), b = Arrays.copyOf(iv, iv.length + t.length);
            System.arraycopy(t, 0, b, iv.length, t.length);
            ajustes.edit().putString("claves", Base64.encodeToString(b, Base64.NO_WRAP)).apply();
            lista = l;
        } catch (GeneralSecurityException | java.io.IOException | RuntimeException x) { Log.w("Raudal", "No se pudo guardar la contraseña", x); } // nunca se guarda sin cifrar
    }

    synchronized void olvidar() { lista = new ArrayList<>(); ajustes.edit().remove("claves").apply(); }

    private static Key llave() throws GeneralSecurityException, java.io.IOException {
        KeyStore k = KeyStore.getInstance("AndroidKeyStore");
        k.load(null);
        Key hay = k.getKey(ALIAS, null);
        if (hay != null) return hay;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }
}
