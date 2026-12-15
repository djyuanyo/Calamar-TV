package es.yuanyo.calamartv;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public class DriveTrackCompatibilityTest {
  @Test public void incompatibleDolbyAudioFallsBackEvenWhenH264CanPlay() {
    assertTrue(LibraryRoutes.unsupportedTracks(true, false, true, true));
  }

  @Test public void incompatibleVideoFallsBackEvenWhenAudioCanPlay() {
    assertTrue(LibraryRoutes.unsupportedTracks(true, true, true, false));
  }

  @Test public void keepsDirectPlaybackWhenTracksAreSupportedOrAudioIsAbsent() {
    assertFalse(LibraryRoutes.unsupportedTracks(true, true, true, true));
    assertFalse(LibraryRoutes.unsupportedTracks(false, false, true, true));
    assertFalse(LibraryRoutes.unsupportedTracks(false, false, false, false));
  }
}
