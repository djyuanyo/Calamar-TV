package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class MobileCatalogArtworkTest {
  @Test public void lowerNavigationOnlyShowsTheFourApprovedMobileDestinations() {
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = false;
          activity.custom.put("libraryVisible", true);
          activity.mode = "Inicio";
          activity.home();
          LinearLayout bar = (LinearLayout) activity.root.getChildAt(activity.root.getChildCount() - 1);
          assertEquals(4, bar.getChildCount());
          assertEquals("Inicio, seleccionada", bar.getChildAt(0).getContentDescription().toString());
          assertEquals("TV", bar.getChildAt(1).getContentDescription().toString());
          assertEquals("Películas", bar.getChildAt(2).getContentDescription().toString());
          assertEquals("Series", bar.getChildAt(3).getContentDescription().toString());
          bar.getChildAt(1).performClick();
          assertEquals("TV", activity.mode);
          assertTrue(hasDescription(activity.list, "Canal 0. Reproducir. Mantén pulsado para cambiar favoritos"));
        } catch (org.json.JSONException failure) { throw new AssertionError(failure); }
      });
    }
  }

  @Test public void providerGuideEntriesOpenPlayableChannelsButNeverShowEpgOnlyEntries() {
    android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
    android.app.Instrumentation.ActivityMonitor player = remote.addMonitor(NativePlayerActivity.class.getName(), null, true);
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = false;
          activity.mode = "TV";
          String url = "https://epg.example.org/test.xml";
          activity.channels = java.util.Arrays.asList(
              new Catalog.Channel(new org.json.JSONObject().put("id", "playable").put("name", "Canal con señal")
                  .put("epgId", "a").put("epgUrl", url)
                  .put("streams", new org.json.JSONArray().put("https://example.org/live.m3u8")), true),
              new Catalog.Channel(new org.json.JSONObject().put("id", "guide-only").put("name", "Canal sin señal")
                  .put("epgId", "b").put("epgUrl", url).put("web", "https://example.org/listing"), true));
          seedGuide(activity, url);
          activity.home();
          View row = describedContaining(activity.list, "Próximo con señal, ver Canal con señal");
          assertNotNull(row);
          assertNull(describedContaining(activity.list, "Próximo sin señal"));
          assertTrue(row.performClick());
        } catch (Exception failure) { throw new AssertionError(failure); }
      });
      remote.waitForIdleSync();
      assertEquals("The row must open the existing player; the monitor prevents network playback", 1, player.getHits());
    } finally { remote.removeMonitor(player); }
  }

  @SuppressWarnings("unchecked")
  private static void seedGuide(MainActivity activity, String url) throws Exception {
    java.lang.reflect.Field cache = MainActivity.class.getDeclaredField("guides");
    cache.setAccessible(true);
    Class<?> type = Class.forName(MainActivity.class.getName() + "$GuideEntry");
    java.lang.reflect.Constructor<?> create = type.getDeclaredConstructor();
    create.setAccessible(true);
    Object guide = create.newInstance();
    long now = System.currentTimeMillis();
    java.lang.reflect.Field checked = type.getDeclaredField("checked");
    checked.setAccessible(true);
    checked.setLong(guide, now);
    java.util.Map<String, java.util.List<Epg.Programme>> listings = new java.util.HashMap<>();
    listings.put("a", java.util.Collections.singletonList(new Epg.Programme("Próximo con señal", now + 60_000, now + 120_000)));
    listings.put("b", java.util.Collections.singletonList(new Epg.Programme("Próximo sin señal", now + 60_000, now + 120_000)));
    java.lang.reflect.Field data = type.getDeclaredField("listings");
    data.setAccessible(true);
    data.set(guide, listings);
    ((java.util.Map<String, Object>) cache.get(activity)).put(url, guide);
  }

  private static View describedContaining(View view, String part) {
    if (view.getContentDescription() != null && view.getContentDescription().toString().contains(part)) return view;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) {
        View match = describedContaining(group.getChildAt(i), part);
        if (match != null) return match;
      }
    }
    return null;
  }

  private static boolean hasDescription(View view, String description) {
    if (description.contentEquals(view.getContentDescription() == null ? "" : view.getContentDescription()))
      return true;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++)
        if (hasDescription(group.getChildAt(i), description)) return true;
    }
    return false;
  }
}
