package es.yuanyo.calamartv;

/** Drive's native extractor can report a tiny or incomplete timeline as a normal end.
 * A decoder error/early EOF must not erase the current episode or advance the series.
 * Values are local media times only; no URLs, credentials or network requests. */
final class DriveVodEndGuard {
  private final long expectedMs, initialResumeMs;
  private final boolean episode, compatible;
  private long maxDurationMs, lastPositionMs = -1, playedMs;
  private boolean lastPlaying, rejected;

  DriveVodEndGuard(int runtimeMinutes, boolean episode, boolean compatible, long initialResumeMs) {
    expectedMs = runtimeMinutes > 0 && runtimeMinutes <= 720 ? runtimeMinutes * 60000L : 0L;
    this.episode = episode;
    this.compatible = compatible;
    this.initialResumeMs = Math.max(0L, initialResumeMs);
  }

  void sample(long positionMs, long durationMs, boolean playing) {
    if (durationMs > 0) maxDurationMs = Math.max(maxDurationMs, durationMs);
    if (positionMs >= 0 && lastPositionMs >= 0 && playing && lastPlaying) {
      long delta = positionMs - lastPositionMs;
      // Ignore seek jumps, timeline resets and time spent buffering, rather than counting them as playback.
      if (delta > 0 && delta <= 2500L) playedMs += delta;
    }
    lastPositionMs = positionMs;
    lastPlaying = playing;
  }

  boolean suspiciousDuration(long durationMs) {
    if (durationMs <= 0) return false; // progressive metadata may not be ready yet
    if (expectedMs >= 120000 && durationMs < expectedMs * 0.65) return true;
    if (maxDurationMs > 0 && durationMs < maxDurationMs * 0.80) return true;
    // A very short unknown native episode deserves the existing compatible route before autoplay.
    return episode && !compatible && expectedMs == 0 && durationMs < 60000;
  }

  private boolean credible(long durationMs) {
    return !rejected && durationMs > 0 && !suspiciousDuration(durationMs)
        && playedMs >= Math.min(1000L, Math.max(1L, durationMs / 2));
  }

  boolean canRemember(long positionMs, long durationMs) {
    return credible(durationMs) && positionMs > 0 && positionMs <= durationMs + 2000L;
  }

  boolean canComplete(long positionMs, long durationMs) {
    return canRemember(positionMs, durationMs) && positionMs >= Math.max(1L, durationMs - 2000L);
  }

  boolean canOfferNext(long positionMs, long durationMs) {
    return canRemember(positionMs, durationMs) && positionMs >= durationMs * 0.80;
  }

  void reject() { rejected = true; }

  long resumeForRetry(long durationMs) {
    // When the saved seek went directly to a credible end without playing, restart the same file.
    if (!suspiciousDuration(durationMs) && durationMs > 0
        && initialResumeMs >= Math.max(0L, durationMs - 2000L) && playedMs < 1000L) return 0L;
    // Never use the final position from an incomplete timeline as a new resume point.
    return initialResumeMs;
  }
}
