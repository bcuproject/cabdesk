package app.taxidesk.driver;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.lang.ref.WeakReference;

/** The alarm on the whole screen, over the lock screen, when the screen was off or locked (Alarms.show). Passengers may see it, so no name or address is on it, but for a job offer to a driver who has nobody in the cab. */
public class AlarmActivity extends Activity {

    private static WeakReference<AlarmActivity> up = new WeakReference<>(null);
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextView face, title, body; private Button no, yes; private String live = "";   // live: what rings for seconds (Live.java), or "" for an alarm

    /** It has been stopped, or the app was opened. id: of the one in Live, or "" for an alarm */
    static void over(String id) { AlarmActivity a = up.get(); if (a != null) a.runOnUiThread(() -> { if (a.live.equals(id)) a.finish(); }); }

    @Override
    @SuppressWarnings("deprecation")   // Android 8.0 only has the old way
    protected void onCreate(Bundle b) {
        super.onCreate(b); up = new WeakReference<>(this);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setGravity(Gravity.CENTER); box.setBackgroundColor(Color.rgb(20, 18, 16)); box.setPadding(px(28), px(28), px(28), px(28));
        face = text("", 64); box.addView(face); title = text("", 34); title.setTypeface(null, 1); box.addView(title); body = text("", 22); box.addView(body);
        no = button("Stop", Color.rgb(181, 69, 46), () -> { if (live.isEmpty()) Alarms.stop(getApplicationContext()); else { String id = live; Live.answer(getApplicationContext(), id, false, (said) -> {}); over(id); } });
        yes = button("Open TaxiDesk", Color.rgb(66, 60, 54), () -> { if (live.isEmpty()) app(); else take(); }); box.addView(no); box.addView(yes);
        setContentView(box); words(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) { super.onNewIntent(i); words(i); }

    private void words(Intent i) {
        live = i.hasExtra("live") ? i.getStringExtra("live") : ""; boolean l = !live.isEmpty();
        face.setText(!l ? "⏰" : "offer".equals(i.getStringExtra("what")) ? "🚖" : "📞"); no.setText(l ? i.getStringExtra("no") : "Stop"); yes.setText(l ? i.getStringExtra("yes") : "Open TaxiDesk"); no.setVisibility(View.VISIBLE); yes.setVisibility(View.VISIBLE);
        paint(yes, l ? Color.rgb(40, 120, 62) : Color.rgb(66, 60, 54));
        title.setText(i.getStringExtra("title")); body.setText(i.getStringExtra("body"));
        main.removeCallbacksAndMessages(null); main.postDelayed(this::finish, Alarms.RINGS_FOR);   // the sound has stopped by then
    }

    /** Accept or Answer. What General Dispatcher says to an Accept is shown here, as the app may have to be unlocked first */
    private void take() {
        String id = live; yes.setVisibility(View.GONE); no.setVisibility(View.GONE); main.removeCallbacksAndMessages(null); main.postDelayed(this::finish, Alarms.RINGS_FOR);
        if ("Accept".contentEquals(yes.getText())) title.setText("Accepting…");
        if (!Live.answer(getApplicationContext(), id, true, (said) -> runOnUiThread(() -> { if (live.equals(id)) told(said); }))) told("It has gone");
    }
    private void told(String said) {
        if (said.isEmpty()) { app(); return; }
        title.setText(said); live = ""; no.setText("Close"); no.setVisibility(View.VISIBLE); yes.setText("Open TaxiDesk"); yes.setVisibility(View.VISIBLE);
        if (said.equals("The job is yours")) app();
    }

    private void app() {
        Alarms.stop(getApplicationContext());
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        if (Build.VERSION.SDK_INT >= 26) ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).requestDismissKeyguard(this, null);   // asks for their PIN, if there is one
        finish();
    }

    @Override
    protected void onDestroy() { main.removeCallbacksAndMessages(null); if (up.get() == this) up.clear(); super.onDestroy(); }

    private int px(int dp) { return Math.round(dp * getResources().getDisplayMetrics().density); }
    private TextView text(String s, int sp) { TextView t = new TextView(this); t.setText(s); t.setTextSize(sp); t.setTextColor(Color.WHITE); t.setGravity(Gravity.CENTER); t.setPadding(0, px(6), 0, px(6)); return t; }
    private void paint(Button b, int colour) { GradientDrawable g = new GradientDrawable(); g.setColor(colour); g.setCornerRadius(px(16)); b.setBackground(g); }
    private Button button(String s, int colour, Runnable f) {
        Button b = new Button(this); b.setText(s); b.setAllCaps(false); b.setTextSize(26); b.setTextColor(Color.WHITE);
        paint(b, colour);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(Math.min(px(460), getResources().getDisplayMetrics().widthPixels - px(56)), px(84)); p.topMargin = px(18); b.setLayoutParams(p);
        b.setOnClickListener((v) -> f.run()); return b;
    }
}
