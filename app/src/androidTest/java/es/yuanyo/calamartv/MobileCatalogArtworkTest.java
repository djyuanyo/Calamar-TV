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
