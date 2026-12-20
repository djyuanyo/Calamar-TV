package es.yuanyo.calamartv;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.widget.Toast;
import android.app.AlertDialog;

/** Immediate local report: no additional requests or changes to playback. */
final class PlaybackDetails {
  private PlaybackDetails() {}

  static AlertDialog open(Activity activity, String report, Runnable restore, Runnable advanced) {
    AlertDialog dialog = new AlertDialog.Builder(activity)
        .setTitle("Diagnóstico de reproducción")
        .setMessage(report)
        .setPositiveButton("Copiar", (d, which) -> {
          ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
          if (clipboard == null) return;
          clipboard.setPrimaryClip(ClipData.newPlainText("Diagnóstico Calamar TV", report));
          Toast.makeText(activity, "Diagnóstico copiado", Toast.LENGTH_SHORT).show();
        })
        .setNegativeButton("Cerrar", null)
        .setNeutralButton("Comprobar conexión", null)
        .create();
    dialog.show();
    boolean[] checkRequested = {false};
    dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
      checkRequested[0] = true;
      dialog.dismiss();
    });
    dialog.setOnDismissListener(d -> {
      restore.run();
      if (checkRequested[0] && !activity.isFinishing() && !activity.isDestroyed()) advanced.run();
    });
    return dialog;
  }
}
