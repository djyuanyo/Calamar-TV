package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import static es.yuanyo.calamartv.UpdateNoticePolicy.PermissionAction.*;
import org.junit.Test;

public final class UpdateNoticePolicyTest {
  @Test public void showsOnceAfterAnUpgradeButNeverOnFreshInstallOrForAnOptedInDevice() {
    assertTrue(UpdateNoticePolicy.offer(200, 300, 204, 0, false));
    assertFalse(UpdateNoticePolicy.offer(200, 200, 204, 0, false));
    assertFalse(UpdateNoticePolicy.offer(0, 0, 204, 0, false));
    assertFalse(UpdateNoticePolicy.offer(200, 300, 204, 204, false));
    assertFalse(UpdateNoticePolicy.offer(200, 300, 204, 0, true));
    assertTrue(UpdateNoticePolicy.offer(200, 400, 205, 204, false));
  }

  @Test public void permissionRequestNeverRunsUntilThePersonChoosesActivation() {
    assertEquals(REGISTER, UpdateNoticePolicy.permissionAction(true, false, false, false));
    assertEquals(REQUEST, UpdateNoticePolicy.permissionAction(false, true, false, false));
    assertEquals(REQUEST, UpdateNoticePolicy.permissionAction(false, true, true, true));
  }

  @Test public void permanentDenialAndDisabledChannelGoToSettingsRatherThanFakeSuccess() {
    assertEquals(SETTINGS, UpdateNoticePolicy.permissionAction(false, true, true, false));
    assertEquals(SETTINGS, UpdateNoticePolicy.permissionAction(false, false, false, false));
  }
}
