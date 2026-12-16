package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public class UpdateProgressTest {
  @Test public void showsActualBytesWithSpanishDecimalAndWholeProgress() {
    UpdateProgress status = new UpdateProgress(29_310_000, 43_100_000, 43_100_000);
    assertEquals("29,3 MB de 43,1 MB", status.bytesLabel());
    assertEquals(68, status.percent);
  }

  @Test public void usesVerifiedManifestSizeOnlyWhenDownloadManagerHasNoTotal() {
    assertEquals(25, new UpdateProgress(1_000_000, -1, 4_000_000).percent);
    assertEquals(20, new UpdateProgress(1_000_000, 5_000_000, 4_000_000).percent);
  }

  @Test public void clampsNegativeBytesAndKeepsReportedOverrunVisible() {
    assertEquals(0, new UpdateProgress(-1, -1, 4_000_000).percent);
    UpdateProgress status = new UpdateProgress(5_000_000, 4_000_000, 4_000_000);
    assertEquals(100, status.percent);
    assertEquals("5,0 MB de 4,0 MB", status.bytesLabel());
  }
}
