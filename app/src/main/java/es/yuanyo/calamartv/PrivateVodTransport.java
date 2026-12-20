package es.yuanyo.calamartv;

import android.content.Context;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.auth.FirebaseUser;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;

/** Reserved for the staged catalogue. Never use as a general player source factory. */
@android.annotation.SuppressLint("UnsafeOptInUsageError")
final class PrivateVodTransport {
  private static final OkHttpClient HTTP = new OkHttpClient.Builder()
      .followRedirects(false).followSslRedirects(false)
      .connectTimeout(10, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS)
      .build();

  static DataSource.Factory factory(Context context) {
    final Context app = context.getApplicationContext();
    final String uid = currentUid(app);
    return new ResolvingDataSource.Factory(new OkHttpDataSource.Factory(HTTP), data ->
        data.withRequestHeaders(PrivateVodRequest.headers(
            data.uri.toString(), data.httpRequestHeaders, () -> currentToken(app, uid))));
  }

  static String currentUid(Context app) {
    FirebaseUser user = SharedCatalog.auth(app).getCurrentUser();
    return user == null || user.isAnonymous() || !user.isEmailVerified() ? null : user.getUid();
  }

  static String currentToken(Context app, String uid) throws IOException {
    FirebaseUser user = SharedCatalog.auth(app).getCurrentUser();
    if (uid == null || user == null || !uid.equals(user.getUid()) || user.isAnonymous() || !user.isEmailVerified()) return null;
    try {
      String token = Tasks.await(user.getIdToken(false), 6, TimeUnit.SECONDS).getToken();
      return uid.equals(currentUid(app)) ? token : null;
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw new IOException("Se interrumpió la sesión de vídeo.");
    } catch (Exception unavailable) {
      throw new IOException("No se pudo comprobar la sesión de vídeo.");
    }
  }

  private PrivateVodTransport() {}
}
