package es.yuanyo.calamartv;

import androidx.media3.common.C;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;

/** A provider throttle is terminal for this playback attempt, not a reason to try another route. */
@android.annotation.SuppressLint("UnsafeOptInUsageError")
final class DriveLoadErrorPolicy extends DefaultLoadErrorHandlingPolicy {
  static boolean isThrottled(Throwable error) {
    for (Throwable cause = error; cause != null; cause = cause.getCause()) {
      if (cause instanceof HttpDataSource.InvalidResponseCodeException)
        return ((HttpDataSource.InvalidResponseCodeException) cause).responseCode == 429;
    }
    return false;
  }

  @Override public long getRetryDelayMsFor(LoadErrorInfo info) {
    return isThrottled(info.exception) ? C.TIME_UNSET : super.getRetryDelayMsFor(info);
  }

  @Override public FallbackSelection getFallbackSelectionFor(FallbackOptions options, LoadErrorInfo info) {
    return isThrottled(info.exception) ? null : super.getFallbackSelectionFor(options, info);
  }
}
