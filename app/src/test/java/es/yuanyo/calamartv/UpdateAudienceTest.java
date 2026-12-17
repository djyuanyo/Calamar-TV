package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public final class UpdateAudienceTest {
  @Test public void liveAudienceChangesApplyToNormalAccounts() {
    assertFalse(UpdateAudience.eligible("admin", false));
    assertTrue(UpdateAudience.eligible("all", false));
    assertFalse(UpdateAudience.eligible("admin", false));
  }

  @Test public void missingPolicyDoesNotExposePreviewAndVerifiedAdminCanTest() {
    assertFalse(UpdateAudience.eligible(null, false));
    assertFalse(UpdateAudience.eligible("unexpected", false));
    assertTrue(UpdateAudience.eligible("admin", true));
    assertTrue(UpdateAudience.eligible(null, true));
  }
}
