package es.yuanyo.calamartv;

import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public class AppAdmissionTest {
  @Test public void startupWaitsForAdmissionWithoutBuildingTheCatalog() {
    policy(AppAccess.State.LOADING);
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      scenario.onActivity(activity -> {
        View content = activity.findViewById(android.R.id.content);
        assertNull(activity.catalogScroll);
        assertTrue(activity.channels.isEmpty());
        assertFalse(hasText(content, "Comprobando acceso…"));
        assertCatalogControlsHidden(content, activity);
        AppAccess.useTestState(AppAccess.State.ALLOWED);
        assertTrue(hasDescription(content, navigationDescription(activity)));
        assertFalse(activity.channels.isEmpty());
      });
    } finally { policy(AppAccess.State.ALLOWED); }
  }

  @Test public void guestWallOpensAndClosesTheCatalogWhenTheSharedPolicyChanges() {
    policy(AppAccess.State.LOGIN);
    try (ActivityScenario<CatalogFixtureActivity> scenario = ActivityScenario.launch(CatalogFixtureActivity.class)) {
      onView(withText("Continuar con Google")).check(matches(isDisplayed()));
      onView(withText("Crear cuenta")).check(matches(isDisplayed()));
      scenario.onActivity(activity -> {
        assertNull(activity.catalogScroll);
        assertTrue(activity.channels.isEmpty());
        assertCatalogControlsHidden(activity.findViewById(android.R.id.content), activity);
      });
      policy(AppAccess.State.ALLOWED);
      scenario.onActivity(activity -> {
        // The sign-in activity can still have window focus while its finish animation runs.
        View content = activity.findViewById(android.R.id.content);
        assertTrue(hasDescription(content, navigationDescription(activity)));
        AppAccess.useTestState(AppAccess.State.BLOCKED);
        assertTrue(hasText(content, "Acceso suspendido"));
        assertCatalogControlsHidden(content, activity);
      });
    } finally { policy(AppAccess.State.ALLOWED); }
  }

  private static void policy(AppAccess.State state) {
    InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> AppAccess.useTestState(state));
  }

  private static String navigationDescription(MainActivity activity) {
    // Primary catalogue controls, unlike account actions that may also appear on the access wall.
    return activity.television ? "Buscar" : "Inicio, seleccionada";
  }

  private static void assertCatalogControlsHidden(View content, MainActivity activity) {
    assertFalse(hasDescription(content, navigationDescription(activity)));
    assertFalse(hasDescription(content, "TV"));
    assertFalse(hasDescription(content, "TV, seleccionada"));
    assertFalse(hasText(content, "TV en directo"));
    assertFalse(hasText(content, "Guía TV · Próximas emisiones"));
  }

  private static boolean hasDescription(View view, String description) {
    if (description.contentEquals(view.getContentDescription() == null ? "" : view.getContentDescription())) return true;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++)
        if (hasDescription(group.getChildAt(i), description)) return true;
    }
    return false;
  }

  private static boolean hasText(View view, String text) {
    if (view instanceof TextView && text.contentEquals(((TextView) view).getText())) return true;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) if (hasText(group.getChildAt(i), text)) return true;
    }
    return false;
  }
}
