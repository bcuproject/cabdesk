package app.taxidesk.driver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Android's alarm clock went off, Stop on the alert was tapped, or the device restarted, which makes Android forget its alarms. */
public class AwayReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent i) {
        Context c = context.getApplicationContext(); String a = i.getAction();
        if (Alarms.STOP.equals(a)) { Alarms.stop(c); return; }
        if (Alarms.SWIPED.equals(a)) { Alarms.swiped(c); return; }
        if (Live.GONE.equals(a)) { Live.over(c, i.getStringExtra("id"), null); return; }
        if (Live.NO.equals(a)) { PendingResult r = goAsync(); if (!Live.answer(c, i.getStringExtra("id"), false, (said) -> r.finish())) r.finish(); AlarmActivity.over(i.getStringExtra("id")); return; }
        if (Alarms.RING.equals(a)) {
            boolean open = CabAwayPlugin.onScreen(); PendingResult r = goAsync();
            new Thread(() -> {   // is it still their job? A few seconds at most, and with no answer it rings
                try { Alarms.ringDue(c, open ? null : Away.mine(c), open); } finally { r.finish(); }
            }).start();
            return;
        }
        Alarms.next(c, Alarms.list(c));
        if ((Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) && Away.on(c)) Away.openMe(c);   // Android lets only the open app start sharing where they are
    }
}
