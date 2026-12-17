package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import android.os.SystemClock;
import android.view.View;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

/** A catalog of 500 channels must not build/retain all its artwork on a TV. */
@RunWith(AndroidJUnit4.class)
public class TvCatalogTest {
  @Test @android.annotation.SuppressLint("UnsafeOptInUsageError")
  public void programmeOverlayFollowsNativeControllerVisibility() throws Exception {
    android.content.Context context = androidx.test.core.app.ApplicationProvider.getApplicationContext();
    android.content.Intent intent = new android.content.Intent(context, NativePlayerActivity.class)
        .putExtra("media_url", "https://example.invalid/no-media.m3u8").putExtra("epg_id", "fixture.tv");
    try (ActivityScenario<NativePlayerActivity> scenario = ActivityScenario.launch(intent)) {
      scenario.onActivity(activity -> {
        try {
          java.lang.reflect.Field source = NativePlayerActivity.class.getDeclaredField("programmeGuide");
          java.lang.reflect.Field box = NativePlayerActivity.class.getDeclaredField("programmeOverlay");
          java.lang.reflect.Field view = NativePlayerActivity.class.getDeclaredField("playerView");
          java.lang.reflect.Field title = NativePlayerActivity.class.getDeclaredField("programmeTitle");
          for (java.lang.reflect.Field field : new java.lang.reflect.Field[] {source, box, view, title}) field.setAccessible(true);
          long now = System.currentTimeMillis();
          source.set(activity, java.util.Collections.singletonMap("fixture.tv", java.util.Collections.singletonList(
              new Epg.Programme("Programa en emisión", now - 60_000, now + 60_000))));
          androidx.media3.ui.PlayerView playerView = (androidx.media3.ui.PlayerView) view.get(activity);
          androidx.media3.ui.PlayerControlView controls =
              playerView.findViewById(androidx.media3.ui.R.id.exo_controller);
          controls.setAnimationEnabled(false);
          View overlay = (View) box.get(activity);
          playerView.hideController();
          assertEquals(View.GONE, overlay.getVisibility());
          playerView.showController();
          assertEquals(View.VISIBLE, overlay.getVisibility());
          assertEquals("Programa en emisión", ((android.widget.TextView) title.get(activity)).getText().toString());
          playerView.hideController();
          assertEquals(View.GONE, overlay.getVisibility());
          source.set(activity, java.util.Collections.emptyMap());
          playerView.showController();
          assertEquals(View.GONE, overlay.getVisibility());
        } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
      });
    }
  }

  @Test public void desktopStyleNavigationWorksWithRemote() throws Exception {
    android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = true;
          activity.custom.put("libraryVisible", true);
          activity.mode = "Inicio";
          activity.home();
        } catch (org.json.JSONException failure) { throw new AssertionError(failure); }

        View avatar = described(activity.root, "Mi Cuenta");
        View brand = described(activity.root, "Calamar TV");
        assertNotNull(brand);
        assertFalse("The remote must skip the branding", brand.isFocusable());
        assertFalse(brand.isClickable());
        assertFalse(brand.requestFocus());
        View search = described(activity.root, "Buscar");
        assertNotNull(avatar);
        assertNotNull(search);
        android.widget.HorizontalScrollView rail =
            (android.widget.HorizontalScrollView) ((android.view.ViewGroup) avatar.getParent()).getChildAt(1);
        android.view.ViewGroup routes = (android.view.ViewGroup) rail.getChildAt(0);
        String[] expected = {"Inicio", "TV", "Películas", "Series", "Documentales"};
        assertEquals(expected.length, routes.getChildCount());
        for (int i = 0; i < expected.length; i++) {
          assertEquals(expected[i], ((android.widget.TextView) routes.getChildAt(i)).getText().toString());
        }
        assertTrue(routes.getChildAt(0).requestFocusFromTouch());
      });
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedText(activity, "Inicio"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_RIGHT);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedText(activity, "TV"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> {
        assertEquals("TV", activity.mode);
        View active = activity.getCurrentFocus();
        assertTrue(active instanceof android.widget.TextView);
        assertEquals("TV", ((android.widget.TextView) active).getText().toString());
        assertTrue("The remote keeps focus on the active tab", active.isSelected());
        assertTrue(described(activity.root, "Mi Cuenta").requestFocusFromTouch());
      });
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertSame(described(activity.root, "Mi Cuenta"), activity.getCurrentFocus()));
      android.app.Instrumentation.ActivityMonitor accounts = remote.addMonitor(AccountActivity.class.getName(), null, false);
      try {
        remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
        android.app.Activity account = remote.waitForMonitorWithTimeout(accounts, 5000);
        assertTrue("The avatar opens the account Activity directly", account instanceof AccountActivity);
        assertTrue(account.getIntent().getBooleanExtra(AccountActivity.TV_SHORTCUTS, false));
        remote.runOnMainSync(account::finish);
      } finally { remote.removeMonitor(accounts); }
    }
  }

  private static View described(View view, String description) {
    if (description.equals(view.getContentDescription())) return view;
    if (view instanceof android.view.ViewGroup) {
      android.view.ViewGroup group = (android.view.ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) {
        View result = described(group.getChildAt(i), description);
        if (result != null) return result;
      }
    }
    return null;
  }

  @Test public void guideKeyOpensNumberedChannelsFromTheTvCatalog() {
    android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        activity.television = true;
        activity.mode = "TV";
        activity.home();
        assertEquals(1, TvChannelGuide.number("fixture-0"));
      });
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_GUIDE);
      remote.waitForIdleSync();
      androidx.test.espresso.Espresso.onView(androidx.test.espresso.matcher.ViewMatchers.withText("Guía de TV"))
          .inRoot(androidx.test.espresso.matcher.RootMatchers.isDialog())
          .check(androidx.test.espresso.assertion.ViewAssertions.matches(androidx.test.espresso.matcher.ViewMatchers.isDisplayed()));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertEquals("TV", activity.mode));
    }
  }

  @Test public void remoteDigitsTuneTheCorrespondingNativeChannel() throws Exception {
    android.content.Context context = androidx.test.core.app.ApplicationProvider.getApplicationContext();
    org.junit.Assume.assumeTrue(MultiEventPicker.television(context));
    String media = "https://example.invalid/tv-guide-fixture.m3u8";
    java.util.List<Catalog.Channel> catalog = new java.util.ArrayList<>();
    for (int i = 1; i <= 2; i++) catalog.add(new Catalog.Channel(new org.json.JSONObject()
        .put("id", "number-fixture-" + i).put("name", "Canal de prueba " + i)
        .put("streams", new org.json.JSONArray().put(media)), false));
    android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
    TvChannelGuide.remember(catalog, new org.json.JSONObject());
    android.content.Intent original = TvChannelGuide.snapshot().find(1).intent(context);
    try (ActivityScenario<NativePlayerActivity> scenario = ActivityScenario.launch(original)) {
      java.util.concurrent.atomic.AtomicReference<android.content.Intent> tuned =
          new java.util.concurrent.atomic.AtomicReference<>();
      android.app.Instrumentation.ActivityMonitor monitor = new android.app.Instrumentation.ActivityMonitor() {
        @Override public android.app.Instrumentation.ActivityResult onStartActivity(android.content.Intent intent) {
          if (intent.getComponent() != null
              && NativePlayerActivity.class.getName().equals(intent.getComponent().getClassName())) {
            tuned.set(new android.content.Intent(intent));
            return new android.app.Instrumentation.ActivityResult(android.app.Activity.RESULT_CANCELED, null);
          }
          return null;
        }
      };
      remote.addMonitor(monitor);
      try {
        remote.waitForIdleSync();
        remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_2);
        remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
        remote.waitForIdleSync();
        assertNotNull("Numeric entry must tune the channel", tuned.get());
        assertEquals("c:number-fixture-2", tuned.get().getStringExtra("audience_target"));
      } finally { remote.removeMonitor(monitor); }
    }
  }

  @Test public void liveSportTabsFilterAndRetainRemoteFocus() throws Exception {
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        try {
          activity.television = true;
          java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT);
          format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
          String start = format.format(new java.util.Date(System.currentTimeMillis() - 60000));
          org.json.JSONArray events = new org.json.JSONArray();
          for (String sport : new String[] {"Soccer", "Basketball"}) events.put(new org.json.JSONObject()
              .put("id",sport).put("name","Partido " + sport).put("sport",sport)
              .put("startAt",start).put("cover","").put("imported",true)
              .put("streams",new org.json.JSONArray().put("https://example.org/live.m3u8")));
          activity.custom.put("events",events);
          activity.mode = MainActivity.LIVE;
          activity.home();
        } catch (org.json.JSONException failure) { throw new AssertionError(failure); }
      });
      android.app.Instrumentation remote = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation();
      androidx.test.espresso.Espresso.onView(androidx.test.espresso.matcher.ViewMatchers.withContentDescription("Todos, 2 eventos"))
          .perform(androidx.test.espresso.action.ViewActions.scrollTo());
      scenario.onActivity(activity -> {
        View all = activity.root.findViewById(activity.sportTabIds.get("all"));
        assertTrue(all.requestFocusFromTouch());
      });
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedSport(activity, "all"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_RIGHT);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedSport(activity, "soccer"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_RIGHT);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedSport(activity, "basketball"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> {
        assertEquals("basketball",activity.liveSport);
        View tab = activity.root.findViewById(activity.sportTabIds.get("basketball"));
        assertTrue("Selected sport keeps the remote focus",tab.hasFocus());
        java.util.List<Catalog.Channel> matches = Catalog.liveEvents(Catalog.events(activity.channels,activity.custom),System.currentTimeMillis());
        assertEquals(2,activity.eventSports.tabs(matches,activity.custom).get(0).count);
      });
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_LEFT);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedSport(activity, "soccer"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_LEFT);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> assertFocusedSport(activity, "all"));
      remote.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_CENTER);
      remote.waitForIdleSync();
      scenario.onActivity(activity -> {
        assertEquals("all", activity.liveSport);
        assertFocusedSport(activity, "all");
      });
    }
  }

  private static void assertFocusedText(MainActivity activity, String expected) {
    View focused = activity.getCurrentFocus();
    assertTrue("Expected remote focus on " + expected, focused instanceof android.widget.TextView);
    assertEquals(expected, ((android.widget.TextView) focused).getText().toString());
  }

  private static void assertFocusedSport(MainActivity activity, String expected) {
    View tab = activity.root.findViewById(activity.sportTabIds.get(expected));
    assertNotNull("Expected the sport tab " + expected, tab);
    assertSame("Remote focus must be on " + expected + " before activation", tab, activity.getCurrentFocus());
  }

  @Test public void largeTvCatalogLoadsOnlyViewportAndReleasesOffscreenRows() {
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        activity.television = true;
        activity.mode = "TV";
        activity.home();
      });
      SystemClock.sleep(1000);
      androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
          .sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_DPAD_DOWN);
      scenario.onActivity(activity -> {
        int populated = 0;
        for (MainActivity.LazySection section : activity.lazySections) if (section.getChildCount() > 0) populated++;
        assertTrue("Fixture must contain the entire catalog", activity.lazySections.size() >= 125);
        assertTrue("Initial viewport must have cards", populated > 0);
        assertTrue("Only nearby rows should be built: " + populated, populated < 15);
        assertEquals(0, activity.lazySections.get(activity.lazySections.size() - 1).getChildCount());
        activity.catalogScroll.fullScroll(View.FOCUS_DOWN);
      });
      SystemClock.sleep(1000);
      scenario.onActivity(activity -> {
        assertEquals("The final row must populate after scrolling", 1, activity.lazySections.get(activity.lazySections.size() - 1).getChildCount());
        assertEquals("Offscreen rows should release their cards", 0, activity.lazySections.get(0).getChildCount());
        MainActivity.LazySection middle = activity.lazySections.get(activity.lazySections.size() / 2);
        assertEquals(0, middle.getChildCount());
        // The remote can enter an unloaded row; it must populate before moving focus to its card.
        assertTrue("The remote must be able to focus an unloaded row", middle.requestFocus());
        assertEquals(1, middle.getChildCount());
        assertTrue(middle.hasFocus());
      });
    }
  }
}
