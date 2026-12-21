package es.yuanyo.calamartv;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Player-page links supported inside the Android video screen. */
final class ProviderPlayers {
  private static final Pattern VIDEO_ID = Pattern.compile("(?:^|&)video=[A-Za-z0-9]{5,32}(?:&|$)");
  private static final Pattern DM_PLAYER = Pattern.compile("/player(?:/[A-Za-z0-9]{2,24})?\\.html");
  private static final Pattern DM_VIDEO = Pattern.compile("/(?:embed/)?video/([A-Za-z0-9]{5,32})(?:_[^/]*)?/?");
  private static final Pattern DM_SHORT = Pattern.compile("/([A-Za-z0-9]{5,32})/?");
  private static final String VIDARA_CODE = "[A-Za-z0-9_-]{8,24}";
  private static final Pattern VIDARA_VIDEO = Pattern.compile("/(?:v/|e/)?(" + VIDARA_CODE + ")/?");
  private static final String VIDARA_PLAYBACK = "https://calamarmenciano.es/calamar-vidara.php?code=";

  private ProviderPlayers() {}

  private static URI https(String address) {
    try {
      URI uri = URI.create(address.trim());
      return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null
          && uri.getUserInfo() == null && uri.getPort() == -1 ? uri : null;
    } catch (RuntimeException invalid) { return null; }
  }

  static String dailymotion(String address) {
    URI uri = https(address);
    if (uri == null) return null;
    String host = uri.getHost().toLowerCase(Locale.ROOT);
    if (host.equals("geo.dailymotion.com") && DM_PLAYER.matcher(uri.getPath()).matches()
        && uri.getRawQuery() != null && VIDEO_ID.matcher(uri.getRawQuery()).find()) {
      return "https://geo.dailymotion.com" + uri.getRawPath() + "?" + uri.getRawQuery();
    }
    Matcher match;
    if (host.equals("dai.ly")) match = DM_SHORT.matcher(uri.getPath());
    else if (host.equals("dailymotion.com") || host.equals("www.dailymotion.com")) match = DM_VIDEO.matcher(uri.getPath());
    else return null;
    return match.matches() ? "https://www.dailymotion.com/embed/video/" + match.group(1) : null;
  }

  static String vidara(String address) {
    URI uri = https(address);
    if (uri == null || !uri.getHost().toLowerCase(Locale.ROOT).matches("(?:www\\.)?(?:vidara\\.(?:to|so)|vidaraa\\.cc)")) return null;
    Matcher match = VIDARA_VIDEO.matcher(uri.getPath());
    return match.matches() ? "https://vidara.to/e/" + match.group(1) : null;
  }

  static String vidaraStream(String address) {
    String page = vidara(address);
    return page == null ? null : VIDARA_PLAYBACK + page.substring(page.lastIndexOf('/') + 1) + "&hls=1";
  }

  static boolean isVidaraStream(String address) {
    return address != null && address.startsWith(VIDARA_PLAYBACK)
        && address.substring(VIDARA_PLAYBACK.length()).matches(VIDARA_CODE + "&hls=1");
  }

  static final String ZICO_EMBED_HOST = "zicotv.gcorecdn.com";
  private static final String AGENDA_FRAME_PAGE = SportsCatalog.WEB + "zico-player.html#official/";
  private static final Pattern AGENDA_PLAYER = Pattern.compile("/api/player/([1-9][0-9]{0,15})");

  /** Same strict published-iframe rule as web/zico-channel.js, without a relay or token. */
  static String agendaFrame(String address) {
    if (address == null || !address.matches("https://(?:bp\\.zicotv\\.cc|zicotv\\.cc|zicotv\\.gcorecdn\\.com|zicotvgo\\.sbs)/api/player/[1-9][0-9]{0,15}")) return null;
    URI uri = https(address);
    if (uri == null) return null;
    String host = uri.getHost();
    String origin = host.equals("bp.zicotv.cc") ? "bp" :
        host.equals("zicotv.cc") ? "main" : host.equals(ZICO_EMBED_HOST) ? "cdn" :
        host.equals("zicotvgo.sbs") ? "go" : null;
    Matcher id = AGENDA_PLAYER.matcher(uri.getRawPath());
    return origin != null && id.matches() ? AGENDA_FRAME_PAGE + origin + "/" + id.group(1) : null;
  }

  static boolean isAgendaFrame(String address) {
    return address != null && address.startsWith(AGENDA_FRAME_PAGE)
        && address.substring(AGENDA_FRAME_PAGE.length()).matches("(?:bp|main|cdn|go)/[1-9][0-9]{0,15}");
  }
  private static final Pattern ZICO_CHANNEL = Pattern.compile("/(?:api/player|channels)/([1-9][0-9]{0,15})/?");

  /** Load the official iframe from Calamar TV’s authorised web origin. */
  static String zicoFramePage(String address) { return zicoFramePage(address, null); }

  static String zicoFramePage(String address, String event) {
    if (isAgendaFrame(address)) return address;
    URI uri = https(address);
    if (uri == null) return null;
    Matcher channel = ZICO_CHANNEL.matcher(uri.getRawPath());
    if (!channel.matches()) return null;
    String wrapper = SportsCatalog.WEB + "zico-player.html#";
    String host = uri.getHost().toLowerCase(Locale.ROOT);
    if (ZICO_EMBED_HOST.equals(host)) return wrapper + channel.group(1);
    if (!host.equals("bp.zicotv.cc") && !host.equals("zicotv.cc")) return null;
    String fragment = wrapper + "premium/" + channel.group(1);
    String proof = uri.getRawQuery();
    if (proof != null && proof.matches("(?:ct_event=[0-9]{1,16}&ct_sig=[a-f0-9]{32}|st=[A-Za-z0-9_.~%+=/-]{16,8192})"))
      return fragment + "?" + proof;
    URI origin = https(event);
    if (origin != null && (origin.getHost().equalsIgnoreCase("bp.zicotv.cc") || origin.getHost().equalsIgnoreCase("zicotv.cc"))) {
      Matcher eventId = Pattern.compile("/events/([0-9]{1,16})/?").matcher(origin.getRawPath());
      if (eventId.matches()) return fragment + "?event=" + eventId.group(1);
    }
    return fragment;
  }

  static String embed(String address) { return dailymotion(address); }
}
