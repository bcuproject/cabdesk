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
import android.media.AudioManager;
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
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * While the driver is ON this runs beside the page, and takes over when the page has gone: the app was swiped away, or Android stopped its page. Then it
 * sends where the cab is every minute, and sounds the alarm (Alarms) for a new job offer and for a booking that is going to be late.
 * Every 10 seconds it asks whether anything is waiting that lasts only seconds: a job offer from General Dispatcher, or a passenger's call (Live). As the open page
 * does, it says it can ring, so they're sent here: but not when alerts are switched off, or for calls while the driver is on the phone. It never answers by itself.
 *
 * It's started while the app is on the screen, so Android lets it go on using the location with the app closed, without the "all the time" permission.
 * If Android ends it, it can't come back by itself, so an alert asks the driver to open the app.
 */
public class AwayService extends Service {

    static final long QUIET = 150_000;   // the page says it's there every 30 seconds or so; off the screen Android may let it only once a minute
    private static final long TICK = 20_000, CLOSED = 10_000, RINGING = 2_000, MINUTE = 58_000, SOON = 45 * 60_000L;
    private static final int NOTE = 28351;   // the location plugin's own number, so that there's one "you're ON" alert, not two. Android keeps it up while either of them runs
    private static final String CHANNEL = "com.equimaps.capacitor_background_geolocation";

    static volatile long beat = 0;         // when the page last said it's there
    static volatile boolean running = false, gone = false;     // gone: the page has closed
    static final Set<String> offers = new HashSet<>();   // the offers they've been told about
    static final Set<String> inbox = new HashSet<>();   // and the jobs waiting in the inbox: the id, or "now " and the id for one to take now (driver-inbox.js)
    static final Map<String, Integer> late = new HashMap<>();   // the same, for late bookings: id and n

    private HandlerThread thread; private Handler work; private LocationManager lm; private PowerManager.WakeLock awake;
    private Location fix; private long fixAt = 0, sent = 0, looked = 0, boxed = 0; private boolean away = false;
    private final List<JSONObject> lines = new ArrayList<>();      // { id, line } of the jobs under way or coming, asked for with the sign-in and never kept
    private Set<String> rung = new HashSet<>();   // the inbox jobs the alarm was for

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
            if (closed != away) { away = closed; looked = 0; sent = 0; boxed = 0; lines.clear(); Live.clear(this); front(closed); listen(closed); }
            if (closed) check();
        } catch (RuntimeException e) { Log.w("CabAway", "turn: " + e.getClass().getSimpleName()); }
        finally { work.removeCallbacksAndMessages(null); work.postDelayed(this::turn, !away ? TICK : Live.up() != null ? RINGING : CLOSED); }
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
            ringing();
            if (looked == 0 || t - looked >= CLOSED - 500) { looked = t; home(at); }
            for (JSONObject l : lines) look(l, at);
        } catch (org.json.JSONException e) { Log.w("CabAway", "check"); }
    }

    private boolean onPhone() { return ((AudioManager) getSystemService(Context.AUDIO_SERVICE)).getMode() != AudioManager.MODE_NORMAL; }

    private void home(JSONObject at) throws org.json.JSONException {
        boolean can = Alarms.allowed(this), phone = onPhone(); JSONObject up = Live.up(), here = new JSONObject();
        if (can) here.put("dispatch", true); if (can && at != null) here.put("can_ring", !phone && (up == null || "offer".equals(up.optString("what"))));   // without these for 70 seconds, the server takes the app to be closed
        Away.Answer a = Away.ask(this, "home", here, 8000);
        if (a.status == 401) { Away.off(this); Alarms.clear(this); stopSelf(); return; }   // signed out
        List<JSONObject> homes = Away.homes(a); if (homes == null) return;
        boolean on = false, line = false; Set<String> ids = Away.ids(homes);
        for (JSONObject h : homes) {
            on |= !"off today".equals(h.optString("status")); JSONObject ls = h.optJSONObject("lines"); line |= ls != null && ls.optJSONArray("calls") != null && ls.optJSONArray("calls").length() > 0;
            for (JSONObject j : Away.items(h, "jobs")) on |= under(j);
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
        calls(homes, can && !phone, at); if (can && !phone) offers(homes, at); inbox(homes);
    }

    private static boolean under(JSONObject j) { return "allocated".equals(j.optString("status")) && !(Away.text(j, "on_way_at") + Away.text(j, "arrived_at") + Away.text(j, "pob_at")).isEmpty(); }
    /** On a job, so a passenger may be in the cab and see the screen */
    private boolean onJob(List<JSONObject> homes) {
        for (JSONObject l : lines) if (l.optBoolean("now")) return true;
        for (JSONObject h : homes) {
            for (JSONObject j : Away.items(h, "jobs")) if (under(j)) return true;
            JSONObject t = h.optJSONObject("lines") == null ? null : h.optJSONObject("lines").optJSONObject("trip"); if (t != null && Away.time(Away.text(t, "until")) > System.currentTimeMillis()) return true;
        }
        return false;
    }
    /** They tapped Busy themselves: the page tells them of no offers then (OFFERS.on) */
    private boolean busy(List<JSONObject> homes) { boolean b = false; for (JSONObject h : homes) b |= h.optBoolean("busy"); return b && !onJob(homes); }

    private static JSONObject live(String what, String id, String line, String title, String body, String yes, String no, long left) throws org.json.JSONException {
        return new JSONObject().put("what", what).put("id", id).put("line", line).put("title", title).put("body", body).put("yes", yes).put("no", no).put("until", System.currentTimeMillis() + left);
    }

    /** Passengers ringing, and the jobs that came from a call or an offer */
    private void calls(List<JSONObject> homes, boolean can, JSONObject at) throws org.json.JSONException {
        Set<String> ids = new HashSet<>(); boolean fresh = false;
        for (JSONObject h : homes) { JSONObject ls = h.optJSONObject("lines"); JSONArray c = ls == null ? null : ls.optJSONArray("calls"); for (int i = 0; c != null && i < c.length(); i++) ids.add(c.optString(i)); }
        Set<String> have = new HashSet<>(); lines.removeIf((l) -> !ids.contains(l.optString("id"))); for (JSONObject l : lines) have.add(l.optString("id"));
        for (String id : ids) fresh |= !have.contains(id);
        if (fresh) for (JSONObject l : Away.items(Away.ask(this, "line_get", null, 8000).j, "calls")) {
            String id = l.optString("id"); if (have.contains(id)) continue;
            if (l.optBoolean("answered")) { lines.add(l); continue; }
            if (!can || Live.known(id) || Live.up() != null) continue;
            Away.Answer a = gd(l, "look", at); JSONObject c = a.j.optJSONObject("call"), j = a.j.optJSONObject("job"); String st = Away.text(c, "status");
            if (a.status == 404 || !st.isEmpty() && !"ringing".equals(st)) { Live.dealt(id); continue; }
            if (c == null) continue;   // no signal: again at the next look
            boolean hide = onJob(homes) || c.optBoolean("follow_on"); JSONObject back = c.optJSONObject("back");
            String far = !c.isNull("mins") && c.optInt("mins") > 0 ? c.optInt("mins") + " min away" : !c.isNull("km") ? String.format(Locale.UK, "%.1f miles away", c.optDouble("km") / 1.609344) : "";
            String title = back != null ? "Existing customer calling back" : c.optBoolean("follow_on") ? "Follow-on job calling" : "Passenger calling";
            String body = back != null ? "You have their trip already: job " + back.optString("ref") : hide ? "Answer, and it's yours to do next"
                : "Pick up: " + first(Away.text(j, "pickup"), Away.text(c, "place"), "Ask them") + (far.isEmpty() ? "" : "\n" + far) + (j != null ? "\nAnswer, and this job is yours" : c.optBoolean("several") ? "\nThe first driver to answer gets it" : "");
            Live.show(this, live("call", id, l.optString("line"), title, body, "Answer", "Decline", 60_000));
        }
        if (!can) return;
        for (JSONObject h : homes) for (String k : new String[] { "callacab", "dispatch" }) {   // ringing from the "Call a cab" page, or the passenger of a job from its tracking page
            JSONObject r = h.optJSONObject(k) == null ? null : h.optJSONObject(k).optJSONObject("ring"); if (r == null || Live.known(r.optString("id"))) continue;
            boolean job = r.optBoolean("job"); Live.show(this, live("ring", r.optString("id"), "", job ? "Your passenger is calling" : "Passenger calling", job && !Away.text(r, "ref").isEmpty() ? "Job " + Away.text(r, "ref") : "Agree the ride and the price with them", "Answer", "Decline", Math.max(5, r.optLong("left", 45)) * 1000));
        }
    }
    private static String first(String... all) { for (String s : all) if (!s.isEmpty()) return s; return ""; }

    private Away.Answer gd(JSONObject l, String action, JSONObject at) throws org.json.JSONException {
        JSONObject b = new JSONObject().put("line", l.optString("line")).put("action", action); if (at != null) b.put("lat", at.getDouble("lat")).put("lng", at.getDouble("lng"));
        String url = Away.config(this).optString("gd"); return url.isEmpty() ? new Away.Answer() : Away.post(url, null, b, 5000);
    }

    /** Job offers from General Dispatcher: seconds to answer, so Accept is on the alarm, and their time starts when it sounds */
    private void offers(List<JSONObject> homes, JSONObject at) throws org.json.JSONException {
        boolean fresh = false;
        for (JSONObject h : homes) { JSONObject d = h.optJSONObject("dispatch"); JSONArray w = d == null || !d.optBoolean("on") || "off today".equals(h.optString("status")) ? null : d.optJSONArray("waiting"); for (int i = 0; w != null && i < w.length(); i++) fresh |= !Live.known(w.optString(i)); }
        if (!fresh || Live.up() != null || busy(homes)) return;
        for (JSONObject o : Away.items(Away.ask(this, "offer_get", null, 5000).j, "offers")) {
            String id = o.optString("id"); if (Live.known(id)) continue;
            Away.Answer a = gd(o, "look", at); JSONObject f = a.j.optJSONObject("offer"), j = a.j.optJSONObject("job"); String st = Away.text(f, "status");
            if ("accepted".equals(st) && j != null) { Live.dealt(id); Live.ours(this, id, j); Alarms.now(this, "given-" + id, "You have a new job", "Open TaxiDesk to see it", 3); continue; }   // the desk gave it to them
            if (a.status == 404 || !st.isEmpty() && !"waiting".equals(st) && !"priced".equals(st)) { Live.dealt(id); continue; }
            if (!"waiting".equals(st) || j == null) continue;
            String job = Away.text(o, "firm") + "|" + Away.text(j, "ref"); int pence = j.isNull("price_pence") ? -1 : j.optInt("price_pence", -1);
            if (Live.refused(job, pence)) { Live.dealt(id); gd(o, "decline", null); Away.ask(this, "line_set", new JSONObject().put("id", id).put("to", "over"), 5000); continue; }
            boolean follow = f.optBoolean("follow_on"), on = onJob(homes), hide = follow || on, street = j.optBoolean("street"), accept = !hide && !street, unheard = f.has("started") && !f.optBoolean("started");   // a passenger at the cab: which fare is chosen in the app
            long at_ = Away.time(Away.text(j, "pickup_at")); String when = j.optBoolean("asap") || at_ == 0 ? "As soon as possible" : at_ - System.currentTimeMillis() < 5 * 60_000 ? "Now" : Away.day(at_) + Away.clock(at_);
            String title = follow ? "Next job offer" : hide ? "New job offer" : (j.optBoolean("favourite") ? "Your own customer: " : "New job offer: ") + ("fixed".equals(j.optString("price_kind")) && pence > 0 ? String.format(Locale.UK, "£%.2f", pence / 100.0) : street ? "a passenger at your cab" : "on the meter");
            String body = hide ? "Open TaxiDesk to see it" : when + "\nPick up: " + Away.text(j, "pickup") + "\nGoing to: " + first(Away.text(j, "dropoff"), "Ask the passenger");
            JSONObject x = live("offer", id, o.optString("line"), title, body, accept ? "Accept" : "Open TaxiDesk", "Decline", unheard ? 120_000 : Math.max(5, f.optLong("left", 30)) * 1000).put("accept", accept).put("job", job).put("pence", pence);
            if (Live.show(this, x) && unheard) gd(o, "heard", null);   // nothing will read it out. From here General Dispatcher says when it's over
            return;
        }
    }

    /** Is it still there to answer? It stops when it isn't */
    private void ringing() throws org.json.JSONException {
        JSONObject x = Live.up(); if (x == null) return; String id = x.optString("id"), what = x.optString("what"), missed = "offer".equals(what) ? "You missed a job offer" : "Missed a passenger's call";
        if (System.currentTimeMillis() > x.optLong("until")) { Live.over(this, id, missed); return; }
        if ("ring".equals(what)) { Away.Answer a = Away.ask(this, "ring", null, 5000); if (a.status == 200 && (a.j.optJSONObject("ring") == null || !id.equals(a.j.optJSONObject("ring").optString("id")))) Live.over(this, id, missed); return; }
        Away.Answer a = gd(x, "look", null); String st = Away.text(a.j.optJSONObject("offer".equals(what) ? "offer" : "call"), "status");
        if (a.status == 404 || !st.isEmpty() && !st.equals("offer".equals(what) ? "waiting" : "ringing")) Live.over(this, id, "expired".equals(st) || "missed".equals(st) ? missed : null);
    }

    /** Jobs anyone may take, or name a price for (driver-inbox.js). One alarm for what's new, and it stops when those have gone */
    private void inbox(List<JSONObject> homes) throws org.json.JSONException {
        long t = SystemClock.elapsedRealtime(); if (boxed != 0 && t - boxed < TICK - 1000) return; boxed = t;
        boolean aboard = onJob(homes), known = true; if (busy(homes)) return; int take = 0, price = 0; Set<String> there = new HashSet<>(), fresh = new HashSet<>();
        for (JSONObject h : homes) {
            JSONObject d = h.optJSONObject("dispatch"); String line = d == null || !d.optBoolean("on") ? "" : Away.text(d, "inbox"); if (line.isEmpty() || "off today".equals(h.optString("status"))) continue;
            Away.Answer a = gd(new JSONObject().put("line", line), "inbox", null); if (a.status != 200) { known &= a.status == 404; continue; }
            for (JSONObject j : Away.items(a.j, "jobs")) {
                boolean asks = "driver_offers".equals(j.optString("price_kind")); long at = Away.time(Away.text(j, "pickup_at")), now = System.currentTimeMillis();
                if (!Away.text(d, "inbox_why").isEmpty() || !Away.text(j, "why").isEmpty() || j.optBoolean("held") || j.optBoolean("quiet") || asks && !j.isNull("my")) continue;
                if (!asks && !j.optBoolean("favourite") && !(at - now < SOON && at - Away.time(Away.text(j, "booked_at")) < SOON)) continue;
                String key = (asks ? "" : "now ") + j.optString("id"); there.add(key); if (!asks && aboard) continue;
                synchronized (inbox) { if (inbox.add(key)) { fresh.add(key); if (asks) price++; else take++; } }
            }
        }
        if (!fresh.isEmpty()) { rung = fresh; Alarms.now(this, "inbox", take > 1 ? take + " new jobs in your inbox" : take > 0 ? "New job in your inbox" : price > 1 ? price + " new jobs for a quote" : "New job: send your quote", take > 0 ? "The first to take it gets it. Open TaxiDesk" : "Open TaxiDesk to send your price", 1); }
        else if (known && !rung.isEmpty()) { rung.retainAll(there); if (rung.isEmpty()) Alarms.drop(this, "inbox"); }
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
        if (now && SystemClock.elapsedRealtime() - l.optLong("asked") < TICK - 1000) return;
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
        running = false; Live.clear(this); lm.removeUpdates(got); if (awake.isHeld()) awake.release(); thread.quitSafely(); super.onDestroy();
    }
}
