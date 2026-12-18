package es.yuanyo.calamartv;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.firestore.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Personal notices are data-only and bound to an explicitly enabled account and installation. */
final class CatalogNotices {
  private static final String EPISODES = "calamar_new_episodes";
  private static final String MOVIES = "calamar_recommended_movies";
  private static final String TAG = "calamar_catalog_";
  private static final int NOTICE_ID = 1810;

  static void createChannels(Context c) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager m = c.getSystemService(NotificationManager.class);
    m.createNotificationChannel(new NotificationChannel(EPISODES, "Nuevos capítulos", NotificationManager.IMPORTANCE_DEFAULT));
    m.createNotificationChannel(new NotificationChannel(MOVIES, "Películas recomendadas", NotificationManager.IMPORTANCE_DEFAULT));
  }

  static void clearDisplayed(Context c) {
    NotificationManager manager = c.getSystemService(NotificationManager.class);
    for (android.service.notification.StatusBarNotification n : manager.getActiveNotifications())
      if (n.getTag() != null && n.getTag().startsWith(TAG)) manager.cancel(n.getTag(), n.getId());
  }

  static void receive(Context c, Map<String, String> data) {
    String uid = UpdateNotices.uid(c);
    if (!UpdateNotices.catalogEnabled(c) || !UpdateNotices.appPermission(c)
        || !uid.equals(data.get("uid")) || !ReportMessagingService.installation(c).equals(data.get("installation"))) return;
    String kind = data.get("type"), id = data.get("id"), page = data.get("page"), item = data.get("item");
    boolean episode = "catalog-episode".equals(kind);
    if (!episode && !"catalog-movie".equals(kind)) return;
    if (id == null || !id.matches("[0-9a-f]{64}") || item == null || page == null
        || !(episode ? Arrays.asList("series", "documentales").contains(page) : "peliculas".equals(page))) return;
    Uri.Builder route = new Uri.Builder().scheme("calamartv").authority("open").appendPath(page).appendPath(item);
    String chapter = data.get("episode");
    if (episode && chapter != null && chapter.length() <= 200) route.appendQueryParameter("capitulo", chapter);
    Uri target = route.build();
    if (AppLink.parse(target.toString()) == null) return;
    String title = data.get("title"), body = data.get("body");
    if (title == null || title.isEmpty() || title.length() > 200 || body == null || body.length() > 240) return;
    SharedPreferences seen = c.getSharedPreferences("catalog_notice_seen", Context.MODE_PRIVATE);
    String seenKey = uid + ":" + id;
    if (seen.contains(seenKey)) return;
    try {
      DocumentSnapshot access = Tasks.await(SharedCatalog.document(c).getFirestore()
          .document("calamarUserAccess/" + uid).get(Source.SERVER), 5, TimeUnit.SECONDS);
      if (Boolean.TRUE.equals(access.getBoolean("blocked")) || Boolean.TRUE.equals(access.getBoolean("deleted"))
          || !UpdateNotices.catalogEnabled(c) || !uid.equals(UpdateNotices.uid(c))) return;
    } catch (Exception offline) { return; }
    createChannels(c);
    String channel = episode ? EPISODES : MOVIES;
    NotificationManager manager = c.getSystemService(NotificationManager.class);
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(channel).getImportance() == NotificationManager.IMPORTANCE_NONE) return;
    PendingIntent open = PendingIntent.getActivity(c, id.hashCode(),
        new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(target)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
        != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
    manager.notify(TAG + id, NOTICE_ID, new NotificationCompat.Builder(c, channel)
        .setSmallIcon(R.drawable.ic_report_notification).setContentTitle(title).setContentText(body)
        .setStyle(new NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(open)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true).setOnlyAlertOnce(true).build());
    SharedPreferences.Editor saved = seen.edit();
    // Bound the local deduplication ledger; the server also keeps a durable published-catalog cursor.
    long now = System.currentTimeMillis();
    for (Map.Entry<String, ?> entry : seen.getAll().entrySet())
      if (entry.getValue() instanceof Long && now - (Long) entry.getValue() > 30L * 86400000L) saved.remove(entry.getKey());
    saved.putLong(seenKey, now).apply();
  }
}
