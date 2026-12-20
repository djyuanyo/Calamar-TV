package es.yuanyo.calamartv;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertEquals;

import android.content.Intent;
import java.io.InputStream;
import okio.Buffer;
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
      Buffer body = new Buffer();
      try (InputStream video = androidx.test.platform.app.InstrumentationRegistry
          .getInstrumentation().getContext().getAssets().open("live.ts")) {
        byte[] chunk = new byte[8192];
        for (int n; (n = video.read(chunk)) != -1;) body.write(chunk, 0, n);
      }
      server.enqueue(new MockResponse().setHeader("Content-Type", "video/mp2t").setBody(body));
      server.start();
      Intent activity = new Intent(ApplicationProvider.getApplicationContext(), NativePlayerActivity.class)
          .putExtra("media_url", server.url("/local.ts").toString())
          .putExtra("title", "Prueba de diagnóstico");
      try (ActivityScenario<NativePlayerActivity> scenario = ActivityScenario.launch(activity)) {
        // Let startup/fullscreen focus settle before opening the modal.
        java.util.concurrent.atomic.AtomicBoolean focused = new java.util.concurrent.atomic.AtomicBoolean();
        long deadline = android.os.SystemClock.elapsedRealtime() + 5000;
        while (!focused.get() && android.os.SystemClock.elapsedRealtime() < deadline) {
          scenario.onActivity(player -> focused.set(player.hasWindowFocus()));
          if (!focused.get()) android.os.SystemClock.sleep(50);
        }
        org.junit.Assert.assertTrue("The player window never got focus", focused.get());
        scenario.onActivity(player -> PlaybackDetails.open(player, report, () -> {}, checks::incrementAndGet));
        onView(withText("Diagnóstico de reproducción")).inRoot(isDialog()).check(matches(isDisplayed()));
        onView(withText(report)).inRoot(isDialog()).check(matches(isDisplayed()));
        assertEquals(0, checks.get());
        onView(withText("Comprobar conexión")).inRoot(isDialog()).perform(click());
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        assertEquals(1, checks.get());
      }
    }
  }
}
