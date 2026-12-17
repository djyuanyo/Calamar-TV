package es.yuanyo.calamartv;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import okhttp3.HttpUrl;

/** A remote-friendly programme guide navigated relative to the live broadcast, never into history. */
final class TvGuideDialog {
  private final Activity host;
  private final Dialog dialog;
  private final TvChannelGuide.Snapshot catalog;
  private final Consumer<Catalog.Channel> tune;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newFixedThreadPool(2);
  private final Map<HttpUrl, Map<String, List<Epg.Programme>>> guides =
      new LinkedHashMap<HttpUrl, Map<String, List<Epg.Programme>>>(8, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<HttpUrl, Map<String, List<Epg.Programme>>> eldest) {
          return size() > 5;
        }
      };
  private final Set<HttpUrl> loading = new HashSet<>(), failed = new HashSet<>();
  private final List<String> schedule = new ArrayList<>();
  private final ListView channels, hours;
  private final TextView label, notice;
  private final BaseAdapter programmes;
  private final SimpleDateFormat hour = new SimpleDateFormat("HH:mm", Locale.forLanguageTag("es-ES"));
  private final SimpleDateFormat day = new SimpleDateFormat("EEE HH:mm", Locale.forLanguageTag("es-ES"));
  private final SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
  private TvChannelGuide.Entry selected;
  private boolean closed;
  private final Runnable load = this::loadSelected;
  private final Runnable tick = new Runnable() {
    @Override public void run() {
      if (closed) return;
      paintSelected();
      handler.postDelayed(this, 30_000);
    }
  };

  static Dialog show(Activity host, TvChannelGuide.Snapshot catalog, String currentId,
      Consumer<Catalog.Channel> tune, Runnable onDismiss, HttpUrl seedUrl,
      Map<String, List<Epg.Programme>> seed) {
    return new TvGuideDialog(host, catalog, currentId, tune, onDismiss, seedUrl, seed).dialog;
  }

  private TvGuideDialog(Activity host, TvChannelGuide.Snapshot catalog, String currentId,
      Consumer<Catalog.Channel> tune, Runnable onDismiss, HttpUrl seedUrl,
      Map<String, List<Epg.Programme>> seed) {
    this.host = host;
    this.catalog = catalog;
    this.tune = tune;
    TimeZone madrid = TimeZone.getTimeZone("Europe/Madrid");
    for (SimpleDateFormat format : new SimpleDateFormat[] {hour, day, date}) format.setTimeZone(madrid);
    if (seedUrl != null && seed != null && !seed.isEmpty()) guides.put(seedUrl, seed);

    dialog = new Dialog(host, android.R.style.Theme_Material_NoActionBar);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout root = new LinearLayout(host);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(0xff101621);
    root.setPadding(dp(36), dp(24), dp(36), dp(24));
    LinearLayout header = new LinearLayout(host);
    header.setGravity(Gravity.CENTER_VERTICAL);
    TextView title = line("Guía de TV", 28, Ui.FG);
    title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    header.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
    Button close = Ui.pill(host, "Cerrar", Ui.Kind.SURFACE, true);
    close.setOnClickListener(v -> dialog.dismiss());
    header.addView(close, new LinearLayout.LayoutParams(-2, dp(44)));
    root.addView(header, new LinearLayout.LayoutParams(-1, -2));
    TextView intro = line("Desde la emisión actual · Próximas 24 h · Horario peninsular", 14, Ui.MUTED);
    intro.setPadding(0, 0, 0, dp(16));
    root.addView(intro, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout panes = new LinearLayout(host);
    LinearLayout left = column();
    LinearLayout right = column();
    TextView channelHeader = line("CANALES", 14, Ui.ACC);
    channelHeader.setPadding(0, 0, 0, dp(8));
    left.addView(channelHeader);
    channels = new ListView(host);
    channels.setId(View.generateViewId());
    hours = new ListView(host);
    hours.setId(View.generateViewId());
    hours.setNextFocusLeftId(channels.getId());
    label = line("", 20, Ui.FG);
    label.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    right.addView(label);
    notice = line("", 14, Ui.MUTED);
    notice.setPadding(0, dp(5), 0, dp(5));
    right.addView(notice);
    Button watch = Ui.pill(host, "Ver canal en directo", Ui.Kind.SURFACE, true);
    watch.setOnClickListener(v -> tune(selected));
    LinearLayout.LayoutParams watchSize = new LinearLayout.LayoutParams(-2, dp(42));
    watchSize.bottomMargin = dp(8);
    right.addView(watch, watchSize);
    watch.setId(View.generateViewId());
    watch.setNextFocusLeftId(channels.getId());
    channels.setNextFocusRightId(watch.getId());
    watch.setNextFocusDownId(hours.getId());
    close.setNextFocusDownId(watch.getId());

    channels.setAdapter(new Rows() {
      @Override public int getCount() { return catalog.entries.size(); }
      @Override public String getItem(int i) {
        TvChannelGuide.Entry entry = catalog.entries.get(i);
        return entry.label() + (entry.channel.id.equals(currentId) ? "  ·  Viendo" : "");
      }
    });
    programmes = new Rows() {
      @Override public int getCount() { return schedule.size(); }
      @Override public String getItem(int i) { return schedule.get(i); }
    };
    hours.setAdapter(programmes);
    hours.setOnItemClickListener((parent, view, position, id) -> tune(selected));
    channels.setOnItemClickListener((parent, view, position, id) -> tune(catalog.entries.get(position)));
    channels.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
      @Override public void onItemSelected(android.widget.AdapterView<?> list, View view, int position, long id) {
        showSelected(catalog.entries.get(position));
      }
      @Override public void onNothingSelected(android.widget.AdapterView<?> list) {}
    });
    left.addView(channels, new LinearLayout.LayoutParams(-1, 0, 1));
    right.addView(hours, new LinearLayout.LayoutParams(-1, 0, 1));
    LinearLayout.LayoutParams leftParams = new LinearLayout.LayoutParams(0, -1, 2);
    leftParams.rightMargin = dp(26);
    panes.addView(left, leftParams);
    panes.addView(right, new LinearLayout.LayoutParams(0, -1, 3));
    root.addView(panes, new LinearLayout.LayoutParams(-1, 0, 1));

    dialog.setContentView(root);
    dialog.setOnKeyListener((d, key, event) -> {
      if (key != KeyEvent.KEYCODE_GUIDE) return false;
      if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) d.dismiss();
      return true;
    });
    dialog.setOnDismissListener(d -> {
      closed = true;
      handler.removeCallbacksAndMessages(null);
      worker.shutdownNow();
      if (onDismiss != null) onDismiss.run();
    });
    dialog.show();
    Window window = dialog.getWindow();
    if (window != null) {
      window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
      window.setBackgroundDrawableResource(android.R.color.transparent);
    }
    TvChannelGuide.Entry current = catalog.find(currentId);
    if (!catalog.entries.isEmpty()) {
      if (current == null) current = catalog.entries.get(0);
      showSelected(current);
      int position = current.number - 1;
      channels.requestFocus();
      channels.setSelection(position);
      channels.post(() -> { if (!closed && channels.hasFocus()) channels.setSelection(position); });
      handler.postDelayed(tick, 30_000);
    } else {
      label.setText("No hay canales disponibles");
      watch.setVisibility(View.GONE);
      close.requestFocus();
    }
  }

  private abstract class Rows extends BaseAdapter {
    @Override public abstract String getItem(int position);
    @Override public long getItemId(int position) { return position; }
    @Override public View getView(int position, View recycled, ViewGroup parent) {
      TextView text = recycled instanceof TextView ? (TextView) recycled : line("", 16, Ui.FG);
      text.setText(getItem(position));
      text.setMinHeight(dp(48));
      text.setGravity(Gravity.CENTER_VERTICAL);
      text.setPadding(dp(9), dp(6), dp(9), dp(6));
      text.setMaxLines(2);
      text.setEllipsize(TextUtils.TruncateAt.END);
      return text;
    }
  }

  private int dp(int n) { return Ui.dp(host, n); }
  private LinearLayout column() {
    LinearLayout layout = new LinearLayout(host);
    layout.setOrientation(LinearLayout.VERTICAL);
    return layout;
  }
  private TextView line(String title, int size, int color) {
    TextView text = new TextView(host);
    text.setText(title); text.setTextSize(size); text.setTextColor(color);
    return text;
  }

  private void tune(TvChannelGuide.Entry entry) {
    if (entry == null || closed) return;
    dialog.dismiss();
    tune.accept(entry.channel);
  }

  private void showSelected(TvChannelGuide.Entry entry) {
    if (closed || selected == entry) return;
    selected = entry;
    label.setText(entry.label());
    handler.removeCallbacks(load);
    paintSelected();
    handler.postDelayed(load, 180);
  }

  private void loadSelected() {
    HttpUrl url = selected == null ? null : selected.guide;
    if (closed || url == null || guides.containsKey(url) || failed.contains(url)
        || loading.size() >= 2 || !loading.add(url)) return;
    worker.execute(() -> {
      Map<String, List<Epg.Programme>> data = null;
      try { data = Epg.fetch(url, System.currentTimeMillis()); }
      catch (Exception ignored) { /* One feed does not prevent browsing or tuning other channels. */ }
      final Map<String, List<Epg.Programme>> loaded = data;
      handler.post(() -> {
        if (closed) return;
        loading.remove(url);
        if (loaded == null) failed.add(url);
        else guides.put(url, loaded);
        if (selected != null && url.equals(selected.guide)) paintSelected();
        // Keep only the latest deferred selection, never an unbounded queue of old highlights.
        loadSelected();
      });
    });
  }

  private void paintSelected() {
    if (selected == null) return;
    HttpUrl url = selected.guide;
    long now = System.currentTimeMillis();
    Map<String, List<Epg.Programme>> guide = url == null ? null : guides.get(url);
    List<Epg.Programme> items = guide == null ? Collections.emptyList() : Epg.upcoming(guide, selected.channel.epgId, now);
    List<String> updated = new ArrayList<>();
    for (Epg.Programme item : items) {
      boolean airing = item.airs(now);
      Date from = new Date(item.start), to = new Date(item.end);
      SimpleDateFormat startFormat = date.format(from).equals(date.format(new Date(now))) ? hour : day;
      updated.add((airing ? "AHORA · " : "") + startFormat.format(from) + "–" + hour.format(to) + "  " + item.title);
    }
    if (!updated.equals(schedule)) {
      schedule.clear();
      schedule.addAll(updated);
      programmes.notifyDataSetChanged();
      if (!hours.hasFocus()) hours.setSelection(0);
    }
    notice.setText(url == null ? "Este canal no tiene guía configurada."
        : guide == null ? failed.contains(url) ? "La guía de este canal no está disponible." : "Cargando programación…"
        : items.isEmpty() ? "No hay emisiones próximas en la guía." : "");
    notice.setVisibility(notice.length() > 0 ? View.VISIBLE : View.GONE);
  }
}
