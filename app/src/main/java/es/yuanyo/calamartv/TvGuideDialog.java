package es.yuanyo.calamartv;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.LruCache;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;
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

/** A virtualized, remote-friendly TV grid sharing one timeline across channel rows. */
final class TvGuideDialog {
  private final Activity host;
  private final Dialog dialog;
  private final TvChannelGuide.Snapshot catalog;
  private final Consumer<Catalog.Channel> tune;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newFixedThreadPool(2);
  private final ExecutorService images = Executors.newFixedThreadPool(2);
  private final LruCache<String, Bitmap> logos = new LruCache<String, Bitmap>(8 * 1024 * 1024) {
    @Override protected int sizeOf(String key, Bitmap bitmap) { return bitmap.getByteCount(); }
  };
  private final Map<HttpUrl, Map<String, List<Epg.Programme>>> guides =
      new LinkedHashMap<HttpUrl, Map<String, List<Epg.Programme>>>(8, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<HttpUrl, Map<String, List<Epg.Programme>>> eldest) {
          return size() > 12;
        }
      };
  private final Set<HttpUrl> loading = new HashSet<>(), failed = new HashSet<>();
  // Retain small availability indexes even if the full XMLTV feed is evicted from the LRU.
  private final Map<HttpUrl, Set<String>> todayAvailable = new LinkedHashMap<>();
  private final Map<HttpUrl, Set<String>> tomorrowAvailable = new LinkedHashMap<>();
  private final List<TvChannelGuide.Entry> configured;
  private final List<TvChannelGuide.Entry> entries = new ArrayList<>();
  private final ListView list;
  private final HorizontalScrollView axisScroll;
  private final FrameLayout axis;
  private final Button today, tomorrow, favorite;
  private final TextView empty;
  private final BaseAdapter adapter;
  private final SimpleDateFormat hour = new SimpleDateFormat("HH:mm", Locale.forLanguageTag("es-ES"));
  private long start, end;
  private int dayOffset = 0, scrollX, hourWidth, logoWidth;
  private boolean onlyFavorites, syncing, closed;
  private static final long HOUR = 3600000L;
  private final Runnable load = this::loadVisible;
  private final Runnable clockTick = this::refreshClock;
  private View axisNow;
  private static final long CLOCK_TICK_MS = 15_000L;

  static Dialog show(Activity host, TvChannelGuide.Snapshot catalog, String currentId,
      Consumer<Catalog.Channel> tune, Runnable onDismiss, HttpUrl seedUrl,
      Map<String, List<Epg.Programme>> seed) {
    return new TvGuideDialog(host, catalog, currentId, tune, onDismiss, seedUrl, seed).dialog;
  }

  private TvGuideDialog(Activity host, TvChannelGuide.Snapshot catalog, String currentId,
      Consumer<Catalog.Channel> tune, Runnable onDismiss, HttpUrl seedUrl,
      Map<String, List<Epg.Programme>> seed) {
    this.host = host; this.catalog = catalog; this.tune = tune;
    configured = catalog.guideEntries();
    hour.setTimeZone(TimeZone.getTimeZone("Europe/Madrid"));
    if (seedUrl != null && seed != null && !seed.isEmpty()) {
      guides.put(seedUrl, seed);
      rememberAvailability(seedUrl, seed);
    }
    hourWidth = dp(180);
    logoWidth = dp(100);
    dialog = new Dialog(host, android.R.style.Theme_Material_NoActionBar);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout root = new LinearLayout(host);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(0xff101621);
    root.setPadding(dp(16), dp(12), dp(16), dp(12));
    LinearLayout header = new LinearLayout(host);
    header.setGravity(Gravity.CENTER_VERTICAL);
    TextView title = line("Guía de TV", 24, Ui.FG);
    title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    header.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
    Button close = Ui.pill(host, "Cerrar", Ui.Kind.SURFACE, true);
    close.setOnClickListener(v -> dialog.dismiss());
    header.addView(close, new LinearLayout.LayoutParams(-2, dp(42)));
    root.addView(header);
    LinearLayout filters = new LinearLayout(host);
    today = Ui.pill(host, "Hoy", Ui.Kind.SURFACE, true);
    tomorrow = Ui.pill(host, "Mañana", Ui.Kind.SURFACE, true);
    favorite = Ui.pill(host, "Favoritos", Ui.Kind.SURFACE, true);
    for (Button button : new Button[]{today, tomorrow, favorite}) {
      LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-2, dp(42));
      p.setMargins(0, dp(4), dp(7), dp(4));
      filters.addView(button, p);
    }
    today.setOnClickListener(v -> { dayOffset = 0; rebuild(true); });
    tomorrow.setOnClickListener(v -> { dayOffset = 1; rebuild(true); });
    favorite.setOnClickListener(v -> { onlyFavorites = !onlyFavorites; rebuild(false); });
    root.addView(filters);
    TextView hint = line("Mantén pulsado el logo para marcar un favorito · Horario peninsular", 12, Ui.MUTED);
    hint.setPadding(0, 0, 0, dp(5));
    root.addView(hint);
    LinearLayout ruler = new LinearLayout(host);
    ruler.addView(new View(host), new LinearLayout.LayoutParams(logoWidth, dp(32)));
    axisScroll = scroll();
    axis = new FrameLayout(host);
    axisScroll.addView(axis);
    ruler.addView(axisScroll, new LinearLayout.LayoutParams(0, dp(32), 1));
    root.addView(ruler);

    empty = line("", 15, Ui.MUTED);
    empty.setPadding(dp(8), dp(14), 0, dp(8));
    root.addView(empty);
    list = new ListView(host);
    list.setItemsCanFocus(true);
    list.setDivider(null);
    list.setClipToPadding(false);
    list.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
    adapter = new BaseAdapter() {
      @Override public int getCount() { return entries.size(); }
      @Override public TvChannelGuide.Entry getItem(int position) { return entries.get(position); }
      @Override public long getItemId(int position) { return getItem(position).number; }
      @Override public boolean hasStableIds() { return true; }
      @Override public View getView(int position, View recycled, ViewGroup parent) {
        GuideRow row = recycled instanceof GuideRow ? (GuideRow) recycled : new GuideRow();
        row.bind(getItem(position));
        return row;
      }
    };
    list.setAdapter(adapter);
    list.setOnScrollListener(new android.widget.AbsListView.OnScrollListener() {
      public void onScrollStateChanged(android.widget.AbsListView view, int state) { scheduleLoad(); }
      public void onScroll(android.widget.AbsListView view, int first, int visible, int total) { scheduleLoad(); }
    });
    root.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
    dialog.setContentView(root);
    dialog.setOnKeyListener((d, key, event) -> {
      if (key != KeyEvent.KEYCODE_GUIDE) return false;
      if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) d.dismiss();
      return true;
    });
    dialog.setOnDismissListener(d -> {
      closed = true; handler.removeCallbacksAndMessages(null); worker.shutdownNow(); images.shutdownNow();
      if (onDismiss != null) onDismiss.run();
    });
    dialog.show();
    Window window = dialog.getWindow();
    if (window != null) {
      window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
      window.setBackgroundDrawableResource(android.R.color.transparent);
    }
    rebuild(true);
    handler.postDelayed(clockTick, CLOCK_TICK_MS);
    TvChannelGuide.Entry current = catalog.find(currentId);
    if (!entries.isEmpty()) {
      list.setSelection(Math.max(0, entries.indexOf(current)));
      list.requestFocus();
    } else close.requestFocus();
  }

  private int dp(int n) { return Ui.dp(host, n); }
  private int pixels(long duration) { return (int) Math.round((double) duration / HOUR * hourWidth); }
  private int width() { return pixels(end - start); }
  private TextView line(String title, int size, int color) {
    TextView text = new TextView(host);
    text.setText(title); text.setTextSize(size); text.setTextColor(color);
    return text;
  }
  private Set<String> favoriteIds() {
    if (Profiles.signedIn() && Profiles.active() != null) return new HashSet<>(ProfileData.favorites(Profiles.data()));
    return new HashSet<>(host.getSharedPreferences("favorites", Activity.MODE_PRIVATE).getStringSet("ids", Collections.emptySet()));
  }
  private void toggle(TvChannelGuide.Entry entry) {
    Set<String> ids = favoriteIds();
    boolean added = !ids.remove(entry.channel.id);
    if (added) ids.add(entry.channel.id);
    if (Profiles.signedIn() && Profiles.active() != null) Profiles.toggleFavorite(host, entry.channel.id);
    else host.getSharedPreferences("favorites", Activity.MODE_PRIVATE).edit().putStringSet("ids", ids).apply();
    Toast.makeText(host, added ? "Añadido a favoritos" : "Quitado de favoritos", Toast.LENGTH_SHORT).show();
    if (onlyFavorites) rebuild(false);
    else for (int i = 0; i < list.getChildCount(); i++) {
      View child = list.getChildAt(i);
      if (child instanceof GuideRow) ((GuideRow) child).paintFavorite(ids);
    }
  }
  private void selectButton(Button button, boolean selected) {
    button.setSelected(selected);
    button.setTextColor(selected ? Ui.ACC : Ui.FG);
    button.setContentDescription(button.getText() + (selected ? ", seleccionado" : ""));
  }
  private void rebuild(boolean resetTime) {
    long now = System.currentTimeMillis();
    long[] bounds = Epg.dayWindow(now, dayOffset);
    start = bounds[0]; end = bounds[1];
    if (resetTime) scrollX = dayOffset == 0 ? Math.max(0, pixels(now - start) - hourWidth / 2) : 0;
    selectButton(today, dayOffset == 0); selectButton(tomorrow, dayOffset == 1); selectButton(favorite, onlyFavorites);
    updateEntries(false);
    axis.removeAllViews();
    axis.setLayoutParams(new FrameLayout.LayoutParams(width(), -1));
    for (long time = start; time < end; time += HOUR / 2) {
      TextView timeLabel = line(hour.format(new Date(time)), 12, Ui.MUTED);
      timeLabel.setGravity(Gravity.CENTER_VERTICAL);
      FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(hourWidth / 2, -1);
      p.leftMargin = pixels(time - start);
      axis.addView(timeLabel, p);
    }
    axisNow = makeNowMarker(axis);
    positionNow(axisNow, now);
    adapter.notifyDataSetChanged();
    axisScroll.post(() -> { if (!closed) sync(null, scrollX); });
    scheduleLoad();
  }
  private void rememberAvailability(HttpUrl url, Map<String, List<Epg.Programme>> guide) {
    long now = System.currentTimeMillis();
    long[] today = Epg.dayWindow(now, 0), tomorrow = Epg.dayWindow(now, 1);
    Set<String> first = new HashSet<>(), second = new HashSet<>();
    for (TvChannelGuide.Entry entry : configured) if (url.equals(entry.guide)) {
      if (Epg.hasProgramme(guide, entry.channel.epgId, today[0], today[1])) first.add(entry.channel.id);
      if (Epg.hasProgramme(guide, entry.channel.epgId, tomorrow[0], tomorrow[1])) second.add(entry.channel.id);
    }
    todayAvailable.put(url, first);
    tomorrowAvailable.put(url, second);
  }

  private void updateEntries(boolean notify) {
    Set<String> ids = favoriteIds();
    Map<HttpUrl, Set<String>> available = dayOffset == 0 ? todayAvailable : tomorrowAvailable;
    List<TvChannelGuide.Entry> next = new ArrayList<>();
    for (TvChannelGuide.Entry entry : configured) {
      if (onlyFavorites && !ids.contains(entry.channel.id)) continue;
      Set<String> known = available.get(entry.guide);
      if (failed.contains(entry.guide) || (known != null && !known.contains(entry.channel.id))) continue;
      next.add(entry); // A configured but unchecked source may show a temporary loading row.
    }
    boolean changed = !entries.equals(next);
    if (changed) {
      entries.clear();
      entries.addAll(next);
      if (notify) adapter.notifyDataSetChanged();
    }
    empty.setText(onlyFavorites ? "No hay favoritos con programación para este día." : "No hay canales con programación para este día.");
    empty.setVisibility(entries.isEmpty() ? View.VISIBLE : View.GONE);
  }

  private HorizontalScrollView scroll() {
    HorizontalScrollView lane = new HorizontalScrollView(host);
    lane.setHorizontalScrollBarEnabled(false);
    lane.setFillViewport(false);
    lane.setFocusable(false);
    lane.setOnScrollChangeListener((v, x, y, oldX, oldY) -> {
      // A newly attached row may temporarily measure at zero; don't reset all other rows.
      if (!syncing && lane.isLaidOut() && lane.getChildCount() != 0 && lane.getChildAt(0).getWidth() >= lane.getWidth()) sync(lane, x);
    });
    return lane;
  }
  private void sync(HorizontalScrollView origin, int x) {
    if (closed || syncing) return;
    syncing = true;
    scrollX = Math.max(0, Math.min(x, Math.max(0, width() - axisScroll.getWidth())));
    if (axisScroll != origin) axisScroll.scrollTo(scrollX, 0);
    for (int i = 0; i < list.getChildCount(); i++) {
      View view = list.getChildAt(i);
      if (view instanceof GuideRow && ((GuideRow) view).scroll != origin) ((GuideRow) view).scroll.scrollTo(scrollX, 0);
    }
    syncing = false;
  }
  private void tune(TvChannelGuide.Entry entry) {
    if (entry == null || closed) return;
    dialog.dismiss();
    tune.accept(entry.channel);
  }
  private View makeNowMarker(FrameLayout track) {
    View marker = new View(host);
    marker.setBackgroundColor(Ui.ACC);
    marker.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    track.addView(marker, new FrameLayout.LayoutParams(dp(2), -1));
    return marker;
  }
  private void positionNow(View marker, long now) {
    if (marker == null) return;
    boolean visible = dayOffset == 0 && start <= now && now < end;
    marker.setVisibility(visible ? View.VISIBLE : View.GONE);
    if (visible) marker.setTranslationX(pixels(now - start));
  }
  private void refreshClock() {
    if (closed) return;
    long now = System.currentTimeMillis();
    if (Epg.dayWindow(now, dayOffset)[0] != start) {
      todayAvailable.clear();
      tomorrowAvailable.clear();
      failed.clear();
      for (Map.Entry<HttpUrl, Map<String, List<Epg.Programme>>> guide : guides.entrySet()) {
        rememberAvailability(guide.getKey(), guide.getValue());
      }
      rebuild(true);
    } else {
      positionNow(axisNow, now);
      for (int i = 0; i < list.getChildCount(); i++) {
        View child = list.getChildAt(i);
        if (child instanceof GuideRow) ((GuideRow) child).refreshAiring(now);
      }
    }
    handler.postDelayed(clockTick, CLOCK_TICK_MS);
  }

  private final class GuideRow extends LinearLayout {
    TvChannelGuide.Entry entry;
    final FrameLayout logo;
    final ImageView picture;
    final TextView star;
    final HorizontalScrollView scroll;
    final FrameLayout track;
    final Map<View, Epg.Programme> cells = new LinkedHashMap<>();
    View liveMarker;
    GuideRow() {
      super(host);
      setOrientation(HORIZONTAL);
      setLayoutParams(new android.widget.AbsListView.LayoutParams(-1, dp(68)));
      logo = new FrameLayout(host);
      logo.setFocusable(true); logo.setClickable(true);
      logo.setPadding(dp(8), dp(8), dp(8), dp(8));
      logo.setBackgroundColor(0xff101621);
      logo.setForeground(Ui.focusOutline(host, 8));
      picture = new ImageView(host);
      picture.setScaleType(ImageView.ScaleType.FIT_CENTER);
      logo.addView(picture, new FrameLayout.LayoutParams(-1, -1));
      star = line("★", 14, Ui.ACC);
      logo.addView(star, new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.RIGHT));
      logo.setOnClickListener(v -> tune(entry));
      logo.setOnLongClickListener(v -> { toggle(entry); return true; });
      addView(logo, new LinearLayout.LayoutParams(logoWidth, -1));
      scroll = scroll();
      track = new FrameLayout(host);
      scroll.addView(track, new FrameLayout.LayoutParams(width(), -1));
      addView(scroll, new LinearLayout.LayoutParams(0, -1, 1));
      logo.setOnKeyListener((v, k, e) -> {
        if (k == KeyEvent.KEYCODE_DPAD_RIGHT && e.getAction() == KeyEvent.ACTION_DOWN) {
          for (int i = 0; i < track.getChildCount(); i++) {
            View child = track.getChildAt(i);
            if (child.isFocusable() && child.getRight() > scrollX && child.getLeft() < scrollX + scroll.getWidth()) {
              child.requestFocus(); return true;
            }
          }
        }
        return false;
      });
    }
    void bind(TvChannelGuide.Entry next) {
      boolean changed = entry != next;
      entry = next;
      logo.setContentDescription("Ver " + next.channel.name + ". Mantén pulsado para favoritos");
      if (changed) {
        picture.setImageResource(android.R.drawable.ic_media_play);
        loadLogo(next.channel.logo, picture);
      }
      paintFavorite(favoriteIds());
      paint();
      scroll.post(() -> { if (!closed) { syncing = true; scroll.scrollTo(scrollX, 0); syncing = false; } });
    }
    void paintFavorite(Set<String> ids) { star.setVisibility(entry != null && ids.contains(entry.channel.id) ? View.VISIBLE : View.INVISIBLE); }
    void paint() {
      if (entry == null) return;
      track.removeAllViews();
      cells.clear();
      track.setLayoutParams(new FrameLayout.LayoutParams(width(), -1));
      Map<String, List<Epg.Programme>> guide = guides.get(entry.guide);
      List<Epg.Programme> programmes = guide == null ? null : guide.get(entry.channel.epgId);
      int count = 0;
      if (programmes != null) for (Epg.Programme p : programmes) {
        if (p.start >= end || p.end <= start) continue;
        long from = Math.max(start, p.start), to = Math.min(end, p.end);
        String hours = hour.format(new Date(p.start)) + " – " + hour.format(new Date(p.end));
        TextView cell = line(p.title + "\n" + hours, 13, Ui.FG);
        cell.setMaxLines(2); cell.setEllipsize(TextUtils.TruncateAt.END);
        cell.setPadding(dp(5), dp(4), dp(4), dp(4));
        cell.setGravity(Gravity.CENTER_VERTICAL);
        cell.setForeground(Ui.focusOutline(host, 6));
        cell.setFocusable(true); cell.setClickable(true);
        cell.setContentDescription(p.title + ", " + hours + ". Ver " + entry.channel.name + " en directo");
        cell.setOnClickListener(v -> tune(entry));
        FrameLayout.LayoutParams pos = new FrameLayout.LayoutParams(Math.max(1, pixels(to - from) - dp(2)), -1);
        pos.leftMargin = pixels(from - start); pos.topMargin = dp(3); pos.bottomMargin = dp(3);
        track.addView(cell, pos); cells.put(cell, p); count++;
      }
      if (count == 0 && guide == null && !failed.contains(entry.guide)) {
        TextView info = line("Cargando programación…", 13, Ui.MUTED);
        info.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(dp(220), -1);
        params.leftMargin = Math.max(0, Math.min(scrollX + dp(5), width() - dp(220)));
        track.addView(info, params);
      }
      liveMarker = makeNowMarker(track);
      refreshAiring(System.currentTimeMillis());
    }
    void refreshAiring(long now) {
      for (Map.Entry<View, Epg.Programme> cell : cells.entrySet())
        cell.getKey().setBackgroundColor(cell.getValue().airs(now) ? 0xff344421 : 0xff202630);
      positionNow(liveMarker, now);
    }
  }
  private void loadLogo(String address, ImageView view) {
    view.setTag(address);
    if (address == null || address.isEmpty()) return;
    if (host instanceof MainActivity) { ((MainActivity) host).logo(view, address); return; }
    Bitmap cached = logos.get(address);
    if (cached != null) { view.setImageBitmap(cached); return; }
    images.execute(() -> {
      Bitmap bitmap = null;
      try {
        if (address.startsWith("data:image/")) bitmap = MainActivity.decodeBitmap(android.util.Base64.decode(address.substring(address.indexOf(',') + 1), android.util.Base64.DEFAULT));
        else if (address.startsWith("https://")) {
          String mirror = Catalog.mirror(address);
          if (mirror != null) bitmap = MainActivity.readBitmap(mirror);
          if (bitmap == null) bitmap = MainActivity.readBitmap(address);
        }
      } catch (Exception ignored) {}
      final Bitmap loaded = bitmap;
      if (loaded != null) handler.post(() -> {
        if (!closed) { logos.put(address, loaded); if (address.equals(view.getTag())) view.setImageBitmap(loaded); }
      });
    });
  }
  private void scheduleLoad() {
    if (closed) return;
    handler.removeCallbacks(load);
    handler.postDelayed(load, 120);
  }
  private void loadVisible() {
    if (closed) return;
    for (int i = 0; i < list.getChildCount() && loading.size() < 2; i++) {
      View child = list.getChildAt(i);
      if (!(child instanceof GuideRow)) continue;
      TvChannelGuide.Entry entry = ((GuideRow) child).entry;
      HttpUrl url = entry == null ? null : entry.guide;
      if (url == null || guides.containsKey(url) || failed.contains(url) || !loading.add(url)) continue;
      worker.execute(() -> {
        Map<String, List<Epg.Programme>> data = null;
        try { data = Epg.fetch(url, System.currentTimeMillis()); }
        catch (Exception ignored) {}
        final Map<String, List<Epg.Programme>> loaded = data;
        handler.post(() -> {
          if (closed) return;
          loading.remove(url);
          if (loaded == null) failed.add(url);
          else { guides.put(url, loaded); rememberAvailability(url, loaded); }
          updateEntries(true);
          for (int j = 0; j < list.getChildCount(); j++) {
            View view = list.getChildAt(j);
            if (view instanceof GuideRow) {
              GuideRow row = (GuideRow) view;
              if (row.entry != null && url.equals(row.entry.guide)) row.paint();
            }
          }
          scheduleLoad();
        });
      });
    }
  }
}
