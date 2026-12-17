package es.yuanyo.calamartv;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.*;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.*;

final class UpdateNotices {
  static final String OPEN = "calamarUpdatePublished";
  private static final String CHANNEL = "calamar_apk_updates";
  static final int REQUEST_PERMISSION = 8054;
  private static final int ID = 1808;
  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("apk_update_notices", Context.MODE_PRIVATE);
  }
  private static String uid(Context context) {
    FirebaseUser user = Profiles.verifiedUser(SharedCatalog.auth(context).getCurrentUser());
    return user == null || user.isAnonymous() ? "" : user.getUid();
  }

  static boolean enabled(Context context) {
    String current = uid(context);
    return !current.isEmpty() && current.equals(prefs(context).getString("uid", ""));
  }
  static boolean permission(Context context) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (!manager.areNotificationsEnabled() || (Build.VERSION.SDK_INT >= 33
        && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) return false;
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
    NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
    return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
  }

  private static DocumentReference ref(Context context, String uid) {
    return SharedCatalog.document(context).getFirestore().collection("calamarUpdatePhones")
        .document(uid + "_" + ReportMessagingService.installation(context));
  }

  static Task<Void> enable(Context context) {
    String user = uid(context);
    if (user.isEmpty() || AppAccess.current() != AppAccess.State.ALLOWED || !permission(context))
      return Tasks.forException(new IllegalStateException("Debes iniciar sesión y permitir las notificaciones."));
    return FirebaseMessaging.getInstance().getToken().onSuccessTask(token -> {
      if (!user.equals(uid(context)) || !permission(context))
        return Tasks.forException(new IllegalStateException("La sesión o el permiso cambiaron."));
      return register(context, user, token);
    }).onSuccessTask(ignored -> {
      if (user.equals(uid(context))) prefs(context).edit().putString("uid", user).apply();
      return Tasks.forResult(null);
    });
  }

  static Task<Void> disable(Context context) {
    String user = uid(context);
    prefs(context).edit().remove("uid").apply();
    context.getSystemService(NotificationManager.class).cancel(ID);
    return user.isEmpty() ? Tasks.forResult(null) : ref(context, user).delete();
  }

  private static Task<Void> register(Context context, String uid, String token) {
    Map<String, Object> data = new HashMap<>();
    data.put("uid", uid);
    data.put("installation", ReportMessagingService.installation(context));
    data.put("token", token);
    data.put("versionCode", BuildConfig.VERSION_CODE);
    data.put("updatedAt", FieldValue.serverTimestamp());
    return ref(context, uid).set(data);
  }

  static void refresh(Context context, String token) {
    if (enabled(context) && permission(context)) register(context, uid(context), token);
  }

  static void receive(Context context, Map<String, String> data) {
    if (!enabled(context) || !permission(context) || !uid(context).equals(data.get("uid"))
        || !ReportMessagingService.installation(context).equals(data.get("installation"))) return;
    String version = data.get("version"), rollout = data.get("rollout");
    int code;
    try { code = Integer.parseInt(data.get("code")); } catch (RuntimeException invalid) { return; }
    if (code <= BuildConfig.VERSION_CODE || version == null || !version.matches("[0-9]+\\.[0-9]+\\.[0-9]+")
        || rollout == null || !rollout.matches("[a-f0-9-]{36}")
        || rollout.equals(prefs(context).getString("seen", ""))) return;
    // A queued notification must not advertise something the admin has since withdrawn.
    try {
      DocumentSnapshot catalog = Tasks.await(SharedCatalog.document(context).get(Source.SERVER),
          5, java.util.concurrent.TimeUnit.SECONDS);
      org.json.JSONObject policy = new org.json.JSONObject(catalog.getString("json"));
      if (!"all".equals(policy.optString("appUpdates"))
          || !rollout.equals(policy.optString("appUpdateRollout"))) return;
      DocumentSnapshot access = Tasks.await(SharedCatalog.document(context).getFirestore()
          .document("calamarUserAccess/" + uid(context)).get(Source.SERVER),
          3, java.util.concurrent.TimeUnit.SECONDS);
      if (Boolean.TRUE.equals(access.getBoolean("blocked"))
          || !enabled(context) || !uid(context).equals(data.get("uid"))) return;
    } catch (Exception offlineOrExpired) { return; }

    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
        new NotificationChannel(CHANNEL, "Actualizaciones de Calamar TV", NotificationManager.IMPORTANCE_HIGH));
    PendingIntent open = PendingIntent.getActivity(context, 0,
        new Intent(context, MainActivity.class).setAction(Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(OPEN, true),
        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    manager.notify(ID, new NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_report_notification).setContentTitle("Actualización de Calamar TV")
        .setContentText("La versión " + version + " ya está disponible. Abre la app para actualizar.")
        .setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setOnlyAlertOnce(true).setAutoCancel(true).setContentIntent(open).build());
    prefs(context).edit().putString("seen", rollout).apply();
  }
}
