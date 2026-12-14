package es.yuanyo.calamartv;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Application;
import android.content.Context;
import android.os.Bundle;
import android.widget.Button;
import com.google.android.gms.tasks.Task;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.CollectionReference;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.ListenerRegistration;
import java.util.HashMap;
import java.util.Map;

/** Shared inbox for live (c:/e:) and film (l:) reports. Keep in sync with Firestore rules. */
final class ChannelReports {
  private ChannelReports() {}

  static CollectionReference inbox(Context context) {
    return FirebaseFirestore.getInstance(SharedCatalog.app(context)).collection("calamarChannelReports");
  }

  static Task<Void> markRead(DocumentSnapshot report) {
    return report.getReference().update("readAt", FieldValue.serverTimestamp());
  }

  static Task<Void> correct(DocumentSnapshot report) {
    FirebaseFirestore db = report.getReference().getFirestore();
    return db.runTransaction(transaction -> {
      DocumentSnapshot current = transaction.get(report.getReference());
      if (!current.exists() || current.get("correctedAt") != null) return null;
      Map<String, Object> changes = new HashMap<>();
      changes.put("correctedAt", FieldValue.serverTimestamp());
      if (current.get("readAt") == null) changes.put("readAt", FieldValue.serverTimestamp());
      transaction.update(current.getReference(), changes);
      String uid = current.getString("reporterUid");
      if (uid != null) {
        Map<String, Object> notice = new HashMap<>();
        notice.put("title", current.getString("title"));
        notice.put("correctedAt", FieldValue.serverTimestamp());
        notice.put("readAt", null);
        transaction.set(corrections(db, uid).document(current.getId()), notice);
      }
      return null;
    });
  }

  private static CollectionReference corrections(FirebaseFirestore db, String uid) {
    return db.collection("calamarUsers").document(uid).collection("channelCorrections");
  }

  static final class CorrectionNotices implements Application.ActivityLifecycleCallbacks {
    private Activity foreground;
    private ListenerRegistration listener;
    private AlertDialog dialog;
    private String showing;

    @Override public void onActivityResumed(Activity activity) {
      if (!(activity instanceof MainActivity || activity instanceof NativePlayerActivity || activity instanceof MultiPlayerActivity)) return;
      stop();
      FirebaseUser user = Profiles.user(activity);
      if (user == null || user.isAnonymous() || !user.isEmailVerified()) return;
      foreground = activity;
      FirebaseFirestore db = inbox(activity).getFirestore();
      listener = corrections(db, user.getUid()).whereEqualTo("readAt", null).limit(1)
          .addSnapshotListener((snapshot, failure) -> {
            FirebaseUser current = Profiles.user(activity);
            if (foreground != activity || activity.isFinishing() || activity.isDestroyed()) return;
            if (current == null || !user.getUid().equals(current.getUid())) { stop(); return; }
            if (failure != null || snapshot == null || snapshot.isEmpty()) { close(); return; }
            DocumentSnapshot notice = snapshot.getDocuments().get(0);
            if (notice.getId().equals(showing)) return;
            close();
            showing = notice.getId();
            dialog = new AlertDialog.Builder(activity)
                .setTitle("Reproducción disponible")
                .setMessage("«" + notice.getString("title") + "» ya está disponible.")
                .setPositiveButton("Entendido", null)
                .setCancelable(false)
                .create();
            AlertDialog alert = dialog;
            alert.setOnShowListener(ignored -> {
              Button acknowledge = alert.getButton(AlertDialog.BUTTON_POSITIVE);
              acknowledge.setOnClickListener(view -> {
                acknowledge.setEnabled(false);
                notice.getReference().update("readAt", FieldValue.serverTimestamp())
                    .addOnFailureListener(error -> {
                      if (dialog != alert) return;
                      alert.setMessage("No se pudo cerrar el aviso. Vuelve a intentarlo.");
                      acknowledge.setEnabled(true);
                    });
              });
            });
            alert.show();
          });
    }

    private void close() {
      if (dialog != null) dialog.dismiss();
      dialog = null;
      showing = null;
    }

    private void stop() {
      foreground = null;
      if (listener != null) listener.remove();
      listener = null;
      close();
    }

    @Override public void onActivityPaused(Activity activity) { if (foreground == activity) stop(); }
    @Override public void onActivityCreated(Activity activity, Bundle state) {}
    @Override public void onActivityStarted(Activity activity) {}
    @Override public void onActivityStopped(Activity activity) {}
    @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
    @Override public void onActivityDestroyed(Activity activity) {}
  }

  static AlertDialog offer(Context context, String target, String title, String device) {
    AlertDialog dialog = new AlertDialog.Builder(context)
        .setTitle("No se ha podido reproducir")
        .setMessage("¿Quieres avisar al administrador del fallo en «" + title + "»?")
        .setNegativeButton("Cerrar", null)
        .setPositiveButton("Avisar al administrador", null)
        .create();
    dialog.setOnShowListener(ignored -> {
      Button send = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
      send.setOnClickListener(view -> {
        FirebaseUser user = Profiles.user(context);
        if (user == null || user.isAnonymous() || !user.isEmailVerified()) {
          dialog.setMessage("Inicia sesión con tu cuenta verificada para enviar el aviso.");
          return;
        }
        send.setEnabled(false);
        dialog.setMessage("Enviando…");
        Map<String, Object> data = new HashMap<>();
        data.put("target", target);
        data.put("reporterUid", user.getUid());
        data.put("reporterEmail", user.getEmail());
        data.put("title", title.substring(0, Math.min(title.length(), 250)));
        data.put("device", device);
        data.put("createdAt", FieldValue.serverTimestamp());
        data.put("readAt", null);
        inbox(context).document().set(data).addOnCompleteListener(task -> {
          if (!dialog.isShowing()) return;
          if (task.isSuccessful()) {
            dialog.setMessage("Aviso enviado al administrador.");
            send.setVisibility(android.view.View.GONE);
          } else {
            dialog.setMessage("No se pudo enviar el aviso. Vuelve a intentarlo.");
            send.setEnabled(true);
          }
        });
      });
    });
    dialog.show();
    return dialog;
  }
}
