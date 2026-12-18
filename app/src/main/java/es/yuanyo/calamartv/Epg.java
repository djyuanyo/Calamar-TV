package es.yuanyo.calamartv;

import java.io.*;
import java.net.*;
import java.text.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.zip.GZIPInputStream;
import okhttp3.*;
import org.xmlpull.v1.*;

final class Epg {
  static final String TDT = "https://www.tdtchannels.com/epg/TV.xml.gz";
  private static final long MAX_BYTES = 48L * 1024 * 1024;
  private static final String DATE = "[0-9]{14}(?: [+-][0-9]{4})?";

  private static final OkHttpClient HTTP = new OkHttpClient.Builder()
      .proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
      .connectTimeout(7, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS)
      .callTimeout(22, TimeUnit.SECONDS).dns(host -> {
        List<InetAddress> addresses = Dns.SYSTEM.lookup(host);
        for (InetAddress ip : addresses) if (!publicAddress(ip))
          throw new UnknownHostException("La guía no es pública");
        return addresses;
      }).build();

  static HttpUrl url(String raw) {
    if (raw == null || raw.length() > 2000) return null;
    HttpUrl link = HttpUrl.parse(raw);
    if (link == null || !link.isHttps() || link.port() != 443 || !link.username().isEmpty()
        || !link.password().isEmpty() || link.fragment() != null || link.query() != null) return null;
    String host = link.host();
    return host.indexOf('.') >= 0 && !host.endsWith(".") && !host.endsWith(".local")
        && !host.endsWith(".internal") && !host.matches("[0-9.]+") ? link : null;
  }

  static boolean publicAddress(InetAddress ip) {
    if (ip.isAnyLocalAddress() || ip.isLinkLocalAddress() || ip.isLoopbackAddress()
        || ip.isSiteLocalAddress() || ip.isMulticastAddress()) return false;
    byte[] b = ip.getAddress();
    int a = b[0] & 255, second = b[1] & 255;
    if (b.length == 16) return (a & 0xe0) == 0x20 && !(a == 0x20 && second == 0x02);
    return a > 0 && a < 224 && !(a == 100 && second >= 64 && second < 128)
        && !(a == 192 && (second == 0 || second == 168)) && !(a == 198 && (second == 18 || second == 19));
  }

  static final class Programme {
    final String title, subtitle;
    final long start, end;
    Programme(String title, long start, long end) { this(title, "", start, end); }
    Programme(String title, String subtitle, long start, long end) {
      this.title = title; this.subtitle = subtitle; this.start = start; this.end = end;
    }
    boolean airs(long now) { return start <= now && now < end; }
    int progress(long now) { return (int) Math.max(0, Math.min(100, 100.0 * (now - start) / (end - start))); }
  }

  static Programme now(Map<String, List<Programme>> guide, String id, long time) {
    List<Programme> list = guide.get(id);
    Programme match = null;
    if (list != null) for (Programme p : list) {
      if (p.airs(time) && (match == null || p.start > match.start)) match = p;
    }
    return match;
  }

  /** True only when this channel has real XMLTV programmes overlapping the selected day. */
  static boolean hasProgramme(Map<String, List<Programme>> guide, String id, long start, long end) {
    List<Programme> programmes = guide == null ? null : guide.get(id);
    if (programmes != null) for (Programme p : programmes)
      if (p.end > p.start && p.start < end && p.end > start) return true;
    return false;
  }

  /** The live programme first, then future starts within the next 24 hours, in broadcast order. */
  static List<Programme> upcoming(Map<String, List<Programme>> guide, String id, long time) {
    List<Programme> listings = guide.get(id);
    if (listings == null || listings.isEmpty()) return Collections.emptyList();
    List<Programme> result = new ArrayList<>();
    long horizon = time + TimeUnit.HOURS.toMillis(24);
    Programme current = now(guide, id, time);
    for (Programme p : listings)
      if (p.start > time && p.start <= horizon && p.end > p.start) result.add(p);
    result.sort(Comparator.comparingLong(p -> p.start));
    if (current != null) result.add(0, current);
    return result;
  }

  static Map<String, List<Programme>> fetch(HttpUrl url, long time) throws Exception {
    try (Response response = HTTP.newCall(new Request.Builder().url(url).get().build()).execute()) {
      ResponseBody body = response.body();
      if (!response.isSuccessful() || body == null || body.contentLength() > MAX_BYTES)
        throw new IOException("Guía no disponible");
      return parse(new BufferedInputStream(new Bounded(body.byteStream())), time);
    }
  }

  static long timestamp(String raw) {
    if (raw == null) return -1;
    raw = raw.trim();
    if (!raw.matches(DATE)) return -1;
    SimpleDateFormat f = new SimpleDateFormat("yyyyMMddHHmmss Z", Locale.ROOT);
    f.setLenient(false);
    try { return f.parse(raw.length() == 14 ? raw + " +0000" : raw).getTime(); }
    catch (ParseException ignored) { return -1; }
  }

  /** Madrid calendar days, including daylight-saving changes. */
  static long[] dayWindow(long now, int offset) {
    java.util.Calendar day = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("Europe/Madrid"));
    day.setTimeInMillis(now);
    day.set(java.util.Calendar.HOUR_OF_DAY, 0);
    day.set(java.util.Calendar.MINUTE, 0);
    day.set(java.util.Calendar.SECOND, 0);
    day.set(java.util.Calendar.MILLISECOND, 0);
    day.add(java.util.Calendar.DATE, offset);
    long start = day.getTimeInMillis();
    day.add(java.util.Calendar.DATE, 1);
    return new long[]{start, day.getTimeInMillis()};
  }

  static Map<String, List<Programme>> parse(BufferedInputStream stream, long time) throws Exception {
    stream.mark(2);
    boolean gzip = stream.read() == 0x1f && stream.read() == 0x8b;
    stream.reset();
    try (InputStream input = new Bounded(gzip ? new GZIPInputStream(stream) : stream)) {
      XmlPullParser parser = XmlPullParserFactory.newInstance().newPullParser();
      if (parser.getFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL))
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false);
      parser.setInput(input, null);
      Map<String, List<Programme>> guide = new HashMap<>();
      boolean tv = false;
      int retained = 0;
      long begin = dayWindow(time, 0)[0], horizon = dayWindow(time, 1)[1];
      String id = null, title = "", subtitle = "";
      long start = 0, end = 0;
      boolean readingTitle = false, readingSubtitle = false;
      for (int type; (type = parser.nextToken()) != XmlPullParser.END_DOCUMENT;) {
        if (type == XmlPullParser.DOCDECL) {
          String declaration = parser.getText();
          // The standard XMLTV feed declares its DTD. It is not fetched or evaluated.
          if (declaration == null || !declaration.matches("\\s*tv\\s+SYSTEM\\s+['\"]xmltv\\.dtd['\"]\\s*"))
            throw new IOException("DTD no permitida");
        } else if (type == XmlPullParser.START_TAG) {
          if (parser.getDepth() == 1) {
            if (!"tv".equals(parser.getName())) throw new IOException("No es XMLTV");
            tv = true;
          } else if (parser.getDepth() == 2 && "programme".equals(parser.getName())) {
            id = parser.getAttributeValue(null, "channel");
            start = timestamp(parser.getAttributeValue(null, "start"));
            end = timestamp(parser.getAttributeValue(null, "stop"));
            title = "";
            subtitle = "";
            if (id == null || id.length() > 160 || start < 0 || end <= start || end <= begin
                || start >= horizon) id = null;
          } else if (parser.getDepth() == 3 && id != null && title.isEmpty() && "title".equals(parser.getName())) {
            readingTitle = true;
          } else if (parser.getDepth() == 3 && id != null && subtitle.isEmpty() && "sub-title".equals(parser.getName())) {
            readingSubtitle = true;
          }
        } else if (readingTitle && (type == XmlPullParser.TEXT || type == XmlPullParser.CDSECT
            || type == XmlPullParser.ENTITY_REF) && parser.getText() != null && title.length() < 240) {
          String chunk = parser.getText();
          title += chunk.substring(0, Math.min(chunk.length(), 240 - title.length()));
        } else if (readingSubtitle && (type == XmlPullParser.TEXT || type == XmlPullParser.CDSECT
            || type == XmlPullParser.ENTITY_REF) && parser.getText() != null && subtitle.length() < 150) {
          String chunk = parser.getText();
          subtitle += chunk.substring(0, Math.min(chunk.length(), 150 - subtitle.length()));
        } else if (type == XmlPullParser.END_TAG) {
          if (parser.getDepth() == 3 && "title".equals(parser.getName())) readingTitle = false;
          if (parser.getDepth() == 3 && "sub-title".equals(parser.getName())) readingSubtitle = false;
          if (parser.getDepth() == 2 && "programme".equals(parser.getName())) {
            if (id != null && !title.trim().isEmpty()) {
              if (++retained > 60000) throw new IOException("Demasiados programas");
              guide.computeIfAbsent(id, key -> new ArrayList<>()).add(new Programme(title.trim(), subtitle.trim(), start, end));
            }
            id = null;
          }
        }
      }
      if (!tv) throw new IOException("No es XMLTV");
      return guide;
    }
  }

  private static final class Bounded extends FilterInputStream {
    private long remaining = MAX_BYTES;
    Bounded(InputStream in) { super(in); }
    @Override public int read() throws IOException {
      if (remaining <= 0) throw new IOException("Guía demasiado grande");
      int read = in.read();
      if (read >= 0) --remaining;
      return read;
    }
    @Override public int read(byte[] b, int offset, int len) throws IOException {
      if (remaining <= 0) throw new IOException("Guía demasiado grande");
      int n = in.read(b, offset, (int) Math.min(remaining, len));
      if (n > 0) remaining -= n;
      return n;
    }
  }
}
