package es.yuanyo.calamartv;

import java.io.*;
import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.*;

/** Channels added by the user. Stored only in the app's private storage. */
public final class UserChannels {
  private static final Pattern EVENT_URL = Pattern.compile("^(https?://[^/?#]+)(/[^?#]*)?([?#].*)?$");

  private UserChannels() {}

  /** Returns the trimmed address if it is an http(s) URL with a host, otherwise null. */
  public static String normalize(String address) {
    if (address == null) return null;
    String trimmed = address.trim();
    try {
      URI uri = new URI(trimmed);
      String scheme = uri.getScheme();
      if (scheme == null) return null;
      scheme = scheme.toLowerCase(Locale.ROOT);
      if (!scheme.equals("http") && !scheme.equals("https")) return null;
      if (uri.getHost() == null || uri.getHost().isEmpty()) return null;
      String player = VideoResolver.channelPlayer(trimmed);
      return player == null ? OwnedIptvRoute.canonical(trimmed) : player;
    } catch (Exception invalid) {
      return null;
    }
  }

  /** Browsers accept literal brackets in player paths, but Java's URI requires them encoded. */
  static String normalizeEventSource(String address) {
    Matcher parts = EVENT_URL.matcher(address);
    if (!parts.matches()) return null;
    String path = parts.group(2), suffix = parts.group(3);
    String encoded = parts.group(1) + (path == null ? "" : path.replace("[", "%5B").replace("]", "%5D"))
        + (suffix == null ? "" : suffix);
    try {
      URI uri = URI.create(encoded);
      if (uri.getHost() == null || uri.getUserInfo() != null) return null;
      String player = VideoResolver.channelPlayer(encoded);
      return player == null ? OwnedIptvRoute.canonical(encoded) : player;
    } catch (IllegalArgumentException invalid) {
      return null;
    }
  }

  /** Media type hint from the path; null lets the player detect the container. */
  public static String kind(String address) {
    if (IptvOriginal.isOverflow(address)) return "ts";
    try {
      String path = new URI(address).getPath();
      if (path == null) return null;
      path = path.toLowerCase(Locale.ROOT);
      if (path.endsWith(".m3u8")) return "hls";
      if (path.endsWith(".mpd")) return "dash";
      if (path.endsWith(".ts")) return "ts";
      return null;
    } catch (Exception invalid) {
      return null;
    }
  }

  /**
   * True for an https page that publishes its own video sources (for example a web player). Such
   * channels are resolved and renewed from the page instead of being played as a media file.
   */
  public static boolean isPage(String address) {
    if (IptvOriginal.isOverflow(address)) return false;
    String url = normalize(address);
    if (url == null) return false;
    try {
      URI uri = new URI(url);
      if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
      String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
      if ((uri.getPort() == 8080 || path.startsWith("/live/")) && CastSource.castBridge(url)) return false;
      return !path.matches(".*\\.(ts|m3u8|m3u|mpd|mp4|webm|mkv)$");
    } catch (Exception invalid) {
      return false;
    }
  }

  public static JSONArray add(JSONArray channels, String name, String address)
      throws JSONException {
    return put(channels, -1, name, address);
  }

  public static JSONArray replace(JSONArray channels, int index, String name, String address)
      throws JSONException {
    if (index < 0 || index >= channels.length()) throw new JSONException("Canal inexistente");
    return put(channels, index, name, address);
  }

  private static JSONArray put(JSONArray channels, int index, String name, String address)
      throws JSONException {
    String url = normalize(address);
    if (url == null) throw new JSONException("Enlace no válido");
    String label = name == null ? "" : name.trim();
    if (label.isEmpty()) label = "Canal " + (index < 0 ? channels.length() + 1 : index + 1);
    JSONArray out = new JSONArray();
    for (int i = 0; i < channels.length(); i++)
      out.put(i == index ? entry(label, url) : channels.get(i));
    if (index < 0) out.put(entry(label, url));
    return out;
  }

  private static JSONObject entry(String name, String url) throws JSONException {
    return new JSONObject().put("name", name).put("url", url);
  }

  public static JSONArray remove(JSONArray channels, int index) {
    JSONArray out = new JSONArray();
    for (int i = 0; i < channels.length(); i++) if (i != index) out.put(channels.opt(i));
    return out;
  }

  /** Keeps only valid entries so a damaged file never breaks the channel list. */
  public static JSONArray decode(String raw) {
    JSONArray out = new JSONArray();
    try {
      JSONArray saved = new JSONArray(raw);
      for (int i = 0; i < saved.length(); i++) {
        JSONObject item = saved.optJSONObject(i);
        if (item == null) continue;
        String url = normalize(item.optString("url"));
        if (url == null) continue;
        String name = item.optString("name").trim();
        out.put(entry(name.isEmpty() ? "Canal " + (out.length() + 1) : name, url));
      }
    } catch (JSONException ignored) {
    }
    return out;
  }

  public static JSONArray load(File file) {
    if (!file.isFile()) return new JSONArray();
    try {
      return decode(Io.read(new FileInputStream(file)));
    } catch (IOException unreadable) {
      return new JSONArray();
    }
  }

  public static void save(File file, JSONArray channels) throws IOException {
    Io.save(file, channels.toString());
  }
}
