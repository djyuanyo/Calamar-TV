package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class ProfileArtworkTest {
  @Test public void activeProfileUsesWebColorInitialAndSquareCorners() throws Exception {
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    JSONObject sample = new JSONObject().put("name", "  álex ").put("color", "#1f6feb");
    TextView tile = AccountActivity.avatar(context, sample, 34);
    assertEquals("Á", tile.getText().toString());
    GradientDrawable background = (GradientDrawable) tile.getBackground();
    assertEquals(Color.parseColor("#1f6feb"), background.getColor().getDefaultColor());
    assertEquals(8 * context.getResources().getDisplayMetrics().density, background.getCornerRadius(), 0.6f);
    assertEquals("?", AccountActivity.avatar(context, new JSONObject(), 34).getText().toString());
    assertEquals("🎬", AccountActivity.profileInitial("🎬 Films"));
  }

  @Test public void allWebAccountVectorsLoadNatively() {
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    for (int id : new int[] {R.drawable.ic_profile_account, R.drawable.ic_profile_admin,
        R.drawable.ic_profile_help, R.drawable.ic_profile_out, R.drawable.ic_profile_pencil})
      assertNotNull(context.getDrawable(id));
  }
}
