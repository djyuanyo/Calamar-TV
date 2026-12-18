package es.yuanyo.calamartv;

import android.app.Application;

public final class CalamarApp extends Application {
  AppUpdater updates;

  @Override public void onCreate() {
    super.onCreate();
    SharedCatalog.app(this); // FCM can start this process before an Activity.
    UpdateNotices.createChannels(this);
    CatalogNotices.createChannels(this);
    SharedCatalog.auth(this).addAuthStateListener(auth -> {
      if (!UpdateNotices.enabled(this)) UpdateNotices.clearDisplayed(this);
      if (SharedCatalog.administrator(auth.getCurrentUser())
          && ReportMessagingService.prefs(this).getBoolean("enabled", false)) {
        com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken()
            .addOnSuccessListener(token -> ReportMessagingService.refresh(this, token));
      }
    });
    AppAccess.observe(this, state -> {
      if (state == AppAccess.State.ALLOWED && UpdateNotices.enabled(this))
        com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken()
          .addOnSuccessListener(token -> UpdateNotices.refresh(this, token));
    });
    updates = new AppUpdater(this);
    registerActivityLifecycleCallbacks(updates);
    registerActivityLifecycleCallbacks(new ChannelReports.CorrectionNotices());
  }
}
