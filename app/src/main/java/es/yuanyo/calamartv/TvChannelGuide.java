package es.yuanyo.calamartv;

import android.content.Context;
import android.content.Intent;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import okhttp3.HttpUrl;
import org.json.JSONObject;

/** Remote numbers follow the complete native TV catalog in category order, independent of filters or EPG. */
final class TvChannelGuide {
  static final class Entry {
    final Catalog.Channel channel;
    final int number;
    final HttpUrl guide;
    final String share;

    Entry(Catalog.Channel channel, int number, HttpUrl guide, String share) {
      this.channel = channel;
      this.number = number;
      this.guide = guide;
      this.share = share;
    }

    String label() { return number + " · " + channel.name; }

    Intent intent(Context context) {
      ArrayList<String> sources = AppSources.forAndroid(channel.streams);
      if (sources.isEmpty()) return null;
      Intent next = new Intent(context, NativePlayerActivity.class)
          .putExtra("title", channel.name)
          .putStringArrayListExtra("channel_streams", sources)
          .putStringArrayListExtra(AppSources.CONFIGURED_LINKS, AppSources.configured(channel.streams))
          .putExtra("audience_target", AudienceModel.target(false, channel.id))
          .putExtra("audience_channel", channel.id);
      if (UserChannels.isPage(sources.get(0))) next.putExtra("page_url", sources.get(0));
      else next.putStringArrayListExtra("media_urls", sources);
      if (guide != null) next.putExtra("epg_url", guide.toString()).putExtra("epg_id", channel.epgId);
      if (share != null) next.putExtra("share_url", share);
      return next;
    }
  }

  static final class Snapshot {
    final List<Entry> entries;
    private final Map<String, Entry> byId;
    Snapshot(List<Catalog.Channel> channels, JSONObject custom) {
      List<Catalog.Channel> sorted = new ArrayList<>();
      Comparator<Catalog.Channel> channelOrder = Comparator
          .comparing((Catalog.Channel c) -> c.name, Catalog.channelNameOrder()).thenComparing(c -> c.id);
      for (List<Catalog.Channel> bucket : Catalog.groups(channels, custom).values()) {
        bucket.sort(channelOrder);
        sorted.addAll(bucket);
      }
      // Stable sort: Generalistas first, Adultos last, all other categories preserve admin order.
      sorted.sort(Comparator.comparingInt(TvChannelGuide::categoryPosition));
      Map<String, String> slugs = Catalog.slugs(channels);
      Map<String, Entry> indexed = new LinkedHashMap<>();
      for (Catalog.Channel channel : sorted) {
        if (channel.event || channel.id.isEmpty() || channel.pending || indexed.containsKey(channel.id)
            || AppSources.forAndroid(channel.streams).isEmpty()) continue;
        String slug = slugs.get(channel.id);
        indexed.put(channel.id, new Entry(channel, indexed.size() + 1, guideUrl(channel, custom),
            slug == null ? null : SportsCatalog.SHARE_WEB + "canal/" + slug + "/"));
      }
      byId = Collections.unmodifiableMap(indexed);
      entries = Collections.unmodifiableList(new ArrayList<>(indexed.values()));
    }
    List<Entry> guideEntries() {
      List<Entry> result = new ArrayList<>();
      for (Entry entry : entries) if (entry.guide != null) result.add(entry);
      return result;
    }
    Entry find(String id) { return byId.get(id); }
    Entry find(int number) {
      return number > 0 && number <= entries.size() ? entries.get(number - 1) : null;
    }
  }

  private static int categoryPosition(Catalog.Channel channel) {
    if (MobileLibrary.adultChannel(channel)) return 2;
    if (SearchText.key(channel.category).matches("generalistas?")
        || SearchText.key(channel.group).matches("generalistas?")) return 0;
    return 1;
  }

  private static List<Catalog.Channel> lastCatalog;
  private static JSONObject lastCustom;
  private static volatile Snapshot latest;
  private TvChannelGuide() {}

  static synchronized void remember(List<Catalog.Channel> channels, JSONObject custom) {
    if (channels == lastCatalog && custom == lastCustom && latest != null) return;
    latest = new Snapshot(channels, custom);
    lastCatalog = channels;
    lastCustom = custom;
  }

  static Snapshot snapshot() { return latest; }

  static int number(String channelId) {
    Snapshot snapshot = latest;
    Entry entry = snapshot == null ? null : snapshot.find(channelId);
    return entry == null ? 0 : entry.number;
  }

  /** Process recreation may restore the player without restoring its original catalog activity. */
  static Snapshot restore(Context context) {
    Snapshot snapshot = latest;
    if (snapshot != null) return snapshot;
    try {
      JSONObject tdt = new JSONObject(Io.read(context.getAssets().open("tdt.json")));
      JSONObject custom = new JSONObject(Io.read(context.getAssets().open("custom.json")));
      File t = new File(context.getFilesDir(), "catalog-tdt.json");
      File c = new File(context.getFilesDir(), "catalog-custom.json");
      if (t.isFile() && c.isFile()) try {
        JSONObject savedTdt = new JSONObject(Io.read(new FileInputStream(t)));
        JSONObject savedCustom = new JSONObject(Io.read(new FileInputStream(c)));
        tdt = savedTdt;
        custom = savedCustom;
      } catch (Exception ignored) { /* Fall back to the packaged pair. */ }
      JSONObject shared = SharedCatalog.cached(context);
      if (shared != null) custom = shared;
      return new Snapshot(Catalog.merge(tdt, custom), custom);
    } catch (Exception ignored) { return new Snapshot(Collections.emptyList(), null); }
  }

  static HttpUrl guideUrl(Catalog.Channel channel, JSONObject custom) {
    if (channel.event || channel.epgId.isEmpty() || channel.epgId.length() > 160) return null;
    String address = channel.epgUrl;
    boolean enabled = custom != null && Boolean.TRUE.equals(custom.opt("tdtEpgEnabled"));
    if (address.isEmpty() && !channel.own && enabled) address = custom.optString("tdtEpgUrl", "").trim();
    HttpUrl url = Epg.url(address);
    return url == null || (!enabled && "www.tdtchannels.com".equals(url.host())) ? null : url;
  }
}
