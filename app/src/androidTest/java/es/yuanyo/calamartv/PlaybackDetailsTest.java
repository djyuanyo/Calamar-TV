package es.yuanyo.calamartv;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertEquals;

import android.content.Intent;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PlaybackDetailsTest {
  @Test public void showsLocalDetailsBeforeAnOptionalConnectionCheck() throws Exception {
    AtomicInteger checks = new AtomicInteger();
    String report = "Lista HLS: HTTP 503";
    try (MockWebServer server = new MockWebServer()) {
      server.enqueue(new MockResponse().setResponseCode(503));
      server.start();
      Intent activity = new Intent(ApplicationProvider.getApplicationContext(), NativePlayerActivity.class)
          .putExtra("media_url", server.url("/local.m3u8").toString())
          .putExtra("title", "Prueba de diagnóstico");
      try (ActivityScenario<NativePlayerActivity> scenario = ActivityScenario.launch(activity)) {
        scenario.onActivity(player -> PlaybackDetails.open(player, report, checks::incrementAndGet));
        onView(withText("Diagnóstico de reproducción")).check(matches(isDisplayed()));
        onView(withText(report)).check(matches(isDisplayed()));
        assertEquals(0, checks.get());
        onView(withText("Comprobar conexión")).perform(click());
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        assertEquals(1, checks.get());
      }
    }
  }
}
