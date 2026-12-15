package es.yuanyo.calamartv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.widget.*;
import androidx.credentials.*;
import androidx.credentials.exceptions.GetCredentialException;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.ListenerRegistration;
import com.google.firebase.firestore.Query;
import com.google.firebase.firestore.Source;
import java.io.File;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.UUID;
import org.json.*;

/** Shared catalog administration. Google credentials never pass through a WebView. */
public class AdminActivity extends Activity {
  private static final int BG = 0xff0b0d10, FG = 0xfff5f5f5, ACC = 0xffd6ff00;
  private LinearLayout body;
  private TextView status;
  private JSONObject catalog;
  private long revision;
  private boolean loading, saving;
  private EditText pendingCover;
  private Runnable pendingCoverReady;
  private String adminSection = "events";
  private FirebaseAuth.AuthStateListener authListener;
  private ListenerRegistration unreadReports, reportList;
  private TextView notificationDot;
  private boolean hasUnreadReports;
  private boolean watchingReports;
  private int reportLimit = 30;
  private String selectedReport;
  private static final int REPORT_PERMISSION = 718;

  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    selectedReport = getIntent().getStringExtra(ReportMessagingService.EXTRA_REPORT);
    if (selectedReport != null && selectedReport.matches("[a-zA-Z0-9]{20}")) adminSection = "notifications";
    else selectedReport = null;
    getWindow().setStatusBarColor(BG);
    getWindow().setNavigationBarColor(BG);
    draw();
    authListener =
        auth -> {
          catalog = null;
          if (SharedCatalog.administrator(auth.getCurrentUser())) load();
          else {
            stopWatchingReports();
            hasUnreadReports = false;
            draw();
          }
        };
    SharedCatalog.auth(this).addAuthStateListener(authListener);
  }

  @Override
  protected void onStart() {
    super.onStart();
    watchingReports = true;
    watchUnreadReports();
    if ("notifications".equals(adminSection)) draw();
  }

  @Override
  protected void onStop() {
    watchingReports = false;
    stopWatchingReports();
    super.onStop();
  }

  @Override
  protected void onDestroy() {
    stopPhoneLogin();
    if (authListener != null) SharedCatalog.auth(this).removeAuthStateListener(authListener);
    super.onDestroy();
  }

  private void draw() {
    if (isFinishing()) return;
    if (reportList != null) { reportList.remove(); reportList = null; }
    notificationDot = null;
    stopPhoneLogin();
    ScrollView scroll = new ScrollView(this);
    scroll.setBackgroundColor(BG);
    body = new LinearLayout(this);
    body.setOrientation(LinearLayout.VERTICAL);
    body.setPadding(dp(20), dp(16), dp(20), dp(32));
    body.setFitsSystemWindows(true);
    scroll.addView(body);
    setContentView(scroll);
    addButton("‹ Volver", this::finish);
    TextView title = label("ADMINISTRACIÓN", 25);
    title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    body.addView(title);
    status = label("", 15);
    status.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
    body.addView(status);
    if (!SharedCatalog.administrator(SharedCatalog.auth(this).getCurrentUser())) {
      addButton("Iniciar sesión con el móvil", this::phoneLogin);
      addButton("Continuar con Google", this::signIn);
      if (SharedCatalog.auth(this).getCurrentUser() != null) {
        status.setText("La cuenta seleccionada no es administradora.");
        addButton("Cerrar sesión", () -> SharedCatalog.auth(this).signOut());
      }
      body.addView(
          label(
              "En televisores sin acceso de Google puedes administrar desde la web. Los canales"
                  + " publicados aparecerán aquí automáticamente.",
              15));
      addButton("Administrar en el navegador", this::openWeb);
      return;
    }
    body.addView(
        label(
            "Publica canales y eventos para la web, Android y Android TV.",
            16));
    addButton("Cerrar sesión de Google", () -> SharedCatalog.auth(this).signOut());
    addButton("Recargar catálogo", this::load);
    addButton("Usuarios y acceso", () -> startActivity(new android.content.Intent(this, UsersActivity.class)));
    showNotificationsButton();
    watchUnreadReports();
    if ("notifications".equals(adminSection)) {
      showNotifications();
      return;
    }
    if (loading) {
      status.setText("Cargando catálogo…");
      return;
    }
    if (catalog == null) {
      status.setText("Pulsa Recargar catálogo para conectar.");
      return;
    }
    body.addView(label("Canales · " + catalog.optJSONArray("channels").length() + "   /   Eventos · " + (catalog.optJSONArray("events") == null ? 0 : catalog.optJSONArray("events").length()), 15));
    final boolean libraryOn = Library.visible(catalog);
    addButton("Películas, Series y Documentales: " + (libraryOn ? "visibles para todos · Ocultar" : "solo los ves tú · Mostrar a todos"), () -> {
      try { JSONObject next = copy(); next.put("libraryVisible", !libraryOn); SharedCatalog.validate(next); publish(next); }
      catch (Exception error) { fail(error); }
    });
    for (String section : new String[]{"channels", "events", "leagues", "teams"}) {
      String sectionTitle = section.equals("channels") ? "Canales" : section.equals("events") ? "Eventos" : section.equals("leagues") ? "Ligas" : "Equipos";
      addButton((adminSection.equals(section) ? "• " : "") + sectionTitle, () -> { adminSection = section; draw(); });
    }
    if (adminSection.equals("leagues") || adminSection.equals("teams")) { entitySection(adminSection); return; }
    addButton("Crear canal", () -> edit(null));
    addButton("Crear evento", () -> editEvent(null));
    JSONArray events = catalog.optJSONArray("events");
    if (events != null && adminSection.equals("events")) {
      body.addView(label("EVENTOS PUBLICADOS · " + events.length(), 18));
      java.util.List<JSONObject> ordered = new java.util.ArrayList<>();
      for (int i = 0; i < events.length(); i++) if (events.optJSONObject(i) != null) ordered.add(events.optJSONObject(i));
      java.util.Collections.sort(ordered, (a,b) -> Long.compare(SportsCatalog.instant(a.optString("startAt")), SportsCatalog.instant(b.optString("startAt"))));
      EditText query = input(body, "Buscar eventos", "");
      LinearLayout eventRows = new LinearLayout(this); eventRows.setOrientation(LinearLayout.VERTICAL); body.addView(eventRows);
      final LinearLayout mainBody = body;
      Runnable drawEvents = () -> {
      eventRows.removeAllViews(); body = eventRows;
      for (JSONObject event : ordered) {
        if (!event.optString("name").toLowerCase(java.util.Locale.ROOT).contains(query.getText().toString().trim().toLowerCase(java.util.Locale.ROOT))) continue;
        if (event == null) continue;
        body.addView(label((event.optBoolean("featured") ? "★ " : "") + event.optString("name") + "\n" + SportsCatalog.meta(event, catalog), 17));
        addButton("Editar evento: " + event.optString("name"), () -> editEvent(event));
        addButton("Copiar enlace del evento", () -> copyLink(event.optString("id")));
        addButton("Eliminar evento: " + event.optString("name"), () -> new AlertDialog.Builder(this)
            .setTitle("¿Eliminar el evento?").setMessage(event.optString("name"))
            .setNegativeButton("Cancelar", null).setPositiveButton("Eliminar", (d, w) -> {
              try { JSONObject next = copy(); next.put("events", withoutChannel(next.getJSONArray("events"), event.getString("id"))); publish(next); }
              catch (Exception error) { fail(error); }
            }).show());
      }
      body = mainBody;
      };
      query.addTextChangedListener(watcher(drawEvents)); drawEvents.run();
    }
    if (!adminSection.equals("channels")) return;
    JSONArray channels = catalog.optJSONArray("channels");
    body.addView(label("CANALES PUBLICADOS · " + channels.length(), 18));
    ArrayList<JSONObject> ordered = new ArrayList<>();
    for (int i = 0; i < channels.length(); i++) {
      JSONObject channel = channels.optJSONObject(i);
      if (channel != null) ordered.add(channel);
    }
    ordered.sort(java.util.Comparator.comparing(channel -> channel.optString("name"), Catalog.channelNameOrder()));
    for (JSONObject channel : ordered) {
      String id = channel.optString("id");
      body.addView(
          label(
              (contains(catalog.optJSONArray("featured"), id) ? "★ " : "")
                  + channel.optString("name")
                  + " · "
                  + channel.optString("group", "Calamar TV"),
              18));
      addButton("Editar " + channel.optString("name"), () -> edit(channel));
      addButton(
          "Eliminar " + channel.optString("name"),
          () ->
              new AlertDialog.Builder(this)
                  .setTitle("¿Retirar del catálogo público?")
                  .setMessage(channel.optString("name") + " y sus eventos asociados")
                  .setNegativeButton("Cancelar", null)
                  .setPositiveButton(
                      "Eliminar",
                      (d, w) -> {
                        try {
                          JSONObject next = copy();
                          JSONArray remaining = new JSONArray();
                          JSONArray linked = next.optJSONArray("events");
                          if (linked != null) for (int e = 0; e < linked.length(); e++)
                            if (!id.equals(linked.getJSONObject(e).getString("channelId"))) remaining.put(linked.get(e));
                          next.put("events", remaining);
                          // Imported matches of that channel go back to «Canal por confirmar».
                          JSONArray fixtures = next.optJSONArray("fixtures");
                          if (fixtures != null) for (int f = 0; f < fixtures.length(); f++)
                            if (id.equals(fixtures.getJSONObject(f).optString("channelId"))) fixtures.getJSONObject(f).remove("channelId");
                          next.put("channels", withoutChannel(next.getJSONArray("channels"), id));
                          next.put("featured", withoutId(next.getJSONArray("featured"), id));
                          next.put("hidden", withoutId(next.getJSONArray("hidden"), id));
                          publish(next);
                        } catch (Exception error) {
                          fail(error);
                        }
                      })
                  .show());
    }
  }

  private void signIn() {
    status.setText("Abriendo Google…");
    try {
      GetSignInWithGoogleOption option =
          new GetSignInWithGoogleOption.Builder(SharedCatalog.GOOGLE_CLIENT_ID).build();
      GetCredentialRequest request =
          new GetCredentialRequest.Builder().addCredentialOption(option).build();
      CredentialManager.create(this)
          .getCredentialAsync(
              this,
              request,
              null,
              command -> runOnUiThread(command),
              new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                  try {
                    Credential credential = response.getCredential();
                    if (!(credential instanceof CustomCredential)
                        || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(
                            credential.getType()))
                      throw new IllegalStateException("Google no devolvió una cuenta compatible.");
                    GoogleIdTokenCredential google =
                        GoogleIdTokenCredential.createFrom(credential.getData());
                    SharedCatalog.auth(AdminActivity.this)
                        .signInWithCredential(
                            GoogleAuthProvider.getCredential(google.getIdToken(), null))
                        .addOnFailureListener(AdminActivity.this::fail);
                  } catch (Exception error) {
                    fail(error);
                  }
                }

                @Override
                public void onError(GetCredentialException error) {
                  status.setText(
                      "No se completó el acceso con Google. Puedes volver a intentarlo o"
                          + " administrar desde el navegador.");
                }
              });
    } catch (Exception error) {
      fail(error);
    }
  }

  private void load() {
    if (loading
        || saving
        || !SharedCatalog.administrator(SharedCatalog.auth(this).getCurrentUser())) return;
    loading = true;
    draw();
    SharedCatalog.document(this)
        .get(Source.SERVER)
        .addOnSuccessListener(
            snapshot -> {
              if (isFinishing()) return;
              loading = false;
              try {
                if (snapshot.exists()) {
                  catalog = SharedCatalog.decode(snapshot);
                  Long rev = snapshot.getLong("revision");
                  if (rev == null || rev < 1)
                    throw new JSONException("Revisión del catálogo no válida");
                  revision = rev;
                } else {
                  catalog =
                      SharedCatalog.validate(
                          new JSONObject(Io.read(getAssets().open("custom.json"))));
                  revision = 0;
                }
                draw();
                status.setText("Conectado · Revisión " + revision);
              } catch (Exception error) {
                catalog = null;
                draw();
                fail(error);
              }
            })
        .addOnFailureListener(
            error -> {
              loading = false;
              draw();
              fail(error);
            });
  }

  private void publish(JSONObject next) {
    if (saving || loading) return;
    saving = true;
    status.setText("Publicando…");
    SharedCatalog.publish(this, next, revision)
        .addOnSuccessListener(
            saved -> {
              saving = false;
              catalog = next;
              revision = saved;
              SharedCatalog.cache(this, next);
              draw();
              status.setText("Publicado. La web y la app reciben los cambios automáticamente.");
            })
        .addOnFailureListener(
            error -> {
              saving = false;
              // Keep the last confirmed catalog. A stale revision always requires a fresh read.
              fail(error);
            });
  }

  private void edit(JSONObject existing) {
    if (catalog == null || saving) return;
    LinearLayout form = new LinearLayout(this);
    form.setOrientation(LinearLayout.VERTICAL);
    form.setPadding(dp(20), dp(8), dp(20), dp(8));
    EditText name = input(form, "Nombre", existing == null ? "" : existing.optString("name"));
    EditText group =
        categoryInput(form, existing == null ? "Calamar TV" : existing.optString("group", "Calamar TV"));
    String savedLogo = existing == null ? "" : existing.optString("logo");
    EditText logo = input(form, "Logo HTTPS (opcional)", savedLogo.startsWith("https://") ? savedLogo : "");
    logo.setTag(savedLogo.startsWith("data:image/") ? savedLogo : "");
    ImageView preview = new ImageView(this);
    preview.setContentDescription("Vista previa del logo del canal");
    preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
    form.addView(preview, new LinearLayout.LayoutParams(dp(128), dp(128)));
    Runnable showLogo = () -> previewChannelLogo(preview, channelLogo(logo));
    logo.addTextChangedListener(watcher(() -> { logo.setTag(""); if (logo.getText().length() == 0) showLogo.run(); }));
    logo.setOnFocusChangeListener((v, focused) -> { if (!focused) showLogo.run(); });
    showLogo.run();
    Button upload = new Button(this); upload.setText("Subir imagen del canal"); upload.setAllCaps(false); form.addView(upload);
    Button clearLogo = new Button(this); clearLogo.setText("Quitar imagen"); clearLogo.setAllCaps(false); form.addView(clearLogo);
    clearLogo.setOnClickListener(v -> { logo.setTag(""); logo.setText(""); showLogo.run(); });
    EditText streams =
        input(
            form,
            "Enlaces (uno por línea)",
            existing == null ? "" : join(existing.optJSONArray("streams")));
    streams.setSingleLine(false);
    streams.setMinLines(3);
    streams.setInputType(
        InputType.TYPE_CLASS_TEXT
            | InputType.TYPE_TEXT_FLAG_MULTI_LINE
            | InputType.TYPE_TEXT_VARIATION_URI);
    CheckBox featured = new CheckBox(this);
    featured.setText("Destacar en la portada");
    featured.setChecked(
        existing != null && contains(catalog.optJSONArray("featured"), existing.optString("id")));
    form.addView(featured);
    TextView error = new TextView(this);
    error.setTextColor(Color.RED);
    form.addView(error);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(form);
    AlertDialog dialog =
        new AlertDialog.Builder(this)
            .setTitle(existing == null ? "Crear canal" : "Editar canal")
            .setView(scroll)
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Guardar y publicar", null)
            .create();
    dialog.setOnShowListener(
        ignored ->
            dialog
                .getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(
                    v -> {
                      try {
                        String title = name.getText().toString().trim();
                        if (title.isEmpty()) throw new JSONException("Escribe un nombre");
                        JSONArray links = new JSONArray();
                        for (String line : streams.getText().toString().split("\\s+")) {
                          if (line.isEmpty()) continue;
                          String url = UserChannels.normalize(line);
                          if (url == null) throw new JSONException("Enlace no válido: " + line);
                          if (!contains(links, url)) links.put(url);
                        }
                        if (links.length() == 0)
                          throw new JSONException("Añade al menos un enlace");
                        String id =
                            existing == null
                                ? "mio-" + UUID.randomUUID()
                                : existing.getString("id");
                        JSONObject channel =
                            new JSONObject()
                                .put("id", id)
                                .put("name", title)
                                .put(
                                    "group",
                                    group.getText().toString().trim().isEmpty()
                                        ? "Calamar TV"
                                        : group.getText().toString().trim())
                                .put("logo", channelLogo(logo))
                                .put("streams", links);
                        if (!channel.getString("logo").isEmpty()
                            && !SharedCatalog.validCover(channel.getString("logo")))
                          throw new JSONException("El logo debe ser una imagen o un enlace HTTPS válido");
                        JSONObject next = copy();
                        JSONArray list = next.getJSONArray("channels");
                        boolean replaced = false;
                        for (int i = 0; i < list.length(); i++)
                          if (list.getJSONObject(i).getString("id").equals(id)) {
                            list.put(i, channel);
                            replaced = true;
                            break;
                          }
                        if (!replaced) list.put(channel);
                        JSONArray stars = withoutId(next.getJSONArray("featured"), id);
                        if (featured.isChecked()) stars.put(id);
                        next.put("featured", stars);
                        dialog.dismiss();
                        publish(next);
                      } catch (Exception invalid) {
                        error.setText(invalid.getMessage());
                      }
                    }));
    upload.setOnClickListener(v -> {
      pendingCover = logo;
      pendingCoverReady = () -> { logo.setEnabled(true); upload.setEnabled(true); clearLogo.setEnabled(true); dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true); showLogo.run(); };
      logo.setEnabled(false); upload.setEnabled(false); clearLogo.setEnabled(false); dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
      try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE), 300); }
      catch (android.content.ActivityNotFoundException missing) {
        pendingCover = null; Runnable ready = pendingCoverReady; pendingCoverReady = null; ready.run(); logo.setError("Pega un enlace HTTPS a la imagen.");
      }
    });
    dialog.show();
  }

  private static String channelLogo(EditText logo) {
    String value = logo.getText().toString().trim();
    return value.isEmpty() && logo.getTag() instanceof String ? (String) logo.getTag() : value;
  }

  private void previewChannelLogo(ImageView preview, String image) {
    preview.setTag(image); preview.setImageDrawable(null);
    preview.setVisibility(SharedCatalog.validCover(image) ? android.view.View.VISIBLE : android.view.View.GONE);
    if (!SharedCatalog.validCover(image)) return;
    new android.os.AsyncTask<Void, Void, android.graphics.Bitmap>() {
      protected android.graphics.Bitmap doInBackground(Void... unused) {
        try {
          byte[] bytes = image.startsWith("data:image/")
              ? android.util.Base64.decode(image.substring(image.indexOf(',') + 1), android.util.Base64.DEFAULT)
              : MainActivity.downloadImage(image);
          if (bytes == null) return null;
          android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
          options.inJustDecodeBounds = true; android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
          options.inSampleSize = 1;
          while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 512) options.inSampleSize *= 2;
          options.inJustDecodeBounds = false;
          return android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        } catch (Exception invalid) { return null; }
      }
      protected void onPostExecute(android.graphics.Bitmap bitmap) {
        if (!isFinishing() && image.equals(preview.getTag())) preview.setImageBitmap(bitmap);
        else if (bitmap != null) bitmap.recycle();
      }
    }.execute();
  }

  private void editEvent(JSONObject existing) {
    if (catalog == null || saving) return;
    JSONArray channels = catalog.optJSONArray("channels");
    if (channels == null || channels.length() == 0) { status.setText("Crea primero un canal para el evento."); return; }
    LinearLayout form = new LinearLayout(this);
    form.setOrientation(LinearLayout.VERTICAL);
    form.setPadding(dp(20), dp(8), dp(20), dp(8));
    EditText name = input(form, "Nombre del evento", existing == null ? "" : existing.optString("name"));
    Spinner league = choice(form, "Liga", catalog.optJSONArray("leagues"), existing == null ? "" : existing.optString("leagueId"), "Sin liga");
    AutoCompleteTextView home = reference(form, "Buscar equipo local", catalog.optJSONArray("teams"), existing == null ? "" : existing.optString("homeTeamId"));
    AutoCompleteTextView away = reference(form, "Buscar equipo visitante", catalog.optJSONArray("teams"), existing == null ? "" : existing.optString("awayTeamId"));
    Runnable fillName = () -> {
      JSONObject h=SportsCatalog.find(catalog.optJSONArray("teams"), referenceId(home)), a=SportsCatalog.find(catalog.optJSONArray("teams"), referenceId(away));
      if (h!=null&&a!=null&&name.getText().toString().trim().isEmpty()) name.setText(h.optString("name")+" vs "+a.optString("name"));
    };
    home.setOnItemClickListener((parent, view, pos, id) -> fillName.run()); away.setOnItemClickListener((parent, view, pos, id) -> fillName.run());
    EditText date = input(form, "Fecha (AAAA-MM-DD)", existing == null ? "" : SportsCatalog.local(existing.optString("startAt"), "yyyy-MM-dd"));
    EditText time = input(form, "Hora (HH:mm)", existing == null ? "" : SportsCatalog.local(existing.optString("startAt"), "HH:mm"));
    date.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_DATE);
    time.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_TIME);
    Button calendar = new Button(this); calendar.setText("Elegir fecha y hora"); calendar.setAllCaps(false);
    calendar.setOnClickListener(v -> {
      java.util.Calendar now=java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("Europe/Madrid"));
      new android.app.DatePickerDialog(this, (picker,y,m,d) -> {
        date.setText(String.format(java.util.Locale.ROOT,"%04d-%02d-%02d",y,m+1,d));
        new android.app.TimePickerDialog(this, (clock,h,min) -> time.setText(String.format(java.util.Locale.ROOT,"%02d:%02d",h,min)), now.get(java.util.Calendar.HOUR_OF_DAY),now.get(java.util.Calendar.MINUTE),true).show();
      },now.get(java.util.Calendar.YEAR),now.get(java.util.Calendar.MONTH),now.get(java.util.Calendar.DAY_OF_MONTH)).show();
    }); form.addView(calendar); form.addView(label("Horario de Madrid (España)",14));
    JSONArray states = new JSONArray();
    try { for(int i=0;i<SportsCatalog.STATES.length;i++) states.put(new JSONObject().put("id",SportsCatalog.STATES[i]).put("name",SportsCatalog.STATE_NAMES[i])); } catch(JSONException ignored) {}
    Spinner state = choice(form,"Estado",states,existing==null?"scheduled":existing.optString("status","scheduled"),null);
    EditText matchLink = input(form,"Enlace del partido en Google o share.google (opcional)",existing==null?"":existing.optString("matchUrl"));
    form.addView(label("La fecha debe coincidir. Marcador y minuto: ESPN, según cobertura.",14));
    EditText season = input(form,"Temporada",existing==null?"":existing.optString("season"));
    EditText round = input(form,"Jornada o fase",existing==null?"":existing.optString("round"));
    EditText venue = input(form,"Lugar",existing==null?"":existing.optString("venue"));
    EditText description = input(form,"Descripción",existing==null?"":existing.optString("description")); description.setSingleLine(false);
    CheckBox highlighted = new CheckBox(this); highlighted.setText("Destacar en portada"); highlighted.setChecked(existing!=null&&existing.optBoolean("featured")); form.addView(highlighted);
    String savedCover = existing == null ? "" : existing.optString("cover");
    EditText cover = input(form, "Enlace HTTPS de la foto de portada", savedCover.startsWith("https://") ? savedCover : "");
    cover.setTag(savedCover);
    if (savedCover.startsWith("data:image/")) cover.setHint("Portada guardada. Pega un enlace para cambiarla.");
    Button upload = new Button(this);
    upload.setText("Elegir foto de portada"); upload.setAllCaps(false);
    upload.setOnClickListener(v -> {
      pendingCover = cover;
      try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE), 300); }
      catch (android.content.ActivityNotFoundException missing) { cover.setError("Pega un enlace HTTPS a la imagen."); }
    });
    form.addView(upload);
    form.addView(label("La foto ocupa toda la carátula del evento.", 14));
    AutoCompleteTextView search = new AutoCompleteTextView(this);
    search.setHint("Buscar y seleccionar un canal creado"); search.setSingleLine(true); search.setThreshold(1);
    search.setContentDescription("Buscar canal del evento");
    java.util.List<String> names = new java.util.ArrayList<>();
    java.util.Map<String, String> ids = new java.util.HashMap<>();
    String initial = "";
    for (int i = 0; i < channels.length(); i++) {
      JSONObject c = channels.optJSONObject(i);
      if (c == null) continue;
      String label = c.optString("name") + " · " + (i + 1);
      names.add(label); ids.put(label, c.optString("id"));
      if (existing != null && c.optString("id").equals(existing.optString("channelId"))) initial = label;
    }
    names.sort(Catalog.channelNameOrder());
    search.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_dropdown_item_1line, names));
    search.setText(initial, false);
    boolean[] pickedChannel = { false };
    search.setOnItemClickListener((parent, view, position, itemId) -> pickedChannel[0] = true);
    form.addView(search, new LinearLayout.LayoutParams(-1, -2));
    TextView error = label("Selecciona el canal de la lista de sugerencias.", 14); form.addView(error);
    ScrollView scroll = new ScrollView(this); scroll.addView(form);
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle(existing == null ? "Crear evento" : "Editar evento")
        .setView(scroll).setNegativeButton("Cancelar", null).setPositiveButton("Guardar y publicar", null).create();
    dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
      try {
        String title = name.getText().toString().trim(), photo = cover.getText().toString().trim();
        if (photo.isEmpty() && cover.getTag() instanceof String) photo = (String) cover.getTag();
        String channelText = search.getText().toString().trim();
        boolean agendaEvent = Catalog.usesZicoAgenda(existing);
        String channelId = agendaEvent && channelText.isEmpty() ? "" : ids.get(channelText);
        if ((!home.getText().toString().trim().isEmpty() && referenceId(home).isEmpty()) || (!away.getText().toString().trim().isEmpty() && referenceId(away).isEmpty())) throw new JSONException("Selecciona los equipos de las sugerencias");
        if (title.isEmpty()) throw new JSONException("Escribe el nombre del evento");
        boolean optionalCover = existing != null && Catalog.isZicoAgendaEvent(existing) && existing.optBoolean("imported");
        if (!(optionalCover && photo.isEmpty()) && !SharedCatalog.validCover(photo))
          throw new JSONException("Elige una foto o pega un enlace HTTPS de portada");
        if (channelId == null) throw new JSONException("Selecciona un canal de las sugerencias");
        String id = existing == null ? "evento-" + UUID.randomUUID() : existing.getString("id");
        JSONObject event = (existing == null ? new JSONObject() : new JSONObject(existing.toString())).put("id", id).put("name", title).put("cover", photo).put("channelId", channelId)
            .put("startAt", SportsCatalog.fromMadrid(date.getText().toString().trim()+" "+time.getText().toString().trim()))
            .put("featured", highlighted.isChecked()).put("leagueId", choiceId(league)).put("homeTeamId",referenceId(home)).put("awayTeamId",referenceId(away))
            .put("status",choiceId(state)).put("season",season.getText().toString().trim()).put("round",round.getText().toString().trim())
            .put("venue",venue.getText().toString().trim()).put("description",description.getText().toString().trim());
        if (pickedChannel[0] || existing == null || !channelId.equals(existing.optString("channelId"))) {
          event.remove("zicoChannelId");
          if (agendaEvent && channelId.isEmpty()) event.put("zicoChannelDisabled", true);
          else event.remove("zicoChannelDisabled");
        }
        JSONObject next = copy();
        JSONArray events = next.optJSONArray("events");
        if (events == null) events = new JSONArray();
        boolean replaced = false;
        for (int i = 0; i < events.length(); i++) if (id.equals(events.getJSONObject(i).getString("id"))) { events.put(i, event); replaced = true; break; }
        if (!replaced) events.put(event);
        next.put("events", events);
        String matchUrl=matchLink.getText().toString().trim();
        if(matchUrl.isEmpty()){event.remove("matchUrl");event.remove("matchId");event.remove("matchDate");}
        if(!matchUrl.isEmpty()) MatchScores.google(matchUrl);
        if(!matchUrl.isEmpty() && (existing==null || !matchUrl.equals(existing.optString("matchUrl")) || !event.getString("startAt").equals(existing.optString("startAt")) || existing.optString("matchId").isEmpty())){
          dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false); error.setText("Identificando partido…");
          new Thread(() -> { try {
            JSONObject resolved=MatchScores.resolve(matchUrl,event.optString("startAt"));
            for(String key:new String[]{"matchUrl","matchId","matchDate"})event.put(key,resolved.get(key));
            SharedCatalog.validate(next);
            runOnUiThread(() -> { if(!isFinishing() && dialog.isShowing()){ dialog.dismiss(); publish(next); } });
          } catch(Exception failure){runOnUiThread(() -> { if(dialog.isShowing()){error.setText(failure.getMessage());dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);} });} }).start();
        } else { SharedCatalog.validate(next); dialog.dismiss(); publish(next); }
      } catch (Exception invalid) { error.setText(invalid.getMessage()); }
    }));
    dialog.show();
  }

  private void copyLink(String id) {
    android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
    clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Evento",SportsCatalog.link(SportsCatalog.slugs(catalog).get(id))));
    Toast.makeText(this,"Enlace del evento copiado",Toast.LENGTH_SHORT).show();
  }
  private android.text.TextWatcher watcher(Runnable run) {
    return new android.text.TextWatcher() {
      public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
      public void onTextChanged(CharSequence s,int start,int before,int count) { run.run(); }
      public void afterTextChanged(android.text.Editable text) {}
    };
  }
  private Spinner choice(LinearLayout form,String label,JSONArray items,String selected,String empty) {
    form.addView(label(label,14)); Spinner spinner=new Spinner(this);
    java.util.List<String> names=new java.util.ArrayList<>(),ids=new java.util.ArrayList<>();
    if(empty!=null){ names.add(empty);ids.add(""); }
    if(items!=null)for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null){names.add(item.optString("name"));ids.add(item.optString("id"));}}
    ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,names);adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
    spinner.setAdapter(adapter);spinner.setTag(ids);if(ids.contains(selected))spinner.setSelection(ids.indexOf(selected));
    form.addView(spinner,new LinearLayout.LayoutParams(-1,-2));return spinner;
  }
  @SuppressWarnings("unchecked") private String choiceId(Spinner view) {
    java.util.List<String> ids=(java.util.List<String>)view.getTag();int index=view.getSelectedItemPosition();return index>=0&&index<ids.size()?ids.get(index):"";
  }
  private AutoCompleteTextView reference(LinearLayout form,String hint,JSONArray items,String selected) {
    form.addView(label(hint,14)); AutoCompleteTextView input=new AutoCompleteTextView(this);input.setHint(hint);input.setContentDescription(hint);input.setSingleLine(true);input.setThreshold(1);
    java.util.Map<String,String> ids=new java.util.LinkedHashMap<>();String initial="";
    if(items!=null)for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null){String text=item.optString("name")+" · "+(i+1);ids.put(text,item.optString("id"));if(item.optString("id").equals(selected))initial=text;}}
    input.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_dropdown_item_1line,new java.util.ArrayList<>(ids.keySet())));input.setText(initial,false);input.setTag(ids);form.addView(input,new LinearLayout.LayoutParams(-1,-2));return input;
  }
  @SuppressWarnings("unchecked") private String referenceId(AutoCompleteTextView view) {
    String text=view.getText().toString();return ((java.util.Map<String,String>)view.getTag()).containsKey(text)?((java.util.Map<String,String>)view.getTag()).get(text):"";
  }
  private void entitySection(String kind) {
    boolean team=kind.equals("teams");
    body.addView(label(team?"MIS EQUIPOS":"MIS LIGAS",20)); addButton(team?"Crear equipo":"Crear liga",()->editEntity(kind,null));
    EditText query=input(body,team?"Buscar equipo":"Buscar liga","");
    LinearLayout rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);body.addView(rows);LinearLayout mainBody=body;
    Runnable update=()->{rows.removeAllViews();body=rows;JSONArray items=catalog.optJSONArray(kind);
      if(items!=null)for(int i=0;i<items.length();i++){
        JSONObject item=items.optJSONObject(i);if(item==null||!item.optString("name").toLowerCase(java.util.Locale.ROOT).contains(query.getText().toString().trim().toLowerCase(java.util.Locale.ROOT)))continue;
        addButton("Editar "+item.optString("name"),()->editEntity(kind,item));
        addButton("Eliminar "+item.optString("name"),()->{
          String id=item.optString("id");boolean used=false;JSONArray events=catalog.optJSONArray("events"),teams=catalog.optJSONArray("teams");
          for(JSONArray list:new JSONArray[]{events,catalog.optJSONArray("fixtures")})if(list!=null)for(int e=0;e<list.length();e++){JSONObject event=list.optJSONObject(e);if(event!=null&&(team?(id.equals(event.optString("homeTeamId"))||id.equals(event.optString("awayTeamId"))):id.equals(event.optString("leagueId"))))used=true;}
          if(!team&&teams!=null)for(int t=0;t<teams.length();t++)if(id.equals(teams.optJSONObject(t).optString("leagueId")))used=true;
          if(used){status.setText("No se puede eliminar: está en uso. Cambia primero los equipos o eventos asociados.");return;}
          new AlertDialog.Builder(this).setTitle("¿Eliminar "+item.optString("name")+"?").setNegativeButton("Cancelar",null).setPositiveButton("Eliminar",(d,w)->{
            try{JSONObject next=copy();next.put(kind,withoutChannel(next.getJSONArray(kind),id));publish(next);}catch(Exception error){fail(error);}
          }).show();
        });
      }body=mainBody;
    };query.addTextChangedListener(watcher(update));update.run();
  }
  private void editEntity(String kind,JSONObject existing) {
    if(saving)return;boolean team=kind.equals("teams");LinearLayout form=new LinearLayout(this);form.setOrientation(LinearLayout.VERTICAL);form.setPadding(dp(20),dp(8),dp(20),dp(8));
    EditText name=input(form,team?"Nombre del equipo":"Nombre de la liga",existing==null?"":existing.optString("name"));
    String saved=existing==null?"":existing.optString("logo");EditText logo=input(form,"Enlace HTTPS del logo o escudo (opcional)",saved.startsWith("https://")?saved:"");logo.setTag(saved);
    Button upload=new Button(this);upload.setText("Elegir imagen");upload.setAllCaps(false);form.addView(upload);upload.setOnClickListener(v->{pendingCover=logo;try{startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE),300);}catch(android.content.ActivityNotFoundException missing){logo.setError("Pega un enlace HTTPS");}});
    Spinner league=team?choice(form,"Liga principal",catalog.optJSONArray("leagues"),existing==null?"":existing.optString("leagueId"),"Sin liga principal"):null;
    TextView error=label("",14);form.addView(error);ScrollView scroll=new ScrollView(this);scroll.addView(form);
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle((existing==null?"Crear ":"Editar ")+(team?"equipo":"liga")).setView(scroll).setNegativeButton("Cancelar",null).setPositiveButton("Guardar y publicar",null).create();
    dialog.setOnShowListener(ignored->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{try{
      String title=name.getText().toString().trim(),image=logo.getText().toString().trim();if(image.isEmpty()&&logo.getTag() instanceof String)image=(String)logo.getTag();
      if(title.isEmpty())throw new JSONException("Escribe un nombre");if(!image.isEmpty()&&!SharedCatalog.validCover(image))throw new JSONException("Imagen no válida");
      String id=existing==null?(team?"equipo-":"liga-")+UUID.randomUUID():existing.getString("id");
      JSONObject entry=new JSONObject().put("id",id).put("name",title).put("logo",image);if(team)entry.put("leagueId",choiceId(league));
      JSONObject next=copy();JSONArray items=next.optJSONArray(kind);if(items==null)items=new JSONArray();boolean replaced=false;
      for(int i=0;i<items.length();i++)if(id.equals(items.getJSONObject(i).getString("id"))){items.put(i,entry);replaced=true;break;}if(!replaced)items.put(entry);
      next.put(kind,items);SharedCatalog.validate(next);dialog.dismiss();publish(next);
    }catch(Exception invalid){error.setText(invalid.getMessage());}}));dialog.show();
  }

  /** True when some pixel is not fully opaque. */
  static boolean hasTransparency(android.graphics.Bitmap bitmap) {
    int w = bitmap.getWidth(), h = bitmap.getHeight();
    int[] row = new int[w];
    for (int y = 0; y < h; y++) {
      bitmap.getPixels(row, 0, w, 0, y, w, 1);
      for (int p : row) if ((p >>> 24) != 0xff) return true;
    }
    return false;
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (requestCode != 300) return;
    final EditText target = pendingCover; pendingCover = null;
    final Runnable ready = pendingCoverReady; pendingCoverReady = null;
    if (resultCode != RESULT_OK || data == null || data.getData() == null || target == null) { if (ready != null) ready.run(); return; }
    final Uri uri = data.getData();
    new android.os.AsyncTask<Void, Void, String>() {
      protected String doInBackground(Void... unused) {
        try {
          android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
          options.inJustDecodeBounds = true;
          try (java.io.InputStream in = getContentResolver().openInputStream(uri)) { android.graphics.BitmapFactory.decodeStream(in, null, options); }
          options.inSampleSize = 1;
          while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 960) options.inSampleSize *= 2;
          options.inJustDecodeBounds = false;
          android.graphics.Bitmap bitmap;
          try (java.io.InputStream in = getContentResolver().openInputStream(uri)) { bitmap = android.graphics.BitmapFactory.decodeStream(in, null, options); }
          if (bitmap == null) return null;
          try {
            // A picture with transparent parts (a PNG logo) stays PNG, so they do not turn black; if it is too
            // big it is made smaller. Only opaque pictures go to JPEG.
            boolean transparent = bitmap.hasAlpha() && hasTransparency(bitmap);
            if (transparent) {
              android.graphics.Bitmap picture = bitmap;
              for (int side : new int[] {960, 720, 512, 384}) {
                int longest = Math.max(bitmap.getWidth(), bitmap.getHeight());
                if (longest > side) picture = android.graphics.Bitmap.createScaledBitmap(bitmap, Math.max(1, bitmap.getWidth() * side / longest), Math.max(1, bitmap.getHeight() * side / longest), true);
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                picture.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out);
                if (picture != bitmap) picture.recycle();
                String encoded = "data:image/png;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
                if (encoded.length() <= 130000) return encoded;
                picture = bitmap;
              }
              return null;
            }
            for (int quality : new int[] {80, 65, 50, 35}) {
              java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
              bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, out);
              String encoded = "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
              if (encoded.length() <= 130000) return encoded;
            }
          } finally { bitmap.recycle(); }
        } catch (Exception ignored) {}
        return null;
      }
      protected void onPostExecute(String cover) {
        if (isFinishing()) return;
        if (cover == null) target.setError("No se pudo preparar la foto. Prueba una imagen más pequeña.");
        else { target.setText(""); target.setTag(cover); target.setHint("Foto seleccionada. Pega un enlace para cambiarla."); Toast.makeText(AdminActivity.this, "Imagen preparada", Toast.LENGTH_SHORT).show(); }
        if (ready != null) ready.run();
      }
    }.execute();
  }

  private JSONObject copy() throws JSONException {
    return new JSONObject(catalog.toString());
  }

  private static boolean contains(JSONArray array, String value) {
    if (array != null)
      for (int i = 0; i < array.length(); i++) if (value.equals(array.optString(i))) return true;
    return false;
  }

  private static JSONArray withoutId(JSONArray array, String id) throws JSONException {
    JSONArray out = new JSONArray();
    for (int i = 0; i < array.length(); i++)
      if (!id.equals(array.getString(i))) out.put(array.get(i));
    return out;
  }

  private static JSONArray withoutChannel(JSONArray array, String id) throws JSONException {
    JSONArray out = new JSONArray();
    for (int i = 0; i < array.length(); i++)
      if (!id.equals(array.getJSONObject(i).getString("id"))) out.put(array.get(i));
    return out;
  }

  private static String join(JSONArray links) {
    StringBuilder text = new StringBuilder();
    if (links != null)
      for (int i = 0; i < links.length(); i++) {
        if (i > 0) text.append('\n');
        text.append(links.optString(i));
      }
    return text.toString();
  }

  private void fail(Exception error) {
    if (!isFinishing()) status.setText("No se pudo completar la operación: " + error.getMessage());
  }

  private void openWeb() {
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(SharedCatalog.WEB_ADMIN)));
    } catch (android.content.ActivityNotFoundException error) {
      status.setText("Abre la web de Calamar TV en tu móvil y entra en Administración.");
    }
  }

  // ---- Signing in from a phone, as on Netflix: QR + short link + code; the phone confirms ----
  private final android.os.Handler phoneHandler = new android.os.Handler(android.os.Looper.getMainLooper());
  private DeviceLogin phone;
  private long phoneEnds;
  private TextView phoneStatus;

  private void phoneLogin() {
    stopPhoneLogin();
    phone = DeviceLogin.create(new java.security.SecureRandom());
    phoneEnds = android.os.SystemClock.elapsedRealtime() + DeviceLogin.MINUTES * 60000L;
    ScrollView scroll = new ScrollView(this);
    scroll.setBackgroundColor(BG);
    body = new LinearLayout(this);
    body.setOrientation(LinearLayout.VERTICAL);
    body.setPadding(dp(24), dp(16), dp(24), dp(24));
    body.setFitsSystemWindows(true);
    scroll.addView(body);
    setContentView(scroll);
    addButton("‹ Volver", () -> { stopPhoneLogin(); draw(); });
    TextView title = label("Iniciar sesión con el móvil", 24);
    title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    title.setGravity(android.view.Gravity.CENTER_HORIZONTAL);
    body.addView(title);
    // Side by side on a TV or a phone held sideways; one under the other on a phone held upright.
    boolean wide = getResources().getConfiguration().screenWidthDp >= 600;
    LinearLayout steps = new LinearLayout(this);
    steps.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
    LinearLayout first = new LinearLayout(this), second = new LinearLayout(this);
    for (LinearLayout step : new LinearLayout[] {first, second}) {
      step.setOrientation(LinearLayout.VERTICAL);
      step.setPadding(dp(12), dp(8), dp(12), dp(8));
      steps.addView(step, wide ? new LinearLayout.LayoutParams(0, -2, 1) : new LinearLayout.LayoutParams(-1, -2));
    }
    first.addView(label("1  Usa la cámara de tu móvil y enfoca este código, o ve a " + phone.shortLink(), 17));
    ImageView qr = new ImageView(this);
    qr.setImageBitmap(qrBitmap(phone.qrLink(), dp(220)));
    qr.setContentDescription("Código QR para iniciar sesión desde el móvil");
    first.addView(qr, new LinearLayout.LayoutParams(dp(220), dp(220)));
    second.addView(label("2  Inicia sesión con Google en el móvil y confirma este código", 17));
    TextView code = label(phone.code, 56);
    code.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
    code.setTextColor(ACC);
    code.setLetterSpacing(0.15f);
    code.setContentDescription("Código " + String.join(" ", phone.code.split("")));
    second.addView(code);
    phoneStatus = label("", 15);
    phoneStatus.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
    second.addView(phoneStatus);
    body.addView(steps);
    phoneHandler.post(phonePoll);
  }

  /** Asks every 3 seconds whether the phone has confirmed the code; a new code after 5 minutes. */
  private final Runnable phonePoll = new Runnable() {
    @Override
    public void run() {
      if (phone == null || isFinishing()) return;
      long left = (phoneEnds - android.os.SystemClock.elapsedRealtime()) / 1000;
      if (left <= 0) { phoneLogin(); return; }
      phoneStatus.setText("Esperando la confirmación del móvil… El código cambia en " + left / 60 + ":" + String.format(java.util.Locale.ROOT, "%02d", left % 60) + ".");
      final DeviceLogin asked = phone;
      com.google.firebase.firestore.FirebaseFirestore.getInstance(SharedCatalog.app(AdminActivity.this))
          .document(asked.document())
          .get(Source.SERVER)
          .addOnSuccessListener(snapshot -> {
            String idToken = snapshot.exists() ? snapshot.getString("idToken") : null;
            if (idToken == null || asked != phone) return;
            stopPhoneLogin();
            status.setText("Iniciando sesión…");
            snapshot.getReference().delete(); // Used: the phone shows «Listo» and nobody can read it again.
            SharedCatalog.auth(AdminActivity.this)
                .signInWithCredential(GoogleAuthProvider.getCredential(idToken, null))
                .addOnFailureListener(error -> { phoneLogin(); phoneStatus.setText("No se pudo iniciar sesión: " + error.getMessage() + ". Prueba con el código nuevo."); });
          });
      // Until the phone confirms, the document does not exist and reading it is refused: keep asking.
      phoneHandler.postDelayed(this, 3000);
    }
  };

  private void stopPhoneLogin() {
    phone = null;
    phoneHandler.removeCallbacks(phonePoll);
  }

  private static android.graphics.Bitmap qrBitmap(String text, int size) {
    try {
      com.google.zxing.common.BitMatrix m = new com.google.zxing.qrcode.QRCodeWriter()
          .encode(text, com.google.zxing.BarcodeFormat.QR_CODE, size, size, java.util.Collections.singletonMap(com.google.zxing.EncodeHintType.MARGIN, 2));
      int[] pixels = new int[size * size];
      for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) pixels[y * size + x] = m.get(x, y) ? Color.BLACK : Color.WHITE;
      return android.graphics.Bitmap.createBitmap(pixels, size, size, android.graphics.Bitmap.Config.ARGB_8888);
    } catch (com.google.zxing.WriterException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private void stopWatchingReports() {
    if (unreadReports != null) { unreadReports.remove(); unreadReports = null; }
    if (reportList != null) { reportList.remove(); reportList = null; }
  }

  private void watchUnreadReports() {
    if (!watchingReports || unreadReports != null
        || !SharedCatalog.administrator(SharedCatalog.auth(this).getCurrentUser())) return;
    unreadReports = ChannelReports.inbox(this).whereEqualTo("readAt", null).limit(1)
        .addSnapshotListener((snapshot, failure) -> {
          if (snapshot == null) return;
          hasUnreadReports = !snapshot.isEmpty();
          paintNotificationDot();
        });
  }

  private void paintNotificationDot() {
    if (notificationDot != null) {
      notificationDot.setVisibility(hasUnreadReports ? android.view.View.VISIBLE : android.view.View.GONE);
    }
  }

  private void showNotificationsButton() {
    LinearLayout main = body;
    LinearLayout bar = new LinearLayout(this);
    bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
    main.addView(bar);
    LinearLayout action = new LinearLayout(this);
    action.setOrientation(LinearLayout.VERTICAL);
    bar.addView(action, new LinearLayout.LayoutParams(0, -2, 1));
    body = action;
    addButton("Notificaciones", () -> { adminSection = "notifications"; selectedReport = null; reportLimit = 30; draw(); });
    body = main;
    notificationDot = label("●", 18);
    notificationDot.setTextColor(0xffffd43b);
    notificationDot.setPadding(dp(10), 0, 0, 0);
    notificationDot.setContentDescription("Hay notificaciones sin leer");
    bar.addView(notificationDot);
    paintNotificationDot();
  }

  private void showNotifications() {
    addButton("‹ Volver al catálogo", () -> { adminSection = "events"; draw(); });
    body.addView(label("Notificaciones", 22));
    if (!getPackageManager().hasSystemFeature("android.software.leanback")
        && (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_TYPE_MASK)
            != android.content.res.Configuration.UI_MODE_TYPE_TELEVISION) showPhoneControl();
    final TextView message = label("Cargando notificaciones…", 15);
    body.addView(message);
    final LinearLayout items = new LinearLayout(this);
    items.setOrientation(LinearLayout.VERTICAL);
    body.addView(items);
    if (!watchingReports) return;
    if (selectedReport != null) {
      addButton("Ver todos los avisos", () -> { selectedReport = null; draw(); });
      reportList = ChannelReports.inbox(this).document(selectedReport).addSnapshotListener((report, failure) -> {
        if (!items.isAttachedToWindow()) return;
        items.removeAllViews();
        if (failure != null || report == null || !report.exists()) {
          message.setText("No se pudo abrir esta incidencia.");
          return;
        }
        message.setText("");
        showReport(items, message, report);
      });
      return;
    }
    reportList = ChannelReports.inbox(this).orderBy("createdAt", Query.Direction.DESCENDING)
        .limit(reportLimit).addSnapshotListener((snapshot, failure) -> {
          if (!items.isAttachedToWindow()) return;
          if (failure != null || snapshot == null) {
            message.setText("No se pudieron cargar las notificaciones.");
            return;
          }
          message.setText(snapshot.isEmpty() ? "Todavía no hay avisos de reproducción." : "");
          items.removeAllViews();
          for (DocumentSnapshot report : snapshot.getDocuments()) showReport(items, message, report);
          if (snapshot.size() == reportLimit) {
            LinearLayout main = body;
            body = items;
            addButton("Ver más", () -> { reportLimit += 30; draw(); });
            body = main;
          }
        });
  }

  private void showReport(LinearLayout items, TextView message, DocumentSnapshot report) {
    LinearLayout main = body;
    body = items;
    String device = report.getString("device");
    String platform = "tv".equals(device) ? "Android TV" : "android".equals(device) ? "Android" : "Web";
    String target = report.getString("target");
    java.util.Date date = report.getDate("createdAt");
    String when = date == null ? "" : " · " + java.text.DateFormat.getDateTimeInstance(
        java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(date);
    items.addView(label(report.getString("title") + "\n" + (target != null && target.startsWith("l:") ? "Película" : target != null && target.startsWith("e:") ? "Evento" : "Canal") + " · " + platform + when, 16));
    String reporter = report.getString("reporterEmail");
    items.addView(label(reporter == null ? "Usuario sin identificar" : "Enviado por " + reporter, 15));
    if (report.get("correctedAt") != null) {
      items.addView(label(reporter == null ? "Corregido" : "Corregido · Aviso enviado", 15));
    } else {
      addButton("Marcar como corregido", () -> ChannelReports.correct(report).addOnFailureListener(
          error -> message.setText("No se pudo marcar el aviso como corregido.")));
    }
    if (report.get("readAt") == null) {
      addButton("Marcar como leída", () -> ChannelReports.markRead(report).addOnFailureListener(
          error -> message.setText("No se pudo marcar el aviso como leído.")));
    }
    body = main;
  }

  private void showPhoneControl() {
    Button control = addButton("Comprobando avisos del móvil…", () -> {});
    control.setEnabled(false);
    ReportMessagingService.phone(this).get(Source.SERVER).addOnCompleteListener(this, task -> {
      if (!control.isAttachedToWindow()) return;
      control.setEnabled(true);
      if (!task.isSuccessful()) {
        control.setText("Reintentar conexión de avisos del móvil");
        control.setOnClickListener(v -> draw());
        return;
      }
      boolean here = ReportMessagingService.owns(this, task.getResult())
          && ReportMessagingService.prefs(this).getBoolean("enabled", false);
      control.setText(here ? "Desactivar avisos en este móvil" : "Recibir avisos en este móvil");
      control.setOnClickListener(v -> {
        if (here) changeReportPhone(false, control);
        else if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(
            android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
          requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, REPORT_PERMISSION);
        } else changeReportPhone(true, control);
      });
      ReportMessagingService.createChannel(this);
      android.app.NotificationManager manager = getSystemService(android.app.NotificationManager.class);
      if (!manager.areNotificationsEnabled() || (android.os.Build.VERSION.SDK_INT >= 26
          && manager.getNotificationChannel(ReportMessagingService.CHANNEL).getImportance()
              == android.app.NotificationManager.IMPORTANCE_NONE)) {
        addButton("Permitir notificaciones en ajustes de Android", () -> startActivity(
            new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getPackageName(), null))));
      }
    });
  }

  @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(code, permissions, results);
    if (code != REPORT_PERMISSION) return;
    if (results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
      changeReportPhone(true, null);
    } else {
      draw();
      status.setText("Activa las notificaciones de Calamar TV en los ajustes de Android.");
    }
  }

  private void changeReportPhone(boolean enable, Button control) {
    if (control != null) control.setEnabled(false);
    (enable ? ReportMessagingService.enable(this) : ReportMessagingService.disable(this))
        .addOnCompleteListener(this, task -> {
          draw();
          status.setText(task.isSuccessful()
              ? (enable ? "Avisos activados en este móvil." : "Avisos desactivados.")
              : "No se pudo cambiar el móvil receptor. Comprueba la conexión y vuelve a intentarlo.");
        });
  }

  private int dp(int n) {
    return (int) (n * getResources().getDisplayMetrics().density + .5f);
  }

  private TextView label(String text, int size) {
    TextView view = new TextView(this);
    view.setText(text);
    view.setTextColor(FG);
    view.setTextSize(size);
    view.setPadding(0, dp(10), 0, dp(10));
    return view;
  }

  private Button addButton(String text, Runnable action) {
    Button button = new Button(this);
    button.setText(text);
    if (text.equals("Continuar con Google")) { button.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_google, 0, 0, 0); button.setCompoundDrawablePadding(dp(12)); }
    button.setAllCaps(false);
    button.setTextColor(BG);
    button.setMinHeight(dp(48));
    GradientDrawable background = new GradientDrawable();
    background.setColor(ACC);
    background.setCornerRadius(dp(8));
    GradientDrawable focused = new GradientDrawable();
    focused.setColor(FG);
    focused.setCornerRadius(dp(8));
    focused.setStroke(dp(3), ACC);
    StateListDrawable states = new StateListDrawable();
    states.addState(new int[] {android.R.attr.state_focused}, focused);
    states.addState(new int[] {}, background);
    button.setBackground(states);
    button.setOnClickListener(v -> action.run());
    LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2);
    layout.setMargins(0, dp(6), 0, dp(6));
    body.addView(button, layout);
    return button;
  }

  /** Write a category or pick one already used; the list opens when the field gets focus. */
  private EditText categoryInput(LinearLayout form, String value) {
    LinkedHashSet<String> names = new LinkedHashSet<>();
    for (Catalog.Category c : Catalog.categories(catalog)) names.add(c.name);
    JSONArray channels = catalog.optJSONArray("channels");
    if (channels != null) for (int i = 0; i < channels.length(); i++) {
      String g = channels.optJSONObject(i) == null ? "" : channels.optJSONObject(i).optString("group").trim();
      if (!g.isEmpty()) names.add(g);
    }
    final android.widget.AutoCompleteTextView input = new android.widget.AutoCompleteTextView(this);
    input.setAdapter(new android.widget.ArrayAdapter<>(this, android.R.layout.simple_dropdown_item_1line, new ArrayList<>(names)));
    input.setThreshold(0);
    input.setHint("Categoría (escribe o elige)");
    input.setText(value);
    input.setSingleLine(true);
    input.setContentDescription("Categoría");
    input.setOnFocusChangeListener((v, focused) -> { if (focused) input.showDropDown(); });
    input.setOnClickListener(v -> input.showDropDown());
    form.addView(input, new LinearLayout.LayoutParams(-1, -2));
    return input;
  }

  private EditText input(LinearLayout form, String hint, String value) {
    EditText input = new EditText(this);
    input.setHint(hint);
    input.setText(value);
    input.setSingleLine(true);
    input.setContentDescription(hint);
    form.addView(input, new LinearLayout.LayoutParams(-1, -2));
    return input;
  }
}
