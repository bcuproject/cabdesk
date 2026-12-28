package app.taxidesk.driver;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.view.WindowManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * awake({on}) keeps the screen from switching itself off while the app is in front (web/driver-screen.js says when). A page inside an
 * app can't ask for that itself, as it can in Chrome.
 *
 * ring({on, title, body}): a passenger's call came while the app was off the screen. With the screen off or locked, Android turns it on and
 * opens the app over the lock screen. With another app in front it shows an alert instead, and a tap on that opens the app. The app stays over
 * the lock screen until ring({on: false}), when the call is over, and then the lock is back.
 */
@CapacitorPlugin(name = "CabScreen")
public class CabScreenPlugin extends Plugin {

    private static final String CHANNEL = "calls";
    private static final int NOTE = 0x43414C4C;
    private static final long LONGEST = 60_000;   // a call never rings for longer, so an alert nobody took away goes by itself

    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void ring(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        String title = call.getString("title", "Passenger calling"), body = call.getString("body", "");
        getActivity().runOnUiThread(() -> {
            boolean shown = on && NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
            overLock(shown);
            if (shown) show(title, body);
            else manager().cancel(NOTE);
            call.resolve(new JSObject().put("shown", shown));
        });
    }

    /** The app is in front, so its own ringing screen takes over from the alert. */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        manager().cancel(NOTE);
    }

    private NotificationManager manager() {
        return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
    }

    @SuppressWarnings("deprecation")   // Android 8.0 only has the old way
    private void overLock(boolean on) {
        Activity a = getActivity();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            a.setShowWhenLocked(on);
            a.setTurnScreenOn(on);
        } else {
            int flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
            if (on) a.getWindow().addFlags(flags);
            else a.getWindow().clearFlags(flags);
        }
    }

    private void show(String title, String body) {
        NotificationChannel c = new NotificationChannel(CHANNEL, "Passenger calls", NotificationManager.IMPORTANCE_HIGH);   // only the first time makes it: the driver's own settings stay
        c.setDescription("A passenger is calling you");
        c.enableVibration(true);
        manager().createNotificationChannel(c);
        Intent open = new Intent(getContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent app = PendingIntent.getActivity(getContext(), NOTE, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager().notify(NOTE, new NotificationCompat.Builder(getContext(), CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setTimeoutAfter(LONGEST)
            .setContentIntent(app)
            .setFullScreenIntent(app, true)
            .build());
    }
}
