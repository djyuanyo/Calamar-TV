package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class TvChannelGuideTest {
  private Catalog.Channel channel(String id, String label, boolean event, String source) throws Exception {
    JSONObject json = new JSONObject().put("id", id).put("name", label).put("event", event)
        .put("streams", new JSONArray().put(source));
    return new Catalog.Channel(json, false);
  }

  @Test public void numberingUsesNativeChannelsAndDoesNotDependOnInputOrder() throws Exception {
    String hls = "https://example.com/index.m3u8";
    Catalog.Channel twelve = channel("b", "Liga 12", false, hls);
    Catalog.Channel two = channel("a", "Liga 2", false, hls);
    Catalog.Channel web = channel("web", "A solo web", false, "");
    Catalog.Channel event = channel("event", "A directo", true, hls);
    List<Catalog.Channel> source = new ArrayList<>(Arrays.asList(twelve, event, web, two));
    TvChannelGuide.Snapshot first = new TvChannelGuide.Snapshot(source, null);
    Collections.reverse(source);
    TvChannelGuide.Snapshot second = new TvChannelGuide.Snapshot(source, null);
    assertEquals(2, first.entries.size());
    assertEquals("a", first.find(1).channel.id);
    assertEquals(first.find("a").number, second.find("a").number);
    assertEquals(first.find("b").number, second.find("b").number);
    assertEquals(2, first.find("b").number);
    assertNull(first.find(0));
    assertNull(first.find(3));
    assertNull(first.find("event"));
    assertNull(first.find("web"));
  }

  @Test public void guideStartsWithLiveAndKeepsOnlyTheNext24Hours() {
    long hour = 3600_000L, now = 15 * hour;
    Epg.Programme passed = new Epg.Programme("Before", now - 2*hour, now);
    Epg.Programme otherOverlap = new Epg.Programme("Long overlap", now - hour, now + hour);
    Epg.Programme current = new Epg.Programme("Live", now - 5, now + 15);
    Epg.Programme next = new Epg.Programme("Next", now+15, now+hour);
    Epg.Programme later = new Epg.Programme("Later", now+hour, now+2*hour);
    Epg.Programme outside = new Epg.Programme("Too far", now+25*hour, now+26*hour);
    Map<String, List<Epg.Programme>> guide = Collections.singletonMap("tv",
        Arrays.asList(later, otherOverlap, outside, passed, next, current));
    assertEquals(Arrays.asList(current, next, later), Epg.upcoming(guide, "tv", now));
    assertTrue(Epg.upcoming(guide, "missing", now).isEmpty());
    assertEquals(Arrays.asList(next, later), Epg.upcoming(guide, "tv", now+20));
  }
}
