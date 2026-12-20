package es.yuanyo.calamartv;

import java.io.IOException;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Only protected Calamar media may receive a Firebase session credential. */
final class PrivateVodRequest {
  private static final String HOST = "video.calamarmenciano.es";
  private static final Pattern PATH = Pattern.compile(
      "/vod-media/[A-Za-z0-9_-]{20,80}/(?:manifest\\.m3u8|media|segment/(?:[0-9]{1,5}\\.ts|(?:init|[0-9]{1,9})\\.m4s))");
  private static final Pattern TOKEN = Pattern.compile(
      "[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");

  interface Session { String token() throws IOException; }

  static boolean accepts(String address) {
    try {
      URI uri = URI.create(address);
      return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
          && uri.getPort() == -1 && uri.getRawUserInfo() == null && uri.getRawQuery() == null
          && uri.getRawFragment() == null && PATH.matcher(uri.getRawPath()).matches();
    } catch (IllegalArgumentException | NullPointerException e) {
      return false;
    }
  }

  static Map<String, String> headers(String address, Map<String, String> previous, Session session)
      throws IOException {
    if (!accepts(address)) throw new IOException("Ruta de vídeo privado no válida.");
    String token = session.token();
    if (token == null || token.length() > 8192 || !TOKEN.matcher(token).matches()) {
      throw new IOException("Inicia sesión en Calamar TV para ver este vídeo.");
    }
    Map<String, String> result = new LinkedHashMap<>();
    previous.forEach((name, value) -> {
      if (!name.equalsIgnoreCase("Authorization") && !name.equalsIgnoreCase("Cookie")
          && !name.equalsIgnoreCase("Referer")) result.put(name, value);
    });
    result.put("Authorization", "Bearer " + token);
    return result;
  }

  private PrivateVodRequest() {}
}
