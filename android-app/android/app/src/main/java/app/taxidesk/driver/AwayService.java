package app.taxidesk.driver;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * While the driver is ON this runs beside the page, and takes over when the page has gone: the app was swiped away, or Android stopped its page. Then it
 * sends where the cab is every minute, and sounds the alarm (Alarms) for a new job offer and for a booking that is going to be late.
 * It never answers anything, and doesn't say the app is open, so passengers' calls aren't sent to a driver who can't take them.
 *
 * It's started while the app is on the screen, so Android lets it go on using the location with the app closed, without the "all the time" permission.
 * If Android ends it, it can't come back by itself, so an alert asks the driver to open the app.
 */
public class AwayService extends Service {

    static final long QUIET = 150_000;   // the page says it's there every 30 seconds or so; off the screen Android may let it only once a minute
    private static final long TICK = 20_000, MINUTE = 58_000, SOON = 45 * 60_000L;
    private static final int NOTE = 28351;   // the location plugin's own number, so that there's one "you're ON" alert, not two. Android keeps it up while either of them runs
    private static final String CHANNEL = "com.equimaps.capacitor_background_geolocation";

    static volatile long beat = 0;         // when the page last said it's there
    static volatile boolean running = false, gone = false;     // gone: the page has closed
    static final Set<String> offers = new HashSet<>();   // the offers they've been told about
    static final Map<String, Integer> late = new HashMap<>();   // the same, for late bookings: id and n

    private HandlerThread thread; private Handler work; private LocationManager lm; private PowerManager.WakeLock awake;
    private Location fix; private long fixAt = 0, sent = 0, looked = 0; private boolean away = false;
    private final List<JSONObject> lines = new ArrayList<>();      // { id, line } of the jobs under way or coming, asked for with the sign-in and never kept

    private final LocationListener got = new LocationListener() {
        @Override public void onLocationChanged(Location l) { if (fix == null || SystemClock.elapsedRealtime() - fixAt > 25_000 || l.getAccuracy() <= fix.getAccuracy() * 1.5f) { fix = l; fixAt = SystemClock.elapsedRealtime(); } }
        @Override public void onStatusChanged(String p, int s, Bundle b) {}   // Android 10 and older crash without these three
        @Override public void onProviderEnabled(String p) {}
        @Override public void onProviderDisabled(String p) {}
    };

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate(); running = true; lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        awake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "taxidesk:away"); awake.setReferenceCounted(false);
        thread = new HandlerThread("away"); thread.start(); work = new Handler(thread.getLooper()); work.postDelayed(this::turn, TICK);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        if (!Away.on(this) || !front(away)) {
            if (i == null && Away.on(this)) Away.openMe(this);   // Android ended it and brought it back, but won't let it see where they are
            stopSelf(); return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    private boolean front(boolean closed) {
        NotificationManager n = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (n.getNotificationChannel(CHANNEL) == null) { NotificationChannel ch = new NotificationChannel(CHANNEL, "Background Tracking", NotificationManager.IMPORTANCE_DEFAULT); ch.setSound(null, null); ch.enableVibration(false); n.createNotificationChannel(ch); }
        Notification note = new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.mipmap.ic_launcher).setContentTitle("TaxiDesk: you're ON").setOngoing(true).setOnlyAlertOnce(true).setContentIntent(Alarms.open(this))
            .setContentText(closed ? "TaxiDesk is closed. It still shares your location and alarms for jobs. Tap to open it." : "Sharing your location with the office. Tap DND in TaxiDesk to stop.").build();
        try { if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); else startForeground(NOTE, note); return true; }
        catch (RuntimeException e) { Log.w("CabAway", "can't run: " + e.getClass().getSimpleName()); return false; }
    }

    /** The app was swiped away */
    @Override public void onTaskRemoved(Intent i) { gone = true; now(); }
    private void now() { work.removeCallbacksAndMessages(null); work.post(this::turn); }

    private void turn() {
        try {
            if (!Away.on(this)) { stopSelf(); return; }
            boolean closed = gone || System.currentTimeMillis() - beat > QUIET;
            if (closed != away) { away = closed; looked = 0; sent = 0; lines.clear(); front(closed); listen(closed); }
            if (closed) check();
        } catch (RuntimeException e) { Log.w("CabAway", "turn: " + e.getClass().getSimpleName()); }
        finally { work.removeCallbacksAndMessages(null); work.postDelayed(this::turn, TICK); }
    }

    private void listen(boolean yes) {
        lm.removeUpdates(got); fix = null; if (!yes) { if (awake.isHeld()) awake.release(); return; }
        awake.acquire();
        for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER })
            try { lm.requestLocationUpdates(p, 15_000, 0, got, thread.getLooper()); } catch (RuntimeException e) { Log.i("CabAway", "no " + p); }   // not on this device, or not allowed
    }

    private JSONObject where() throws org.json.JSONException {   // never an old place sent again as if it were new
        return fix == null || SystemClock.elapsedRealtime() - fixAt > 60_000 ? null : new JSONObject().put("lat", fix.getLatitude()).put("lng", fix.getLongitude());
    }

    private void check() {
        long t = SystemClock.elapsedRealtime();
        try {
            JSONObject at = where();
            if (at != null && (sent == 0 || t - sent >= MINUTE) && Away.ask(this, "location", at, 8000).status == 200) sent = t;
            if (looked == 0 || t - looked >= MINUTE) { looked = t; home(); }
            for (JSONObject l : lines) look(l, at);
        } catch (org.json.JSONException e) { Log.w("CabAway", "check"); }
    }

    private void home() {
        Away.Answer a = Away.ask(this, "home", null, 8000);
        if (a.status == 401) { Away.off(this); Alarms.clear(this); stopSelf(); return; }   // signed out
        List<JSONObject> homes = Away.homes(a); if (homes == null) return;
        boolean on = false, line = false; Set<String> ids = Away.ids(homes);
        for (JSONObject h : homes) {
            on |= !"off today".equals(h.optString("status")); JSONObject ls = h.optJSONObject("lines"); line |= ls != null && ls.optJSONArray("calls") != null && ls.optJSONArray("calls").length() > 0;
            for (JSONObject j : Away.items(h, "jobs")) on |= "allocated".equals(j.optString("status")) && !Away.text(j, "on_way_at").isEmpty();
        }
        Alarms.only(this, ids);
        if (!on && !line) { Away.off(this); stopSelf(); return; }   // the office, or another of their devices, put them on DND
        int fresh = 0;
        for (JSONObject h : homes) {
            for (JSONObject o : Away.items(h, "offers")) if (!"interested".equals(o.optString("status")) && told(o)) fresh++;
            for (JSONObject b : Away.items(h, "bids")) if ("sent".equals(b.optString("status")) && Away.text(b, "outcome").isEmpty() && told(b)) fresh++;
            times(h);
        }
        if (fresh > 0) Alarms.now(this, "offer", fresh > 1 ? fresh + " new job offers" : "New job offer", "Open TaxiDesk to answer", 1);
        lines.clear(); if (line) for (JSONObject l : Away.items(Away.ask(this, "line_get", null, 8000).j, "calls")) if (l.optBoolean("answered")) lines.add(l);
    }
    private static boolean told(JSONObject o) { synchronized (offers) { return offers.add(o.optString("id")); } }

    /** When to set off, as the server has it now: the drive is longer, the cab is somewhere else, or the office gave them a job meanwhile */
    private void times(JSONObject h) {
        if (h.optJSONArray("remind_mins") != null && h.optJSONArray("remind_mins").length() == 0) return;   // they switched all their reminders off
        Map<String, Integer> drive = new HashMap<>(); for (JSONObject l : Away.items(h, "leave")) if (!l.isNull("drive")) drive.put(l.optString("id"), l.optInt("drive"));
        Map<String, Long> pickup = new HashMap<>(); JSONArray have = Alarms.list(this);
        for (int i = 0; i < have.length(); i++) { JSONObject a = have.optJSONObject(i); if ("job".equals(a.optString("kind"))) pickup.put(a.optString("id"), a.optLong("pickup")); }
        Set<String> firm = new HashSet<>();
        for (JSONObject j : Away.items(h, "jobs")) if ("allocated".equals(j.optString("status")) && Away.text(j, "on_way_at").isEmpty() && Away.text(j, "arrived_at").isEmpty() && Away.text(j, "pob_at").isEmpty()) { firm.add(j.optString("id")); pickup.put(j.optString("id"), Away.time(Away.text(j, "pickup_at"))); }
        for (Map.Entry<String, Long> p : pickup.entrySet()) {
            Integer d = drive.get(p.getKey()); if (d == null && !firm.contains(p.getKey()) || p.getValue() < System.currentTimeMillis()) continue;
            JSONObject a = Away.leave(p.getKey(), p.getValue(), d == null ? -1 : d); boolean same = false;
            for (int i = 0; i < have.length(); i++) { JSONObject o = have.optJSONObject(i); same |= o.optString("id").equals(p.getKey()) && o.optLong("pickup") == p.getValue() && (o.optInt("n") > 0 || o.optInt("held") > 0 || d == null || o.optLong("at") == a.optLong("at")); }
            if (!same) Alarms.put(this, a);
        }
    }

    /** A job from General Dispatcher: the cab goes on moving on the passenger's page, and it says when they're going to be late (its 285) */
    private void look(JSONObject l, JSONObject at) throws org.json.JSONException {
        String gd = Away.config(this).optString("gd"); if (gd.isEmpty() || l.optBoolean("over")) return;
        boolean now = l.optBoolean("now"); if (!now && l.has("now") && looked != 0 && SystemClock.elapsedRealtime() - l.optLong("asked") < MINUTE) return;
        JSONObject b = new JSONObject().put("line", l.optString("line")).put("action", "look"); if (now && at != null) b.put("lat", at.getDouble("lat")).put("lng", at.getDouble("lng"));
        Away.Answer a = Away.post(gd, null, b, 6000); l.put("asked", SystemClock.elapsedRealtime()); if (a.status == 404) l.put("over", true);
        JSONObject j = a.j.optJSONObject("job"); if (a.status != 200 || j == null) return;
        boolean waiting = "allocated".equals(j.optString("status")); long pickup = Away.time(Away.text(j, "pickup_at"));
        l.put("now", waiting ? j.optBoolean("on_way") || pickup == 0 || pickup - System.currentTimeMillis() <= SOON : "arrived".equals(j.optString("status")) || "on_board".equals(j.optString("status")));
        JSONObject x = waiting ? j.optJSONObject("late") : null; if (x == null) return;
        synchronized (late) { Integer was = late.get(l.optString("id")); if (was != null && was >= x.optInt("n")) return; late.put(l.optString("id"), x.optInt("n")); }
        Alarms.now(this, "late-" + l.optString("id"), "Running " + x.optInt("mins") + " min late", "You should be there about " + Away.clock(Away.time(Away.text(x, "at"))) + ". Open TaxiDesk to keep the job or give it back", 2);
    }

    /** From the page: the driver is ON or not, or it's there after all */
    static void tell(Context c, boolean on) {
        if (on == running) return;
        Intent i = new Intent(c, AwayService.class);
        if (!on) { c.stopService(i); return; }
        try { c.startService(i); } catch (IllegalStateException e) { Log.i("CabAway", "not from the background"); }   // the next time the app is on the screen
    }

    @Override
    public void onDestroy() {
        running = false; lm.removeUpdates(got); if (awake.isHeld()) awake.release(); thread.quitSafely(); super.onDestroy();
    }
}
