package es.yuanyo.calamartv;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Playback addresses shared by the library, the player and Cast. Keep opaque Drive tokens intact. */
final class LibraryRoutes {
  static final String LULU_ENDPOINT = "https://calamarmenciano.es/calamar-lulu.php";
  private static final String DRIVE_ENDPOINT = "https://video.calamarmenciano.es/calamar-drive.php?";
  private static final Pattern LULU_HOST = Pattern.compile(
      "(?:www\\.)?(?:(?:lplaygo|luplaylu)\\.com|(?:lulustream|luluvdoo?|luluvido|luluvid|lulu)\\.(?:com|st|to|net|org|io|live|pw))");
  private static final Pattern LULU_PATH = Pattern.compile("^/(?:e/|d/|v/)?([A-Za-z0-9]{8,20})(?:\\.html)?/?$");

  private LibraryRoutes() {}

  private static URI https(String address) {
    if (address == null) return null;
    try {
      URI u = URI.create(address.trim());
      return "https".equalsIgnoreCase(u.getScheme()) && u.getHost() != null
          && u.getUserInfo() == null && u.getPort() == -1 ? u : null;
    } catch (IllegalArgumentException invalid) { return null; }
  }

  static String luluCode(String address) {
    URI u = https(address);
    if (u == null || !LULU_HOST.matcher(u.getHost().toLowerCase(Locale.ROOT)).matches()) return null;
    Matcher path = LULU_PATH.matcher(u.getRawPath());
    return path.matches() ? path.group(1) : null;
  }

  static String luluEmbed(String address) {
    String code = luluCode(address);
    return code == null ? null : "https://luplaylu.com/e/" + code;
  }

  static String luluHosting(String address) {
    String code = luluCode(address);
    return code == null ? null : LULU_ENDPOINT + "?code=" + code + "&hls=1";
  }

  static String luluCatalogLink(String address) {
    String code = luluCode(address);
    if (code == null) return address;
    URI uri = https(address);
    return "https://luplaylu.com/d/" + code
        + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery())
        + (uri.getRawFragment() == null ? "" : "#" + uri.getRawFragment());
  }

  static String catalogUrl(String original, String updated) {
    String updatedCode = luluCode(updated), originalCode = luluCode(original);
    if (originalCode != null) return luluCatalogLink(original);
    if (updatedCode != null && (original == null || original.trim().isEmpty())) return luluCatalogLink(updated);
    String migratedDrive = drive(original, false);
    return migratedDrive != null ? migratedDrive : original;
  }

  static boolean unsupportedTracks(boolean audioPresent, boolean audioSupported,
      boolean videoPresent, boolean videoSupported) {
    return (audioPresent && !audioSupported) || (videoPresent && !videoSupported);
  }

  static String drive(String address, boolean compatible) {
    URI u = https(address);
    if (u == null || !"/calamar-drive.php".equals(u.getRawPath()) || u.getRawQuery() == null) return null;
    String host = u.getHost().toLowerCase(Locale.ROOT);
    if (!host.equals("calamarmenciano.com") && !host.equals("www.calamarmenciano.com")
        && !host.equals("video.calamarmenciano.com") && !host.equals("calamarmenciano.es")
        && !host.equals("www.calamarmenciano.es") && !host.equals("video.calamarmenciano.es")) return null;
    String id = null, token = null;
    for (String part : u.getRawQuery().split("&")) {
      if (part.matches("id=[A-Za-z0-9_-]{1,200}")) {
        if (id != null) return null;
        id = part;
      } else if (part.matches("v=[A-Za-z0-9_-]{40,2048}")) {
        if (token != null) return null;
        token = part;
      } else if (part.equals("hls=1")) compatible = true;
    }
    return id == null || token == null ? null : DRIVE_ENDPOINT + id + "&" + token + (compatible ? "&hls=1" : "");
  }
}
