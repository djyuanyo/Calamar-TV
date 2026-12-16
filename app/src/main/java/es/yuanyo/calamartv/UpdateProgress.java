package es.yuanyo.calamartv;

import java.text.NumberFormat;
import java.util.Locale;

final class UpdateProgress {
  final long received, total;
  final int percent;

  UpdateProgress(long received, long reportedTotal, long verifiedManifestBytes) {
    this.received = Math.max(0, received);
    total = reportedTotal > 0 ? reportedTotal : Math.max(0, verifiedManifestBytes);
    percent = total == 0 ? 0 : (int) Math.min(100, 100.0 * this.received / total);
  }

  String bytesLabel() {
    return mb(received) + (total > 0 ? " de " + mb(total) : "");
  }

  private static String mb(long bytes) {
    NumberFormat number = NumberFormat.getNumberInstance(Locale.forLanguageTag("es-ES"));
    number.setMinimumFractionDigits(1);
    number.setMaximumFractionDigits(1);
    return number.format(bytes / 1_000_000.0) + " MB";
  }
}
