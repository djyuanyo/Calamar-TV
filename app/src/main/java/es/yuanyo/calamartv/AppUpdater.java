package es.yuanyo.calamartv;

import android.app.Activity;
import android.app.Application;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.widget.Toast;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Enforces the latest signed release on every Android screen, including playback. */
final class AppUpdater implements Application.ActivityLifecycleCallbacks {
  private static final long CHECK_INTERVAL = 5 * 60 * 1000L;
  private static final long RETRY_INTERVAL = 60 * 1000L;
  private static final String REQUIRED_MANIFEST = "required-manifest";
  private final Application app;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private final SharedPreferences saved;
  private Activity foreground;
  private UpdateInfo required;
  private String manifest, errorMessage;
  private boolean checking, launching;
  private String audience;
  private String rollout;
  private boolean allowed;
  private long nextCheck, verifyingId = -1, verifiedId = -1;
  private final Runnable automaticCheck = () -> check(false);
  private final Runnable poll = this::pollDownload;
  private static boolean instrumentation;

  AppUpdater(Application app) {
    this.app = app;
    saved = app.getSharedPreferences("apk-updates", Activity.MODE_PRIVATE);
    // Resume a known mandatory update even offline and import a download from the previous updater.
    manifest = saved.getString(REQUIRED_MANIFEST, saved.getString("manifest", null));
    required = parse(manifest);
    audience = saved.getString("update-audience", null);
    rollout = saved.getString("update-rollout", "");
    SharedCatalog.auth(app).addAuthStateListener(auth -> refreshAudience());
    SharedCatalog.document(app).addSnapshotListener(com.google.firebase.firestore.MetadataChanges.INCLUDE, (doc, error) -> {
      if (instrumentation || error != null || doc == null || doc.getMetadata().isFromCache()
          || doc.getMetadata().hasPendingWrites()) return;
      try {
        JSONObject data = doc.exists() ? new JSONObject(doc.getString("json")) : new JSONObject();
        String mode = "admin".equals(data.optString("appUpdates")) ? "admin" : "all";
        String release = data.optString("appUpdateRollout");
        if (mode.equals(audience) && release.equals(rollout)) return;
        audience = mode;
        rollout = release;
        saved.edit().putString("update-audience", mode).putString("update-rollout", release).apply();
        nextCheck = 0;
        refreshAudience();
      } catch (Exception ignored) { /* Keep the last server-confirmed policy. */ }
    });
    if (required == null || !required.newerThan(BuildConfig.VERSION_CODE)) {
      required = null;
      manifest = null;
      saved.edit().remove(REQUIRED_MANIFEST).apply();
      if (downloadId() != -1) clearDownload();
    }
  }

  private boolean canOfferUpdate() {
    return instrumentation || UpdateAudience.eligible(audience, SharedCatalog.administrator(SharedCatalog.auth(app).getCurrentUser()));
  }

  private void refreshAudience() {
    if (instrumentation) return;
    boolean next = canOfferUpdate();
    if (!next) {
      handler.removeCallbacks(poll);
      if (foreground instanceof RequiredUpdateActivity) foreground.finish();
    } else {
      if (!allowed) nextCheck = 0;
      if (foreground instanceof RequiredUpdateActivity) pollDownload();
      else enforceUpdate();
    }
    allowed = next;
    scheduleCheck();
  }

  @Override public void onActivityResumed(Activity activity) {
    foreground = activity;
    if (activity.getIntent() != null && activity.getIntent().getBooleanExtra(UpdateNotices.OPEN, false)) {
      activity.getIntent().removeExtra(UpdateNotices.OPEN);
      nextCheck = 0;
    }
    if (activity instanceof RequiredUpdateActivity) {
      launching = false;
      if (required == null || !canOfferUpdate()) { activity.finish(); return; }
      pollDownload();
    } else enforceUpdate();
    scheduleCheck();
  }

  @Override public void onActivityPaused(Activity activity) {
    if (foreground != activity) return;
    foreground = null;
    handler.removeCallbacks(automaticCheck);
    handler.removeCallbacks(poll);
  }

  @Override public void onActivityCreated(Activity activity, Bundle state) {}
  @Override public void onActivityStarted(Activity activity) {}
  @Override public void onActivityStopped(Activity activity) {}
  @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
  @Override public void onActivityDestroyed(Activity activity) {}

  private void scheduleCheck() {
    handler.removeCallbacks(automaticCheck);
    if (!instrumentation && canOfferUpdate() && foreground != null && !checking && downloadId() == -1) {
      handler.postDelayed(automaticCheck, Math.max(0, nextCheck - SystemClock.elapsedRealtime()));
    }
  }

  void check(boolean manual) {
    if (foreground == null || checking || instrumentation) return;
    if (!canOfferUpdate()) {
      if (manual) toast(audience == null ? "Todavía no se pudo comprobar si hay una actualización disponible."
          : "La actualización todavía no está disponible para usuarios.");
      return;
    }
    if (downloadId() != -1) return;
    checking = true;
    if (manual) toast("Buscando actualizaciones…");
    worker.execute(() -> {
      String fetched = fetchManifest();
      UpdateInfo latest = parse(fetched);
      handler.post(() -> {
        checking = false;
        nextCheck = SystemClock.elapsedRealtime() + (latest == null ? RETRY_INTERVAL : CHECK_INTERVAL);
        if (!canOfferUpdate()) { scheduleCheck(); return; }
        if (latest != null && latest.newerThan(BuildConfig.VERSION_CODE)) {
          if (downloadId() == -1 && (required == null || latest.code > required.code
              || (latest.code == required.code && !latest.sha256.equals(required.sha256)))) {
            require(latest, fetched);
          } else enforceUpdate();
        } else if (manual && foreground != null) toast(latest == null
            ? "No se pudo comprobar la actualización. Prueba más tarde."
            : "Ya tienes la última versión: " + BuildConfig.VERSION_NAME);
        scheduleCheck();
      });
    });
  }

  private String fetchManifest() {
    try {
      HttpURLConnection connection = (HttpURLConnection) new URL(UpdateInfo.MANIFEST).openConnection();
      connection.setConnectTimeout(8000);
      connection.setReadTimeout(8000);
      connection.setUseCaches(false);
      connection.setRequestProperty("User-Agent", "CalamarTV/" + BuildConfig.VERSION_NAME);
      try {
        return connection.getResponseCode() == 200 ? Io.read(connection.getInputStream()) : null;
      } finally { connection.disconnect(); }
    } catch (Exception unavailable) { return null; }
  }

  private static UpdateInfo parse(String raw) {
    if (raw == null) return null;
    try { return new UpdateInfo(new JSONObject(raw)); }
    catch (Exception invalid) { return null; }
  }

  private void require(UpdateInfo latest, String raw) {
    required = latest;
    manifest = raw;
    saved.edit().putString(REQUIRED_MANIFEST, raw).apply();
    if (foreground instanceof RequiredUpdateActivity) pollDownload();
    else enforceUpdate();
  }

  private void enforceUpdate() {
    if (!canOfferUpdate() || required == null || foreground == null || foreground.isFinishing() || launching
        || foreground instanceof RequiredUpdateActivity) return;
    launching = true;
    foreground.startActivity(new Intent(foreground, RequiredUpdateActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
  }

  private DownloadManager downloads() { return app.getSystemService(DownloadManager.class); }
  private long downloadId() { return saved.getLong("download", -1); }

  private void download() {
    if (!canOfferUpdate() || downloadId() != -1) return;
    try {
      File directory = app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
      if (directory == null) throw new IOException("Sin espacio de descargas");
      String name = "Calamar-TV-" + required.version + ".apk";
      File file = new File(directory, name);
      if (file.exists() && !file.delete()) throw new IOException("No se pudo preparar la descarga");
      DownloadManager.Request request = new DownloadManager.Request(Uri.parse(required.url))
          .setTitle("Calamar TV " + required.version)
          .setDescription("Actualización de Calamar TV")
          .setMimeType("application/vnd.android.package-archive")
          .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
          .setDestinationInExternalFilesDir(app, Environment.DIRECTORY_DOWNLOADS, name);
      long id = downloads().enqueue(request);
      saved.edit().putLong("download", id).putString("manifest", manifest)
          .putString("path", file.getAbsolutePath()).apply();
      errorMessage = null;
      pollDownload();
    } catch (Exception error) {
      retryDownload("No se pudo iniciar la descarga. Comprueba el espacio disponible y vuelve a intentarlo.");
    }
  }

  private void pollDownload() {
    handler.removeCallbacks(poll);
    if (!canOfferUpdate() || !(foreground instanceof RequiredUpdateActivity) || required == null) return;
    long id = downloadId();
    if (id == -1) {
      show(errorMessage == null ? "Versión disponible: " + required.version : errorMessage,
          "Actualizar", this::download);
      return;
    }
    if (verifiedId == id) {
      show(errorMessage == null ? "Actualización descargada. Android te pedirá confirmar la instalación." : errorMessage,
          "Instalar", this::installDownloaded);
      return;
    }
    if (verifyingId == id) {
      show("Comprobando la integridad del archivo…", "Comprobando…", null, null, false, false);
      return;
    }
    try (Cursor result = downloads().query(new DownloadManager.Query().setFilterById(id))) {
      if (result == null || !result.moveToFirst()) {
        retryDownload("La descarga ya no está disponible. Vuelve a intentarlo.");
        return;
      }
      int state = result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
      if (state == DownloadManager.STATUS_FAILED) retryDownload("La descarga ha fallado. Vuelve a intentarlo.");
      else if (state == DownloadManager.STATUS_SUCCESSFUL) {
        show("Comprobando la integridad del archivo…", "Comprobando…", null, null, false, false);
        verifyDownload(id, required, new File(saved.getString("path", "")));
      } else {
        long received = result.getLong(result.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
        long total = result.getLong(result.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
        boolean paused = state == DownloadManager.STATUS_PAUSED;
        boolean pending = state == DownloadManager.STATUS_PENDING;
        show(paused ? "Esperando conexión para continuar la descarga…" : pending ? "Preparando la descarga…" : "",
            paused ? "En pausa" : "Descargando…", null,
            new UpdateProgress(received, total, required.bytes), true, !paused);
        handler.postDelayed(poll, 2000);
      }
    } catch (Exception error) { retryDownload("No se pudo recuperar la descarga. Vuelve a intentarlo."); }
  }

  private void verifyDownload(long id, UpdateInfo info, File file) {
    verifyingId = id;
    worker.execute(() -> {
      String failure = null;
      try {
        info.verifyFile(file);
        PackageInfo apk = app.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), 0);
        long code = apk == null ? 0 : Build.VERSION.SDK_INT >= 28 ? apk.getLongVersionCode() : apk.versionCode;
        if (apk == null || !app.getPackageName().equals(apk.packageName) || code != info.code)
          throw new IOException("La APK no corresponde a esta actualización.");
      } catch (Exception error) {
        failure = error.getMessage();
        if (failure == null) failure = "No se pudo comprobar la actualización. Vuelve a descargarla.";
      }
      final String message = failure;
      handler.post(() -> {
        verifyingId = -1;
        if (downloadId() != id) return;
        if (message != null) retryDownload(message);
        else { verifiedId = id; pollDownload(); }
      });
    });
  }

  private void installDownloaded() {
    if (!canOfferUpdate() || !(foreground instanceof RequiredUpdateActivity) || verifiedId != downloadId() || verifiedId == -1) return;
    if (Build.VERSION.SDK_INT >= 26 && !app.getPackageManager().canRequestPackageInstalls()) {
      errorMessage = "Permite instalar aplicaciones desde Calamar TV en Ajustes y pulsa Instalar al volver.";
      try {
        foreground.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + app.getPackageName())));
      } catch (android.content.ActivityNotFoundException unsupported) { pollDownload(); }
      return;
    }
    try {
      Uri uri = downloads().getUriForDownloadedFile(verifiedId);
      if (uri == null) { retryDownload("La descarga ya no está disponible. Vuelve a intentarlo."); return; }
      errorMessage = null;
      Intent install = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      foreground.startActivity(install);
    } catch (Exception error) {
      errorMessage = "No se pudo abrir el instalador de Android. Vuelve a intentarlo.";
      pollDownload();
    }
  }

  private void clearDownload() {
    long id = downloadId();
    saved.edit().remove("download").remove("manifest").remove("path").apply();
    verifiedId = -1;
    if (id != -1) {
      try { downloads().remove(id); } catch (RuntimeException ignored) { }
    }
  }

  private void retryDownload(String message) {
    clearDownload();
    errorMessage = message;
    pollDownload();
    scheduleCheck();
  }

  private void show(String message, String button, Runnable run) {
    show(message, button, run, null, false, false);
  }

  private void show(String message, String button, Runnable run,
      UpdateProgress progress, boolean busy, boolean animate) {
    ((RequiredUpdateActivity) foreground).showUpdate(message, button, run, progress, busy, animate);
  }

  private void toast(String message) { Toast.makeText(app, message, Toast.LENGTH_LONG).show(); }

  static void isolateTestProcess() {
    if (!BuildConfig.DEBUG) throw new IllegalStateException("Instrumentation only");
    instrumentation = true;
  }

  void useTestUpdate(String raw) {
    if (!instrumentation) throw new IllegalStateException("Instrumentation only");
    UpdateInfo update = parse(raw);
    required = update != null && update.newerThan(BuildConfig.VERSION_CODE) ? update : null;
    manifest = required == null ? null : raw;
    if (required == null && foreground instanceof RequiredUpdateActivity) foreground.finish();
    else enforceUpdate();
  }
}
