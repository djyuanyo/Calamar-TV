package es.yuanyo.calamartv;

import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.HttpDataSource;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.IOException;
import java.util.Collections;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
@android.annotation.SuppressLint("UnsafeOptInUsageError")
public class DriveLoadErrorPolicyTest {
  private static IOException httpError(int status) {
    return new HttpDataSource.InvalidResponseCodeException(status, null, null,
        Collections.emptyMap(),
        new DataSpec.Builder().setUri("https://example.invalid/test").build(), new byte[0]);
  }

  @Test public void recognizesExplicitThrottleThroughWrappedErrors() {
    assertTrue(DriveLoadErrorPolicy.isThrottled(new IOException(httpError(429))));
    assertFalse(DriveLoadErrorPolicy.isThrottled(httpError(403)));
    assertFalse(DriveLoadErrorPolicy.isThrottled(httpError(503)));
    assertFalse(DriveLoadErrorPolicy.isThrottled(new IOException("network unavailable")));
  }
}
