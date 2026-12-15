package es.yuanyo.calamartv;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.Tracks;
import java.util.Arrays;
import org.junit.Test;

public class DriveTrackCompatibilityTest {
  private static Tracks.Group group(String mime, int support) {
    return new Tracks.Group(new TrackGroup(new Format.Builder().setSampleMimeType(mime).build()),
        false, new int[] {support}, new boolean[] {support == C.FORMAT_HANDLED});
  }

  @Test public void incompatibleDolbyAudioFallsBackEvenWhenH264CanPlay() {
    Tracks tracks = new Tracks(Arrays.asList(group(MimeTypes.VIDEO_H264, C.FORMAT_HANDLED),
        group(MimeTypes.AUDIO_E_AC3, C.FORMAT_UNSUPPORTED_SUBTYPE)));
    assertTrue(NativePlayerActivity.needsDriveCompatibility(tracks));
  }

  @Test public void keepsDirectPlaybackWhenTracksAreSupportedOrAudioIsAbsent() {
    Tracks.Group video = group(MimeTypes.VIDEO_H264, C.FORMAT_HANDLED);
    assertFalse(NativePlayerActivity.needsDriveCompatibility(
        new Tracks(Arrays.asList(video, group(MimeTypes.AUDIO_AAC, C.FORMAT_HANDLED)))));
    assertFalse(NativePlayerActivity.needsDriveCompatibility(new Tracks(Arrays.asList(video))));
    assertFalse(NativePlayerActivity.needsDriveCompatibility(Tracks.EMPTY));
  }
}
