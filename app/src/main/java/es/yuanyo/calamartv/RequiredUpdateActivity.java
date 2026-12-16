package es.yuanyo.calamartv;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.animation.LinearInterpolator;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Opaque gate: Android still stops the underlying player, even while the APK downloads. */
public final class RequiredUpdateActivity extends Activity {
  static final String MESSAGE = "Para poder seguir disfrutando de Calamar TV, es necesario actualizar la app.";
  private static final int NIGHT = 0xff101323, LIME = 0xffceff28, INK = 0xff182006;
  private TextView title, status, percent, bytes, explanation;
  private FrameLayout meterGroup;
  private Meter meter;
  private Button action;
  private Ring ring;
  private ValueAnimator spin;
  private boolean downloading, resumed;

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    boolean television = getPackageManager().hasSystemFeature("android.software.leanback")
        || (getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION;
    FrameLayout screen = new FrameLayout(this);
    screen.setFitsSystemWindows(true);
    screen.setBackgroundColor(NIGHT);
    getWindow().setStatusBarColor(NIGHT);
    getWindow().setNavigationBarColor(NIGHT);
    screen.addView(new Backdrop(), new FrameLayout.LayoutParams(-1, -1));

    ScrollView viewport = new ScrollView(this);
    viewport.setFillViewport(true);
    viewport.setClipToPadding(false);
    viewport.setVerticalScrollBarEnabled(false);
    int gutter = dp(television ? 30 : 16);
    viewport.setPadding(gutter, dp(18), gutter, dp(18));
    screen.addView(viewport, new FrameLayout.LayoutParams(-1, -1));
    FrameLayout stage = new FrameLayout(this);
    viewport.addView(stage, new ScrollView.LayoutParams(-1, -2));

    LinearLayout panel = new LinearLayout(this);
    panel.setOrientation(LinearLayout.VERTICAL);
    panel.setGravity(Gravity.CENTER_HORIZONTAL);
    panel.setPadding(dp(television ? 30 : 18), dp(18), dp(television ? 30 : 18), dp(22));
    panel.setElevation(dp(14));
    GradientDrawable glass = gradient(25, 0xffb7e856, 0xee242837, 0xf61c2131, 0xee252b3b);
    GradientDrawable highlight = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
        new int[] {0x416f8a9e, 0x00314159, 0x00314159, 0x28496889});
    highlight.setCornerRadius(dp(25));
    panel.setBackground(new LayerDrawable(new Drawable[] {glass, highlight}));
    int width = Math.min(dp(television ? 552 : 440), getResources().getDisplayMetrics().widthPixels - gutter * 2);
    stage.addView(panel, new FrameLayout.LayoutParams(Math.max(dp(120), width), -2, Gravity.CENTER));

    ImageView crest = new ImageView(this);
    crest.setScaleType(ImageView.ScaleType.FIT_CENTER);
    crest.setImageResource(R.drawable.calamar_menciano_tv);
    crest.setContentDescription("Calamar Menciano TV");
    int crestSize = dp(television ? 74 : 91);
    panel.addView(crest, new LinearLayout.LayoutParams(crestSize, crestSize));

    title = label("Actualización obligatoria", television ? 32 : 25, Color.WHITE, true);
    add(panel, title, 8);
    explanation = label(MESSAGE, television ? 16 : 14, 0xffecf0fb, false);
    add(panel, explanation, 3);

    meterGroup = new FrameLayout(this);
    LinearLayout stack = new LinearLayout(this);
    stack.setOrientation(LinearLayout.VERTICAL);
    percent = label("", television ? 23 : 19, Color.WHITE, true);
    percent.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
    stack.addView(percent, new LinearLayout.LayoutParams(-1, -2));
    meter = new Meter();
    LinearLayout.LayoutParams meterSize = new LinearLayout.LayoutParams(-1, dp(13));
    meterSize.topMargin = dp(3);
    stack.addView(meter, meterSize);
    bytes = label("", 13, 0xffd0d5e0, false);
    add(stack, bytes, 7);
    meterGroup.addView(stack);
    meterGroup.setVisibility(View.GONE);
    add(panel, meterGroup, 12);

    status = label("", television ? 15 : 13, 0xffd0d5e0, false);
    status.setVisibility(View.GONE);
    add(panel, status, 10);

    action = new Button(this);
    action.setText("Actualizar");
    action.setTextColor(INK);
    action.setAllCaps(false);
    action.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    action.setTextSize(television ? 21 : 18);
    action.setGravity(Gravity.CENTER);
    action.setPadding(dp(16), dp(5), dp(16), dp(5));
    action.setElevation(dp(8));
    action.setStateListAnimator(null);
    action.setFocusableInTouchMode(true);
    StateListDrawable active = new StateListDrawable();
    active.addState(new int[] {android.R.attr.state_focused}, buttonShape(0xffffffff, 0xffedff9d, LIME, 0xff80a409));
    active.addState(new int[] {android.R.attr.state_pressed}, buttonShape(0xff9fca13, LIME, 0xffb6ea1d, 0xff668407));
    active.addState(new int[] {}, buttonShape(0xffe6ff85, 0xffdefe67, 0xffaad20a, 0xff759800));
    action.setBackground(active);
    LinearLayout.LayoutParams buttonSize = new LinearLayout.LayoutParams(-1, -2);
    buttonSize.topMargin = dp(15);
    action.setMinHeight(dp(television ? 56 : 49));
    panel.addView(action, buttonSize);
    setContentView(screen);
  }

  private int dp(float d) { return Math.round(d * getResources().getDisplayMetrics().density); }
  private TextView label(String text, int size, int color, boolean bold) {
    TextView label = new TextView(this);
    label.setText(text);
    label.setTextSize(size);
    label.setTextColor(color);
    label.setGravity(Gravity.CENTER);
    if (bold) label.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    return label;
  }

  private void add(LinearLayout group, View child, int margin) {
    LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, -2);
    size.topMargin = dp(margin);
    group.addView(child, size);
  }

  private GradientDrawable gradient(float radius, int stroke, int... fill) {
    GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, fill);
    g.setCornerRadius(dp(radius));
    g.setStroke(dp(1), stroke);
    return g;
  }

  private Drawable buttonShape(int stroke, int... fill) {
    GradientDrawable base = gradient(32, stroke, fill);
    GradientDrawable upper = gradient(30, 0x36ffffff, 0x66ffffff, 0x00ffffff, 0x00ffffff);
    LayerDrawable layers = new LayerDrawable(new Drawable[] {base, upper});
    layers.setLayerInset(1, dp(3), dp(3), dp(3), dp(3));
    return layers;
  }

  void showUpdate(String message, String button, Runnable run,
      UpdateProgress progress, boolean busy, boolean animate) {
    boolean showProgress = progress != null;
    title.setText(showProgress ? "Actualizando Calamar TV" : "Actualización obligatoria");
    explanation.setText(showProgress ? "La app se está descargando" : MESSAGE);
    status.setText(message);
    status.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE);
    meterGroup.setVisibility(showProgress ? View.VISIBLE : View.GONE);
    if (showProgress) {
      percent.setText(progress.total > 0 ? progress.percent + "%" : "");
      meter.setValue(progress.percent);
      bytes.setText(progress.bytesLabel());
    }
    action.setText(button);
    action.setEnabled(run != null);
    action.setOnClickListener(run == null ? null : view -> run.run());
    if (busy) {
      if (ring == null) {
        ring = new Ring();
        ring.setBounds(0, 0, dp(28), dp(28));
      }
      action.setCompoundDrawablesRelative(ring, null, null, null);
      action.setCompoundDrawablePadding(dp(6));
    } else {
      action.setCompoundDrawablesRelative(null, null, null, null);
    }
    downloading = animate;
    updateAnimation();
    if (run != null && getCurrentFocus() == null) action.requestFocus();
  }

  @Override protected void onResume() { super.onResume(); resumed = true; updateAnimation(); }
  @Override protected void onPause() { resumed = false; updateAnimation(); super.onPause(); }

  private void updateAnimation() {
    boolean enabled = Build.VERSION.SDK_INT >= 26 ? ValueAnimator.areAnimatorsEnabled()
        : Settings.Global.getFloat(getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0;
    if (!resumed || !downloading || !enabled || ring == null) {
      if (spin != null) { spin.cancel(); spin = null; }
      if (ring != null) ring.angle(0);
    } else if (spin == null) {
      spin = ValueAnimator.ofFloat(0, 360);
      spin.setDuration(1250);
      spin.setRepeatCount(ValueAnimator.INFINITE);
      spin.setInterpolator(new LinearInterpolator());
      spin.addUpdateListener(animation -> ring.angle((Float) animation.getAnimatedValue()));
      spin.start();
    }
  }

  @SuppressWarnings("deprecation") @Override public void onBackPressed() {
    // Android Home still works. Returning to the app still requires the update.
  }

  private final class Meter extends View {
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int value;
    Meter() { super(RequiredUpdateActivity.this); setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO); }
    void setValue(int v) { if (value != v) { value = v; invalidate(); } }
    @Override protected void onDraw(Canvas c) {
      float w = getWidth(), h = getHeight(), r = h / 2f;
      p.setColor(0xff667184);
      c.drawRoundRect(0, 0, w, h, r, r, p);
      p.setColor(0xff323948);
      c.drawRoundRect(1, 1, w - 1, h - 1, r, r, p);
      if (value <= 0) return;
      p.setShader(new LinearGradient(0, 0, 0, h, 0xffecff73, 0xff9cde00, Shader.TileMode.CLAMP));
      c.drawRoundRect(1, 1, Math.max(2, (w - 2) * value / 100f + 1), h - 1, r, r, p);
      p.setShader(null);
    }
  }

  private final class Ring extends Drawable {
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float rotation;
    void angle(float degrees) { rotation = degrees; invalidateSelf(); }
    @Override public void draw(Canvas c) {
      Rect b = getBounds();
      c.save();
      c.translate(b.left, b.top);
      c.scale(b.width() / 28f, b.height() / 28f);
      p.setStyle(Paint.Style.STROKE);
      p.setStrokeWidth(1.7f);
      p.setStrokeCap(Paint.Cap.ROUND);
      p.setColor(0x50182006);
      c.drawCircle(14, 14, 11, p);
      p.setColor(INK);
      c.drawArc(3, 3, 25, 25, rotation - 90, 106, false, p);
      p.setStrokeWidth(2.2f);
      c.drawLine(14, 8, 14, 20, p);
      c.drawLine(14, 20, 10, 16, p);
      c.drawLine(14, 20, 18, 16, p);
      c.restore();
    }
    @Override public void setAlpha(int alpha) {}
    @Override public void setColorFilter(ColorFilter filter) {}
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
  }

  /** Static, out-of-focus artwork tiles with no network or access to the underlying player. */
  private final class Backdrop extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int[][] palette = {
        {0xff284f79, 0xff172236}, {0xff895d38, 0xff3d1929}, {0xff3b755e, 0xff162534},
        {0xff6d3f83, 0xff1d254e}, {0xff39658e, 0xff271d4e}, {0xff873e53, 0xff201a33}};
    Backdrop() { super(RequiredUpdateActivity.this); setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO); }
    @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
      if (Build.VERSION.SDK_INT >= 31) setRenderEffect(RenderEffect.createBlurEffect(dp(10), dp(10), Shader.TileMode.CLAMP));
    }
    @Override protected void onDraw(Canvas c) {
      int w = getWidth(), h = getHeight();
      if (w == 0 || h == 0) return;
      c.drawColor(NIGHT);
      int cols = w > h ? 5 : 2;
      int rows = w > h ? 3 : 5;
      float gap = dp(8), tw = w / (float) cols, th = h / (float) rows;
      for (int y = 0; y < rows; y++) for (int x = 0; x < cols; x++) {
        float l = x * tw + gap, t = y * th + gap;
        int[] colors = palette[(x * 3 + y * 5 + x * y) % palette.length];
        paint.setShader(new LinearGradient(l, t, l + tw, t + th, colors, null, Shader.TileMode.CLAMP));
        c.drawRoundRect(l, t, l + tw - 2 * gap, t + th - 2 * gap, dp(10), dp(10), paint);
        paint.setShader(new RadialGradient(l + tw * .35f, t + th * .33f, Math.max(1f, Math.min(tw, th) * .55f),
            new int[] {0x36ffe1b3, 0x00ffe1b3}, null, Shader.TileMode.CLAMP));
        c.drawRoundRect(l, t, l + tw - 2 * gap, t + th - 2 * gap, dp(10), dp(10), paint);
      }
      paint.setShader(null);
      c.drawColor(0x8e101323);
    }
  }
}
