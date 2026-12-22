package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public class DriveVodEndGuardTest {
  private void played(DriveVodEndGuard guard, long position, long duration) {
    guard.sample(position, duration, true);
    guard.sample(position + 500, duration, true);
    guard.sample(position + 1000, duration, true);
    guard.sample(position + 1500, duration, true);
  }

  @Test public void eofBeforeVideoStartsDoesNotFinish() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 0);
    assertFalse(guard.canComplete(0, 0));
    assertFalse(guard.canComplete(3600000, 3600000));
    assertFalse(guard.canRemember(3600000, 3600000));
  }

  @Test public void shortNativeTimelineDoesNotFinishOrStartCredits() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 0);
    played(guard, 0, 35000);
    assertTrue(guard.suspiciousDuration(35000));
    assertFalse(guard.canComplete(35000, 35000));
    assertFalse(guard.canOfferNext(31000, 35000));
    assertEquals(0, guard.resumeForRetry(35000));
  }

  @Test public void shrinkingTimelineAndEarlyEofAreNotCompletion() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 0);
    played(guard, 0, 3600000);
    assertTrue(guard.suspiciousDuration(60000));
    assertFalse(guard.canComplete(60000, 60000));
    assertFalse(guard.canComplete(70000, 3600000));
    assertFalse(guard.canOfferNext(70000, 3600000));
  }

  @Test public void actualEndAndCredibleCreditsStillWorkAfterSeek() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 0);
    played(guard, 0, 3600000);
    played(guard, 3595000, 3600000);
    assertTrue(guard.canOfferNext(3596500, 3600000));
    assertTrue(guard.canComplete(3600000, 3600000));
    assertTrue(guard.canRemember(3596500, 3600000));
  }

  @Test public void seekAloneIsNotPlaybackAndResumeAtEndRestarts() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 3600000);
    guard.sample(0, 3600000, true);
    guard.sample(3600000, 3600000, true);
    assertFalse(guard.canComplete(3600000, 3600000));
    assertEquals(0, guard.resumeForRetry(3600000));
  }

  @Test public void compatibleShortFileWithNoKnownRuntimeCanFinish() {
    DriveVodEndGuard nativeGuard = new DriveVodEndGuard(0, true, false, 0);
    assertTrue(nativeGuard.suspiciousDuration(15000));
    DriveVodEndGuard guard = new DriveVodEndGuard(0, true, true, 0);
    played(guard, 13000, 15000);
    assertTrue(guard.canComplete(15000, 15000));
  }

  @Test public void failedAttemptDoesNotOverwriteProgress() {
    DriveVodEndGuard guard = new DriveVodEndGuard(60, true, false, 125000);
    played(guard, 125000, 3600000);
    assertTrue(guard.canRemember(126500, 3600000));
    guard.reject();
    assertFalse(guard.canRemember(126500, 3600000));
    assertEquals(125000, guard.resumeForRetry(3600000));
  }
}
