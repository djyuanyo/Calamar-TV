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
  static final String CHANNEL = "calamar_apk_updates";
  static final int REQUEST_PERMISSION = 8054;
  private static final int ID = 1808;
  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("apk_update_notices", Context.MODE_PRIVATE);
  }
  static String uid(Context context) {
    FirebaseUser user = Profiles.verifiedUser(SharedCatalog.auth(context).getCurrentUser());
    return user == null || user.isAnonymous() ? "" : user.getUid();
  }

  static boolean enabled(Context context) {
    String current = uid(context);
    return !current.isEmpty() && current.equals(prefs(context).getString("uid", ""));
  }
  static boolean catalogEnabled(Context context) {
    return enabled(context) && uid(context).equals(prefs(context).getString("catalogUid", ""));
  }
  static boolean ready(Context context) { return catalogEnabled(context) && permission(context); }

  static void createChannels(Context context) {
    if (Build.VERSION.SDK_INT >= 26) context.getSystemService(NotificationManager.class).createNotificationChannel(
        new NotificationChannel(CHANNEL, "Actualizaciones de Calamar TV", NotificationManager.IMPORTANCE_HIGH));
  }

  static void clearDisplayed(Context context) {
    context.getSystemService(NotificationManager.class).cancel(ID);
    CatalogNotices.clearDisplayed(context);
  }

  static boolean appPermission(Context context) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    return manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 33
        || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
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

  static boolean permissionAsked(Context context) { return prefs(context).getBoolean("permissionAsked", false); }
  static void markPermissionAsked(Context context) { prefs(context).edit().putBoolean("permissionAsked", true).apply(); }

  static boolean takeUpgradeOffer(Context context) {
    SharedPreferences state = prefs(context);
    try {
      android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
      if (!UpdateNoticePolicy.offer(info.firstInstallTime, info.lastUpdateTime, BuildConfig.VERSION_CODE,
          state.getInt("offerVersion", 0), ready(context))) return false;
      state.edit().putInt("offerVersion", BuildConfig.VERSION_CODE).apply();
      return true;
    } catch (PackageManager.NameNotFoundException unavailable) { return false; }
  }

  enum Problem { PERMISSION, ACCOUNT, FCM, REGISTRATION_DENIED, REGISTRATION }
  static final class EnableFailure extends Exception {
    final Problem problem;
    EnableFailure(Problem problem, Throwable cause) { super(problem.name(), cause); this.problem = problem; }
  }

  static Task<Void> enable(Context context) {
    final String user = uid(context);
    if (!permission(context))
      return Tasks.forException(new EnableFailure(Problem.PERMISSION, null));
    if (user.isEmpty() || AppAccess.current() != AppAccess.State.ALLOWED)
      return Tasks.forException(new EnableFailure(Problem.ACCOUNT, null));
    return Tasks.withTimeout(FirebaseMessaging.getInstance().getToken(), 12, java.util.concurrent.TimeUnit.SECONDS)
        .continueWithTask(token -> {
          if (!token.isSuccessful() || token.getResult() == null || token.getResult().isEmpty())
            return Tasks.forException(new EnableFailure(Problem.FCM, token.getException()));
          if (!user.equals(uid(context)) || AppAccess.current() != AppAccess.State.ALLOWED)
            return Tasks.forException(new EnableFailure(Problem.ACCOUNT, null));
          if (!permission(context))
            return Tasks.forException(new EnableFailure(Problem.PERMISSION, null));
          return Tasks.withTimeout(register(context, user, token.getResult(), true), 12, java.util.concurrent.TimeUnit.SECONDS)
              .continueWithTask(write -> {
                if (!write.isSuccessful()) {
                  Exception cause = write.getException();
                  boolean denied = cause instanceof FirebaseFirestoreException
                      && ((FirebaseFirestoreException) cause).getCode() == FirebaseFirestoreException.Code.PERMISSION_DENIED;
                  return Tasks.forException(new EnableFailure(denied ? Problem.REGISTRATION_DENIED : Problem.REGISTRATION, cause));
                }
                if (!user.equals(uid(context)))
                  return Tasks.forException(new EnableFailure(Problem.ACCOUNT, null));
                if (!permission(context))
                  return Tasks.forException(new EnableFailure(Problem.PERMISSION, null));
                prefs(context).edit().putString("uid", user).putString("catalogUid", user).apply();
                // Once the owner has opted in, allow FCM to renew its token even in the background.
                FirebaseMessaging.getInstance().setAutoInitEnabled(true);
                return Tasks.forResult(null);
              });
        });
  }

  static Task<Void> disable(Context context) {
    String user = uid(context);
    prefs(context).edit().remove("uid").remove("catalogUid").apply();
    clearDisplayed(context);
    if (!ReportMessagingService.prefs(context).getBoolean("enabled", false))
      FirebaseMessaging.getInstance().setAutoInitEnabled(false);
    return user.isEmpty() ? Tasks.forResult(null) : ref(context, user).delete();
  }

  private static Task<Void> register(Context context, String uid, String token, boolean catalog) {
    Map<String, Object> data = new HashMap<>();
    data.put("uid", uid);
    data.put("installation", ReportMessagingService.installation(context));
    data.put("token", token);
    data.put("versionCode", BuildConfig.VERSION_CODE);
    if (catalog) data.put("catalogNotices", true);
    data.put("updatedAt", FieldValue.serverTimestamp());
    return ref(context, uid).set(data);
  }

  static void refresh(Context context, String token) {
    if (enabled(context) && permission(context)) register(context, uid(context), token, catalogEnabled(context));
  }

  static void receive(Context context, Map<String, String> data) {
    if (!enabled(context) || !permission(context) || !uid(context).equals(data.get("uid"))
        || !ReportMessagingService.installation(context).equals(data.get("installation"))) return;
    String version = data.get("version"), rollout = data.get("rollout");
    int code;
    try { code = Integer.parseInt(data.get("code")); } catch (RuntimeException invalid) { return; }
    if (code <= BuildConfig.VERSION_CODE || version == null || !version.matches("[0-9]+\\.[0-9]+\\.[0-9]+")
        || rollout == null || !rollout.matches("[a-f0-9-]{36}")
        || (rollout + ":" + code).equals(prefs(context).getString("seen", ""))) return;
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
      if (Boolean.TRUE.equals(access.getBoolean("blocked")) || Boolean.TRUE.equals(access.getBoolean("deleted"))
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
    prefs(context).edit().putString("seen", rollout + ":" + code).apply();
  }
}
