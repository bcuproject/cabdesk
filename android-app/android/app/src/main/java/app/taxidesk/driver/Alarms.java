package app.taxidesk.driver;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The driver's alarm, which goes off with the app closed: "time to set off" for a booked job, and what AwayService finds while the app is closed.
 *
 * The list is kept on the device and Android's own alarm clock (setAlarmClock) starts us at the next one, so it needs no signal and no running app, and
 * works while the device sleeps. Only the next alarm is set. Android forgets it when the device restarts, so AwayReceiver sets it again then.
 *
 * Android itself plays the sound, as part of the alert, over and over at the alarm volume. An app in the background isn't allowed to (Android 17).
 * It rings for a minute, up to three times, three minutes apart, until Stop or the app is opened.
 *
 * An entry: { id, pickup, at, title, body, kind: "job" | "now" | "try", max, n: times it has rung, held: times it waited for the open app }
 */
final class Alarms {

    static final String RING = "app.taxidesk.driver.RING", STOP = "app.taxidesk.driver.STOP", SWIPED = "app.taxidesk.driver.SWIPED";
    static final long RINGS_FOR = 60_000, AGAIN = 180_000, HOLD = 60_000;
    private static final int NOTE = 0x414C524D, MISSED = 0x4D495353;
    static final String CHANNEL = "alarm"; private static final String QUIET = "missed";

    private Alarms() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("cabaway", Context.MODE_PRIVATE); }
    static JSONArray list(Context c) { try { return new JSONArray(prefs(c).getString("alarms", "[]")); } catch (JSONException e) { return new JSONArray(); } }
    private static JSONObject done(Context c) { try { return new JSONObject(prefs(c).getString("done", "{}")); } catch (JSONException e) { return new JSONObject(); } }
    private static String key(JSONObject a) { return a.optString("id") + "|" + a.optLong("pickup"); }
    private static NotificationManager notes(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }

    private static void keep(Context c, JSONArray all) { prefs(c).edit().putString("alarms", all.toString()).commit(); next(c, all); }

    /** Rung and answered, or not wanted: not again for that pickup time. Kept for two days. */
    private static void finish(Context c, JSONObject a) {
        JSONObject was = done(c), d = new JSONObject(); long now = System.currentTimeMillis();
        try {
            JSONArray names = was.names();
            for (int i = 0; names != null && i < names.length(); i++) if (was.optLong(names.getString(i)) > now - 2 * 86_400_000L) d.put(names.getString(i), was.optLong(names.getString(i)));
            d.put(key(a), now);
        } catch (JSONException e) { /* nothing to keep */ }
        prefs(c).edit().putString("done", d.toString()).commit();
    }

    /** The page's jobs to set off for, instead of those there were. keep: ids it knows are still theirs but can't say more about yet. */
    static synchronized void jobs(Context c, JSONArray jobs, Set<String> keep) {
        JSONArray was = list(c), all = new JSONArray(); JSONObject d = done(c); long now = System.currentTimeMillis();
        for (int i = 0; i < jobs.length(); i++) {
            JSONObject j = jobs.optJSONObject(i), old = null; if (j == null || d.has(key(j))) continue;
            for (int k = 0; k < was.length(); k++) if (key(was.optJSONObject(k)).equals(key(j))) old = was.optJSONObject(k);
            if (old != null && (old.optInt("n") > 0 || old.optInt("held") > 0)) { all.put(old); continue; }   // it's ringing now, or about to
            if (old == null && j.optLong("at") < now - 30_000) { finish(c, j); continue; }   // a job they've only just taken, for very soon: they know
            all.put(j);
        }
        for (int k = 0; k < was.length(); k++) {
            JSONObject o = was.optJSONObject(k); boolean there = false;
            for (int i = 0; i < jobs.length(); i++) there |= jobs.optJSONObject(i) != null && jobs.optJSONObject(i).optString("id").equals(o.optString("id"));
            if (!there && (!"job".equals(o.optString("kind")) || keep.contains(o.optString("id")))) all.put(o);
        }
        if (!all.toString().equals(was.toString())) keep(c, all);
    }

    /** One more, or a new time for one that's there and hasn't rung */
    static synchronized void put(Context c, JSONObject a) {
        if (done(c).has(key(a))) return;
        JSONArray was = list(c), all = new JSONArray();
        for (int i = 0; i < was.length(); i++) {
            JSONObject o = was.optJSONObject(i);
            if (key(o).equals(key(a)) && o.optInt("n") > 0) return;
            if (!o.optString("id").equals(a.optString("id"))) all.put(o);
        }
        keep(c, all.put(a));
    }

    static JSONObject entry(String kind, String id, long pickup, long at, String title, String body, int max) {
        try { return new JSONObject().put("kind", kind).put("id", id).put("pickup", pickup).put("at", at).put("title", title).put("body", body).put("max", max); }
        catch (JSONException e) { return new JSONObject(); }
    }

    /** Straight away */
    static void now(Context c, String id, String title, String body, int max) {
        long t = System.currentTimeMillis(); put(c, entry("now", id, t, t, title, body, max)); ringDue(c, null, false);
    }

    /** One that isn't needed after all */
    static synchronized void drop(Context c, String id) {
        JSONArray was = list(c), all = new JSONArray(); for (int i = 0; i < was.length(); i++) if (!was.optJSONObject(i).optString("id").equals(id)) all.put(was.optJSONObject(i));
        if (all.length() != was.length()) { keep(c, all); quiet(c); }
    }

    /** Jobs that are no longer theirs. ids: those that are */
    static synchronized void only(Context c, Set<String> ids) {
        JSONArray was = list(c), all = new JSONArray(); boolean rang = false;
        for (int i = 0; i < was.length(); i++) {
            JSONObject o = was.optJSONObject(i);
            if (!"job".equals(o.optString("kind")) || ids.contains(o.optString("id"))) all.put(o); else rang |= o.optInt("n") > 0;
        }
        if (all.length() == was.length()) return;
        keep(c, all); if (rang) quiet(c);
    }

    /** Android's alarm clock went off. ids: the jobs that are still theirs, or null if the server couldn't be asked (then it rings). open: the app is on the screen. */
    static synchronized void ringDue(Context c, Set<String> ids, boolean open) {
        if (ids != null) only(c, ids);
        JSONArray was = list(c), all = new JSONArray(); JSONObject ring = null; long now = System.currentTimeMillis();
        try {
            for (int i = 0; i < was.length(); i++) {
                JSONObject a = was.getJSONObject(i); int n = a.optInt("n"), max = a.optInt("max", 3);
                if (a.optLong("at") > now + 1000) { all.put(a); continue; }
                // the open app says it itself, in a popup, as soon as it isn't over a call. If it hasn't after three minutes, this does
                if (open && "job".equals(a.optString("kind")) && n == 0 && a.optInt("held") < 3) { all.put(a.put("held", a.optInt("held") + 1).put("at", now + HOLD)); continue; }
                if (n >= max) { finish(c, a); if (!"try".equals(a.optString("kind"))) missed(c, a); continue; }
                if (ring == null) ring = a;
                all.put(a.put("n", n + 1).put("at", now + AGAIN));
            }
        } catch (JSONException e) { Log.w("CabAway", "alarm list", e); }
        keep(c, all); if (ring != null) show(c, ring);
    }

    /** Stop, or they opened the app: what has rung doesn't ring again */
    static synchronized void stop(Context c) {
        JSONArray was = list(c), all = new JSONArray();
        for (int i = 0; i < was.length(); i++) { JSONObject a = was.optJSONObject(i); if (a.optInt("n") > 0) finish(c, a); else all.put(a); }
        if (all.length() != was.length()) keep(c, all);
        quiet(c); notes(c).cancel(MISSED);
    }

    /** The alert has gone: swiped away, which is as good as Stop, or its minute was up, which Android tells us in the same way. Then it rings again later. */
    static synchronized void swiped(Context c) {
        JSONArray all = list(c); long now = System.currentTimeMillis();
        for (int i = 0; i < all.length(); i++) { JSONObject a = all.optJSONObject(i); if (a.optInt("n") > 0 && now - (a.optLong("at") - AGAIN) < RINGS_FOR - 1500) { stop(c); return; } }
    }

    static synchronized void clear(Context c) { keep(c, new JSONArray()); quiet(c); }

    static void quiet(Context c) { notes(c).cancel(NOTE); AlarmActivity.over(""); }

    private static PendingIntent wake(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, AwayReceiver.class).setAction(RING).addFlags(Intent.FLAG_RECEIVER_FOREGROUND), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Sets Android's alarm clock for the next one */
    static void next(Context c, JSONArray all) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); long first = Long.MAX_VALUE;
        for (int i = 0; i < all.length(); i++) first = Math.min(first, all.optJSONObject(i).optLong("at", Long.MAX_VALUE));
        am.cancel(wake(c)); if (first == Long.MAX_VALUE) return;
        first = Math.max(first, System.currentTimeMillis() + 500);
        try { am.setAlarmClock(new AlarmManager.AlarmClockInfo(first, open(c)), wake(c)); }
        catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, first, wake(c)); }   // Android 12 can take exact alarms away: then it may be some minutes late
    }

    static PendingIntent open(Context c) {
        return PendingIntent.getActivity(c, 1, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void channels(Context c) {
        NotificationChannel a = new NotificationChannel(CHANNEL, "Alarm", NotificationManager.IMPORTANCE_HIGH);
        a.setDescription("Time to set off, and new jobs and calls while TaxiDesk is closed. Loud, at the alarm volume");
        a.setSound(Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.alarm), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        a.enableVibration(true); a.setVibrationPattern(new long[] { 0, 600, 300, 600, 300 }); a.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        notes(c).createNotificationChannel(a);
        notes(c).createNotificationChannel(new NotificationChannel(QUIET, "Missed alarms", NotificationManager.IMPORTANCE_DEFAULT));
    }
    static boolean allowed(Context c) {
        channels(c); NotificationChannel a = notes(c).getNotificationChannel(CHANNEL);
        return notes(c).areNotificationsEnabled() && a != null && a.getImportance() >= NotificationManager.IMPORTANCE_HIGH;
    }

    private static void show(Context c, JSONObject a) {
        channels(c); String title = a.optString("title"), body = a.optString("body");
        PendingIntent full = PendingIntent.getActivity(c, 2, new Intent(c, AlarmActivity.class).putExtra("title", title).putExtra("body", body).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE),
            stop = PendingIntent.getBroadcast(c, 3, new Intent(c, AwayReceiver.class).setAction(STOP).addFlags(Intent.FLAG_RECEIVER_FOREGROUND), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE),
            swiped = PendingIntent.getBroadcast(c, 4, new Intent(c, AwayReceiver.class).setAction(SWIPED), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title).setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_MAX).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setGroup("alarm").setOngoing(true).setTimeoutAfter(RINGS_FOR).setContentIntent(open(c)).setDeleteIntent(swiped).setFullScreenIntent(full, true)
            .addAction(0, "Stop", stop).addAction(0, "Open TaxiDesk", open(c)).build();
        n.flags |= Notification.FLAG_INSISTENT;   // the sound goes round and round
        notes(c).cancel(NOTE); notes(c).notify(NOTE, n);
    }

    private static void missed(Context c, JSONObject a) { note(c, "Missed: " + a.optString("title"), a.optString("body")); }
    /** Without a sound that goes on */
    static void note(Context c, String title, String body) {
        channels(c);
        notes(c).notify(MISSED, new NotificationCompat.Builder(c, QUIET).setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title).setContentText(body)
            .setContentIntent(open(c)).setAutoCancel(true).build());
    }
}
