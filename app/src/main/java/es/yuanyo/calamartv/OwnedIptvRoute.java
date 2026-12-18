package es.yuanyo.calamartv;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only the first-party managed HLS playlist can be rehomed without changing the saved source identity. */
final class OwnedIptvRoute {
  static final String BASE = "https://video.calamarmenciano.es/iptv-hls/";
  private static final Pattern MANAGED = Pattern.compile(
      "https://video\\.calamarmenciano\\.(?:es|com)/iptv-hls/([a-f0-9]{32})/index\\.m3u8");

  private OwnedIptvRoute() {}

  static String key(String address) {
    Matcher match = MANAGED.matcher(address == null ? "" : address);
    return match.matches() ? match.group(1) : null;
  }

  static String canonical(String address) {
    String key = key(address);
    return key == null ? address : BASE + key + "/index.m3u8";
  }
}
