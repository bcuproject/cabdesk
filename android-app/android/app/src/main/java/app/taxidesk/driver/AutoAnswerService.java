package app.taxidesk.driver;

import android.accessibilityservice.AccessibilityService;
import android.app.ActivityOptions;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Locale;

/**
 * Answers WhatsApp voice calls for the driver (switched on in the driver app's Me tab, off by default). The same idea as
 * the WhatsApp Call Watcher for Windows: spot the incoming call, then press WhatsApp's own Answer button.
 *
 * Android tells this service when WhatsApp shows a notice or opens a screen (res/xml/auto_answer.xml limits it to
 * WhatsApp). A call notice carries its own Answer button, so that is pressed first; if the call is still ringing,
 * the Answer button on WhatsApp's call screen is pressed. Nothing else in WhatsApp is looked at, kept or sent.
 * CallNotice.blockedBy decides whether the driver can take a call; the page keeps it up to date through AutoAnswerPlugin.
 */
public class AutoAnswerService extends AccessibilityService {
    static final String PREFS = "autoanswer";
    private static final String TAG = "AutoAnswer";
    private static final long WAIT_MS = 2000, CHECK_MS = 2500, SAME_CALL_MS = 15000, LEAVE_MS = 60000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private long handledAt = 0, leaveUntil = 0;
    private PendingIntent answer;

    private SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (!prefs().getBoolean("on", false)) return;
        CharSequence pkg = event.getPackageName();
        if (pkg == null || !isWhatsApp(pkg)) return;
        if (event.getEventType() == AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED) {
            Parcelable p = event.getParcelableData();
            if (p instanceof Notification) onNotice((Notification) p);
        } else if (event.getEventType() == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            String cls = String.valueOf(event.getClassName()).toLowerCase(Locale.UK);
            if (cls.contains("voip") || cls.contains("call")) main.postDelayed(() -> { if (answerButton() != null) ringing(null); }, 400);
        }
    }

    private static boolean isWhatsApp(CharSequence pkg) {
        String p = pkg.toString();
        return p.equals("com.whatsapp") || p.equals("com.whatsapp.w4b");
    }

    private void onNotice(Notification n) {
        Bundle x = n.extras == null ? new Bundle() : n.extras;
        PendingIntent pi = null;
        // Android 12+ call notices say "incoming" and carry the answer button in any language; older ones have a button with a label
        if (x.getInt("android.callType", 0) == 1) {
            Parcelable a = x.getParcelable("android.answerIntent");
            if (a instanceof PendingIntent) pi = (PendingIntent) a;
        }
        if (pi == null && Notification.CATEGORY_CALL.equals(n.category) && n.actions != null) {
            boolean decline = false;
            PendingIntent found = null;
            for (Notification.Action a : n.actions) {
                if (CallNotice.isAnswer(a.title)) found = a.actionIntent;
                if (CallNotice.isDecline(a.title)) decline = true;
            }
            if (decline) pi = found;
        }
        if (pi == null) return;
        if (x.getBoolean("android.callIsVideo", false)
            || CallNotice.leaveAlone(x.getCharSequence(Notification.EXTRA_TITLE), x.getCharSequence(Notification.EXTRA_TEXT))) {
            leaveUntil = System.currentTimeMillis() + LEAVE_MS;
            said("left for you, it was a video or group call");
            return;
        }
        ringing(pi);
    }

    /** A call is ringing: the notice and the call screen can both say so, and it's one call. */
    private void ringing(PendingIntent pi) {
        if (pi != null) answer = pi;
        long now = System.currentTimeMillis();
        if (now < leaveUntil || now - handledAt < SAME_CALL_MS) return;
        handledAt = now;
        String why = why();
        if (why != null) { said("not answered, " + why); return; }
        main.postDelayed(this::press, WAIT_MS);
    }

    private String why() {
        SharedPreferences p = prefs();
        return CallNotice.blockedBy(p.getBoolean("on", false), p.getBoolean("free", false), p.getLong("saidAt", 0), System.currentTimeMillis());
    }

    private void press() {
        String why = why();   // checked again: a passenger may have got in while it rang
        if (why != null) { said("not answered, " + why); answer = null; return; }
        beep();
        boolean sent = false;
        if (answer != null) {
            try {
                Bundle o = null;
                if (Build.VERSION.SDK_INT >= 34) {
                    o = ActivityOptions.makeBasic()
                        .setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED).toBundle();
                }
                answer.send(this, 0, null, null, null, null, o);
                sent = true;
            } catch (Exception e) {
                Log.w(TAG, "the notice's Answer didn't work", e);
            }
            answer = null;
        }
        if (!sent) sent = click();
        said(sent ? "answered" : "couldn't press Answer");
        // still ringing? press the button on WhatsApp's call screen
        main.postDelayed(() -> { if (answerButton() != null) said(click() ? "answered" : "couldn't press Answer"); }, CHECK_MS);
    }

    private boolean click() {
        AccessibilityNodeInfo n = answerButton();
        while (n != null) {
            if (n.isClickable() && n.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
            n = n.getParent();
        }
        return false;
    }

    /** WhatsApp's Answer button, only on a screen that has a Decline button too: that's a call still ringing. */
    private AccessibilityNodeInfo answerButton() {
        for (AccessibilityWindowInfo w : getWindows()) {
            AccessibilityNodeInfo root = w.getRoot();
            if (root == null || root.getPackageName() == null || !isWhatsApp(root.getPackageName())) continue;
            AccessibilityNodeInfo yes = null;
            boolean no = false;
            ArrayDeque<AccessibilityNodeInfo> todo = new ArrayDeque<>();
            todo.add(root);
            for (int seen = 0; !todo.isEmpty() && seen < 400; seen++) {
                AccessibilityNodeInfo n = todo.poll();
                if (yes == null && (CallNotice.isAnswer(n.getText()) || CallNotice.isAnswer(n.getContentDescription()))) yes = n;
                if (CallNotice.isDecline(n.getText()) || CallNotice.isDecline(n.getContentDescription())) no = true;
                for (int i = 0; i < n.getChildCount(); i++) {
                    AccessibilityNodeInfo c = n.getChild(i);
                    if (c != null) todo.add(c);
                }
            }
            if (yes != null && no) return yes;
        }
        return null;
    }

    /** A short beep, so the driver knows the line is open. */
    private void beep() {
        try {
            ToneGenerator t = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80);
            t.startTone(ToneGenerator.TONE_PROP_BEEP2, 250);
            main.postDelayed(t::release, 600);
        } catch (RuntimeException ignored) {}
    }

    /** What happened to the last call, for the Me tab. Never who rang. */
    private void said(String what) {
        String at = new SimpleDateFormat("HH:mm", Locale.UK).format(new Date());
        prefs().edit().putString("last", at + ", " + what).apply();
        Log.i(TAG, what);
    }

    @Override
    public void onInterrupt() {}
}
