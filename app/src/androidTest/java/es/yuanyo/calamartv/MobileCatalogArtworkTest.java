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

  @Test public void homeCarouselOnlyUsesExplicitMobileHighlights() {
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = false;
          activity.mode = "Inicio";
          activity.custom.put("libraryVisible", true);
          activity.custom.put("featured", new org.json.JSONArray().put("fixture-0"));
          activity.custom.put("events", new org.json.JSONArray()
              .put(homeEvent("on-now", false)).put(homeEvent("editor-choice", true)));
          org.json.JSONObject movie = libraryTitle("movie-pick", 2);
          org.json.JSONObject series = libraryTitle("series-pick", 3).put("kind", "tv")
              .put("episodes", new org.json.JSONArray().put(new org.json.JSONObject().put("season", 1)
                  .put("episode", 1).put("url", "https://youtu.be/aqz-KE-bpKQ")));
          org.json.JSONObject sections = new org.json.JSONObject()
              .put("movies", new org.json.JSONArray().put(libraryTitle("ordinary-movie", 0)).put(movie))
              .put("series", new org.json.JSONArray().put(series))
              .put("documentaries", new org.json.JSONArray().put(libraryTitle("doc-pick", 5)));
          activity.library = new Library.Data(new org.json.JSONObject().put("sections", sections));
          java.util.List<String> ids = new java.util.ArrayList<>();
          for (Catalog.Channel highlight : activity.homeHighlights()) ids.add(highlight.id);
          // Keep the existing oldest-marked-first editorial order (featured timestamps 2, then 3).
          assertEquals(java.util.Arrays.asList("editor-choice", "lib:movies/movie-pick", "lib:series/series-pick"), ids);
          movie.put("featured", 0);
          series.put("featured", 0);
          activity.library = new Library.Data(new org.json.JSONObject().put("sections", sections));
          activity.custom.put("events", new org.json.JSONArray().put(homeEvent("on-now", false)));
          assertTrue(activity.homeHighlights().isEmpty());
        } catch (org.json.JSONException failure) { throw new AssertionError(failure); }
      });
    }
  }

  private static org.json.JSONObject homeEvent(String id, boolean featured) throws org.json.JSONException {
    return new org.json.JSONObject().put("id", id).put("name", id).put("featured", featured)
        .put("status", "live").put("streams", new org.json.JSONArray().put("https://example.org/live.m3u8"));
  }

  private static org.json.JSONObject libraryTitle(String id, long featured) throws org.json.JSONException {
    return new org.json.JSONObject().put("id", id).put("title", id).put("featured", featured)
        .put("url", "https://youtu.be/aqz-KE-bpKQ");
  }

  @Test public void oldMovieLayoutOpensFromMobileNavAndResumesMixedDocumentary() {
    android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
    java.util.concurrent.atomic.AtomicReference<android.content.Intent> resumed = new java.util.concurrent.atomic.AtomicReference<>();
    android.app.Instrumentation.ActivityMonitor player = new android.app.Instrumentation.ActivityMonitor() {
      @Override public android.app.Instrumentation.ActivityResult onStartActivity(android.content.Intent intent) {
        if (intent.getComponent() == null || !NativePlayerActivity.class.getName().equals(intent.getComponent().getClassName())) return null;
        resumed.set(new android.content.Intent(intent));
        return new android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_CANCELED, null);
      }
    };
    remote.addMonitor(player);
    android.content.Context context = remote.getTargetContext();
    org.json.JSONObject before = Library.Progress.load(context), removed = Library.Progress.loadRemoved(context);
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = false;
          activity.custom.put("libraryVisible", true);
          org.json.JSONObject film = libraryTitle("movie", 0).put("tmdb",
              new org.json.JSONObject().put("genres", new org.json.JSONArray().put("Acción")));
          org.json.JSONObject doc = libraryTitle("doc-in-progress", 0);
          org.json.JSONObject seasons = libraryTitle("serial-doc", 0).put("kind", "tv")
              .put("episodes", new org.json.JSONArray()
                  .put(new org.json.JSONObject().put("season", 1).put("episode", 1).put("url", "https://youtu.be/aqz-KE-bpKQ"))
                  .put(new org.json.JSONObject().put("season", 1).put("episode", 2).put("url", "https://youtu.be/aqz-KE-bpKQ")));
          org.json.JSONObject data = new org.json.JSONObject().put("sections", new org.json.JSONObject()
              .put("movies", new org.json.JSONArray().put(film)).put("documentaries", new org.json.JSONArray().put(doc).put(seasons)));
          activity.library = new Library.Data(data);
          activity.libraryAt = System.currentTimeMillis();
          Library.Item single = activity.library.find("documentaries", "doc-in-progress");
          Library.Item multiple = activity.library.find("documentaries", "serial-doc");
          assertTrue(activity.library.displayItems("movies", true).contains(single));
          assertFalse(activity.library.displayItems("movies", true).contains(multiple));
          assertTrue(activity.library.displayItems("series", true).contains(multiple));
          assertFalse(activity.library.displayItems("movies", false).contains(single));
          assertEquals("documentaries", activity.library.sectionOf(single));
          org.json.JSONObject entry = single.entry("documentaries", null);
          Library.Progress.write(activity, Library.Progress.record(new org.json.JSONObject(), entry,
              65_000L, 160_000L, System.currentTimeMillis()), new org.json.JSONObject());
          activity.mode = "Inicio";
          activity.home();
          View films = describedContaining(activity.root, "Películas");
          assertNotNull(films);
          assertTrue(films.performClick());
          assertEquals("Películas", activity.mode);
          assertNotNull(describedContaining(activity.list, "Orden: Orden del catálogo"));
          assertNotNull(describedContaining(activity.list, "Categoría: Todas las categorías"));
          View card = describedContaining(activity.list, "Continuar doc-in-progress");
          assertNotNull("Mixed documentary keeps its real progress row", card);
          assertTrue(card.performClick());
        } catch (org.json.JSONException failure) { throw new AssertionError(failure); }
      });
      remote.waitForIdleSync();
      assertNotNull("Existing native player launch expected", resumed.get());
      assertEquals(65_000L, resumed.get().getLongExtra("resume_ms", -1));
      assertTrue(resumed.get().getStringExtra("progress_entry").contains("\"section\":\"documentaries\""));
    } finally {
      remote.runOnMainSync(() -> Library.Progress.write(context, before, removed));
      remote.removeMonitor(player);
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
