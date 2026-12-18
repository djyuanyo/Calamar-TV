package es.yuanyo.calamartv;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.firestore.DocumentReference;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

public final class ReportMessagingService extends FirebaseMessagingService {
  static final String EXTRA_REPORT = "calamarReportId";
  static final String CHANNEL = "calamar_playback_reports";

  static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("admin_report_phone", MODE_PRIVATE);
  }

  static synchronized String installation(Context context) {
    SharedPreferences prefs = prefs(context);
    String id = prefs.getString("installation", null);
    if (id == null) {
      id = UUID.randomUUID().toString();
      prefs.edit().putString("installation", id).apply();
    }
    return id;
  }

  static DocumentReference phone(Context context) {
    return ChannelReports.inbox(context).getFirestore().document("calamarPrivate/reportPhone");
  }

  static boolean owns(Context context, DocumentSnapshot phone) {
    return installation(context).equals(phone.getString("installation"));
  }

  private static Map<String, Object> registration(Context context, String token) {
    Map<String, Object> data = new HashMap<>();
    data.put("installation", installation(context));
    data.put("token", token);
    data.put("updatedAt", FieldValue.serverTimestamp());
    return data;
  }

  static Task<Void> enable(Context context) {
    return FirebaseMessaging.getInstance().getToken().onSuccessTask(token ->
        phone(context).set(registration(context, token))).onSuccessTask(done -> {
          prefs(context).edit().putBoolean("enabled", true).apply();
          return Tasks.forResult(null);
        });
  }

  static Task<Void> disable(Context context) {
    DocumentReference ref = phone(context);
    return ref.getFirestore().<Void>runTransaction(tx -> {
      if (owns(context, tx.get(ref))) tx.delete(ref);
      return null;
    }).onSuccessTask(done -> {
      prefs(context).edit().putBoolean("enabled", false).apply();
      context.getSystemService(NotificationManager.class).cancelAll();
      return Tasks.forResult(null);
    });
  }

  static void refresh(Context context, String token) {
    if (!prefs(context).getBoolean("enabled", false)
        || !SharedCatalog.administrator(SharedCatalog.auth(context).getCurrentUser())) return;
    DocumentReference ref = phone(context);
    ref.getFirestore().runTransaction(tx -> {
      DocumentSnapshot current = tx.get(ref);
      if (owns(context, current) && !token.equals(current.getString("token"))) {
        tx.set(ref, registration(context, token));
      }
      return null;
    });
  }

  @Override public void onNewToken(String token) {
    refresh(this, token);
    UpdateNotices.refresh(this, token);
  }

  static void createChannel(Context context) {
    if (Build.VERSION.SDK_INT >= 26) {
      context.getSystemService(NotificationManager.class).createNotificationChannel(
          new NotificationChannel(CHANNEL, "Avisos de reproducción", NotificationManager.IMPORTANCE_HIGH));
    }
  }

  @Override public void onMessageReceived(RemoteMessage message) {
    Map<String, String> data = message.getData();
    if ("apk-release".equals(data.get("type"))) { UpdateNotices.receive(this, data); return; }
    if ("catalog-episode".equals(data.get("type")) || "catalog-movie".equals(data.get("type"))) {
      CatalogNotices.receive(this, data); return;
    }
    String report = data.get("reportId");
    if (report == null || !report.matches("[a-zA-Z0-9]{20}")
        || !installation(this).equals(data.get("installation"))
        || !prefs(this).getBoolean("enabled", false)
        || !SharedCatalog.administrator(SharedCatalog.auth(this).getCurrentUser())) return;
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
        != PackageManager.PERMISSION_GRANTED) return;

    createChannel(this);
    Intent intent = new Intent(this, AdminActivity.class)
        .setData(new Uri.Builder().scheme("calamar-report").authority("open").appendPath(report).build())
        .putExtra(EXTRA_REPORT, report);
    PendingIntent open = PendingIntent.getActivity(this, 0, intent,
        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    NotificationCompat.Builder notification = new NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_report_notification).setContentTitle("Aviso de reproducción")
        .setContentText(data.get("body")).setStyle(new NotificationCompat.BigTextStyle().bigText(data.get("body")))
        .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
    getSystemService(NotificationManager.class).notify(report, 1, notification.build());
  }
}
