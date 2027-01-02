package app.taxidesk.driver;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/** What the app needs to ask CabDesk's server by itself, with the page closed: the page leaves it here (CabAwayPlugin.set) { on, url, key, body: the sign-in, gd }. In this app's private storage, as the sign-in already is. */
final class Away {

    private static final int OPEN = 0x4F50454E;
    private Away() {}

    static JSONObject config(Context c) { try { return new JSONObject(Alarms.prefs(c).getString("config", "{}")); } catch (Exception e) { return new JSONObject(); } }
    static boolean on(Context c) { return config(c).optBoolean("on"); }
    static void keep(Context c, JSONObject o) { Alarms.prefs(c).edit().putString("config", o.toString()).commit(); }
    static void off(Context c) { try { keep(c, config(c).put("on", false)); } catch (Exception e) { Log.w("CabAway", "off"); } }

    static final class Answer { int status; JSONObject j = new JSONObject(); }

    static Answer post(String url, String key, JSONObject body, int wait) {
        Answer a = new Answer(); HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(url).openConnection(); h.setConnectTimeout(wait); h.setReadTimeout(wait); h.setRequestMethod("POST"); h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json"); if (key != null) h.setRequestProperty("apikey", key);
            h.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8)); a.status = h.getResponseCode();
            try (InputStream in = a.status < 400 ? h.getInputStream() : h.getErrorStream()) {
                ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192]; for (int n; in != null && (n = in.read(b)) > 0; ) o.write(b, 0, n);
                a.j = new JSONObject(o.toString("UTF-8"));
            }
        } catch (Exception e) { Log.i("CabAway", "no answer: " + e.getClass().getSimpleName()); }   // never the address or the sign-in
        finally { if (h != null) h.disconnect(); }
        return a;
    }

    static Answer ask(Context c, String action, JSONObject more, int wait) {
        JSONObject f = config(c), b = new JSONObject();
        try {
            for (JSONObject from : new JSONObject[] { f.optJSONObject("body"), more }) { JSONArray n = from == null ? null : from.names(); for (int i = 0; n != null && i < n.length(); i++) b.put(n.getString(i), from.get(n.getString(i))); }
            b.put("action", action);
        } catch (Exception e) { return new Answer(); }
        return f.optString("url").isEmpty() ? new Answer() : post(f.optString("url"), f.optString("key"), b, wait);
    }

    /** Each firm's page for this driver: one with a firm's link, or several with a TaxiCode. Null: no answer */
    static List<JSONObject> homes(Answer a) {
        if (a.status != 200) return null;
        List<JSONObject> out = new ArrayList<>(); JSONArray f = a.j.optJSONArray("firms");
        if (f == null) { if (!a.j.has("status")) return null; out.add(a.j); return out; }
        for (int i = 0; i < f.length(); i++) { JSONObject h = f.optJSONObject(i) == null ? null : f.optJSONObject(i).optJSONObject("home"); if (h == null) return null; out.add(h); }   // one firm's didn't come: say nothing about what has gone
        return out;
    }
    static List<JSONObject> items(JSONObject o, String name) {
        List<JSONObject> out = new ArrayList<>(); JSONArray a = o == null ? null : o.optJSONArray(name);
        for (int i = 0; a != null && i < a.length(); i++) if (a.optJSONObject(i) != null) out.add(a.optJSONObject(i));
        return out;
    }
    /** optString says "null" for a null */
    static String text(JSONObject o, String k) { return o == null || o.isNull(k) ? "" : o.optString(k); }

    /** The jobs they haven't set off for */
    static Set<String> ids(List<JSONObject> homes) {
        Set<String> s = new HashSet<>();
        for (JSONObject h : homes) {
            for (JSONObject j : items(h, "jobs")) if ("allocated".equals(j.optString("status")) && text(j, "on_way_at").isEmpty() && text(j, "arrived_at").isEmpty() && text(j, "pob_at").isEmpty()) s.add(j.optString("id"));
            JSONArray l = h.optJSONObject("lines") == null ? null : h.optJSONObject("lines").optJSONArray("calls"); for (int i = 0; l != null && i < l.length(); i++) s.add(l.optString(i));
        }
        return s;
    }
    /** For an alarm that's due. Null: no answer, or nobody is signed in */
    static Set<String> mine(Context c) { List<JSONObject> h = homes(ask(c, "home", null, 3500)); return h == null ? null : ids(h); }

    static long time(String iso) { try { return OffsetDateTime.parse(iso.replace(' ', 'T')).toInstant().toEpochMilli(); } catch (Exception e) { try { return Instant.parse(iso).toEpochMilli(); } catch (Exception x) { return 0; } } }
    /** "9.05pm", London time, as the page writes it */
    static String clock(long t) { SimpleDateFormat f = new SimpleDateFormat("h.mma", Locale.UK); f.setTimeZone(TimeZone.getTimeZone("Europe/London")); return f.format(new Date(t)).toLowerCase(Locale.UK); }

    /** "Today ", or "Sat 9 Jan, " */
    static String day(long t) {
        SimpleDateFormat f = new SimpleDateFormat("EEE d MMM", Locale.UK); f.setTimeZone(TimeZone.getTimeZone("Europe/London"));
        return f.format(new Date(t)).equals(f.format(new Date())) ? "Today " : f.format(new Date(t)) + ", ";
    }

    /** The same as the page makes (web/driver-away.js). drive: minutes, or -1 */
    static JSONObject leave(String id, long pickup, int drive) {
        boolean far = drive >= 0 && drive + 10 > 30;
        return Alarms.entry("job", id, pickup, pickup - Math.max(30, drive < 0 ? 0 : drive + 10) * 60_000L, (far ? "Time to set off: job at " : "Job at ") + clock(pickup), drive < 0 ? "Open TaxiDesk to see it" : "About " + drive + " min drive", 3);
    }

    /** They were ON, and only they can start it again */
    static void openMe(Context c) {
        NotificationManager n = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        n.createNotificationChannel(new NotificationChannel("stopped", "TaxiDesk has stopped", NotificationManager.IMPORTANCE_HIGH));
        n.notify(OPEN, new NotificationCompat.Builder(c, "stopped").setSmallIcon(R.mipmap.ic_launcher).setContentTitle("TaxiDesk isn't running").setContentText("You were ON. Tap to open it and go on getting jobs.").setContentIntent(Alarms.open(c)).setAutoCancel(true).build());
    }
    static void opened(Context c) { ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(OPEN); }
}
