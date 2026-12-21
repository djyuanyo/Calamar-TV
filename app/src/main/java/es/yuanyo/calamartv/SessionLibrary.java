package es.yuanyo.calamartv;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.LinkedHashSet;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reader for the staged private catalogue; no fallback to the legacy public collection. */
final class SessionLibrary {
  private static final String DOCS = Library.DOCS.replace("/calamarLibrary/", "/calamarPrivateLibrary/");
  private static final String MEDIA = "https://video.calamarmenciano.es/vod-media/";
  private static final List<String> SECTIONS = Arrays.asList("movies", "series", "documentaries");
  private static final List<String> RAW = Arrays.asList("url", "mirrors", "link", "source", "sources", "file", "files", "folderSources");
  private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{20,80}");

  static boolean enabled(JSONObject custom) {
    return custom != null && Boolean.TRUE.equals(custom.opt("librarySessionOnly"));
  }

  static String scope(Context context, JSONObject custom) {
    if (!enabled(custom)) return "legacy";
    String uid = PrivateVodTransport.currentUid(context.getApplicationContext());
    return uid == null ? "private:" : "private:" + uid;
  }

  static Library.Data downloadScoped(Context context, String scope) throws IOException, JSONException {
    return "legacy".equals(scope) ? Library.download() : download(context, scope.substring("private:".length()));
  }

  static Library.Data download(Context context, String uid) throws IOException, JSONException {
    String token = PrivateVodTransport.currentToken(context.getApplicationContext(), uid);
    if (token == null) throw new IOException("Inicia sesión para ver el catálogo.");
    JSONObject index = part("index", token);
    String revision = index.optString("revision");
    JSONObject counts = index.optJSONObject("sections");
    if (revision.isEmpty() || counts == null || counts.length() == 0) throw new IOException("Índice privado no válido.");
    JSONObject sections = new JSONObject();
    int total = 0;
    for (java.util.Iterator<String> keys = counts.keys(); keys.hasNext();) {
      String section = keys.next();
      int count = counts.getInt(section);
      if (!SECTIONS.contains(section) || count < 0 || count > 80 || (total += count) > 100)
        throw new IOException("Índice privado no válido.");
      JSONArray items = new JSONArray();
      for (int n = 0; n < count; n++) {
        JSONObject page = part(section + "-" + n, token);
        if (!revision.equals(page.optString("revision"))) throw new IOException("El catálogo cambió; vuelve a abrirlo.");
        JSONArray list = page.getJSONArray("items");
        for (int i = 0; i < list.length(); i++) {
          JSONObject item = list.getJSONObject(i);
          attach(item);
          if ("tv".equals(item.optString("kind"))) {
            JSONArray episodes = item.getJSONArray("episodes");
            for (int j = 0; j < episodes.length(); j++) attach(episodes.getJSONObject(j));
          }
          items.put(item);
        }
      }
      sections.put(section, items);
    }
    if (!uid.equals(PrivateVodTransport.currentUid(context))) throw new IOException("La sesión ha cambiado.");
    return new Library.Data(new JSONObject().put("sections", sections));
  }

  private static void attach(JSONObject value) throws IOException, JSONException {
    for (String key : RAW) if (value.has(key)) throw new IOException("El catálogo privado contiene una fuente directa.");
    LinkedHashSet<String> ids = new LinkedHashSet<>();
    if (value.has("mediaId")) ids.add(idValue(value.getString("mediaId")));
    if (value.has("mediaMirrors")) {
      JSONArray extra = value.getJSONArray("mediaMirrors");
      if (extra.length() > 9) throw new IOException("Demasiadas fuentes privadas.");
      for (int i = 0; i < extra.length(); i++) ids.add(idValue(extra.getString(i)));
    }
    if (!ids.isEmpty()) {
      ArrayList<String> urls = new ArrayList<>();
      for (String id : ids) urls.add(MEDIA + id + "/manifest.m3u8");
      value.put("url", urls.remove(0));
      value.put("mirrors", new JSONArray(urls));
    }
  }
  private static String idValue(String id) throws IOException {
    if (!ID.matcher(id).matches()) throw new IOException("Identificador de vídeo privado no válido.");
    return id;
  }
  private static JSONObject part(String name, String token) throws IOException, JSONException {
    HttpURLConnection conn = (HttpURLConnection) new URL(DOCS + name).openConnection();
    conn.setInstanceFollowRedirects(false);
    conn.setConnectTimeout(10000);
    conn.setReadTimeout(20000);
    conn.setUseCaches(false);
    conn.setRequestProperty("Accept", "application/json");
    conn.setRequestProperty("Authorization", "Bearer " + token);
    try {
      if (conn.getResponseCode() != 200) throw new IOException("No se pudo leer el catálogo privado con esta sesión.");
      try (InputStream input = conn.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
        byte[] chunk = new byte[8192];
        for (int read; (read = input.read(chunk)) != -1;) {
          if (bytes.size() + read > 3_000_000) throw new IOException("Documento de catálogo demasiado grande.");
          bytes.write(chunk, 0, read);
        }
        JSONObject envelope = new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
        return new JSONObject(envelope.getJSONObject("fields").getJSONObject("json").getString("stringValue"));
      }
    } finally { conn.disconnect(); }
  }
  private SessionLibrary() {}
}
