package app.taxidesk.driver;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What rings only for seconds while the app is closed, with its answer on it: a job offer from General Dispatcher, a passenger's call, or the passenger of a job
 * ringing. AwayService finds them, and stops them when they're over. One at a time. It sounds and shows as the alarm does (Alarms.java).
 *
 * Accept and Decline are sent from here at once. A call needs the page, for the voice: Answer opens it, and the page asks which call was answered (wished).
 *
 * One of them: { what: "offer" | "call" | "ring", id, line, firm, job, pence, title, body, yes: the button's words, accept: it's answered from here, no, until }
 */
final class Live {

    static final String NO = "app.taxidesk.driver.LIVE_NO", GONE = "app.taxidesk.driver.LIVE_SWIPED", YES = "liveYes";
    private static final int NOTE = 0x4C495645;
    private static JSONObject up; private static String wish; private static long wishAt;
    private static final Set<String> dealt = new HashSet<>();   // answered, over, or they don't want to hear it
    private static final Map<String, Integer> nos = new HashMap<>();   // jobs they've said no to, and the price then, or -1: offered again they aren't told, as in the page (driver-offers.js)

    private Live() {}

    private static NotificationManager notes(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }
    static synchronized JSONObject up() { return up; }
    static synchronized boolean known(String id) { return dealt.contains(id) || up != null && up.optString("id").equals(id); }
    static synchronized void dealt(String id) { dealt.add(id); }
    static synchronized void refused(Map<String, Integer> all) { nos.clear(); nos.putAll(all); }
    static synchronized boolean refused(String job, int pence) { Integer was = nos.get(job); return was != null && !(was >= 0 && pence > was); }

    static synchronized boolean show(Context c, JSONObject x) {
        if (up != null || dealt.contains(x.optString("id"))) return false;
        up = x; Alarms.channels(c); String id = x.optString("id"), title = x.optString("title"), body = x.optString("body");
        int f = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent full = PendingIntent.getActivity(c, 6, new Intent(c, AlarmActivity.class).putExtra("live", id).putExtra("what", x.optString("what")).putExtra("title", title).putExtra("body", body).putExtra("yes", x.optString("yes")).putExtra("no", x.optString("no")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION), f),
            yes = PendingIntent.getActivity(c, 7, new Intent(c, MainActivity.class).putExtra(YES, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), f),
            no = PendingIntent.getBroadcast(c, 8, new Intent(c, AwayReceiver.class).setAction(NO).putExtra("id", id).addFlags(Intent.FLAG_RECEIVER_FOREGROUND), f),
            swiped = PendingIntent.getBroadcast(c, 9, new Intent(c, AwayReceiver.class).setAction(GONE).putExtra("id", id), f);
        Notification n = new NotificationCompat.Builder(c, Alarms.CHANNEL).setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title).setContentText(body).setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setCategory("offer".equals(x.optString("what")) ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setGroup("live").setOngoing(true).setTimeoutAfter(Math.max(5000, x.optLong("until") - System.currentTimeMillis() + 5000)).setContentIntent(Alarms.open(c)).setDeleteIntent(swiped).setFullScreenIntent(full, true)
            .addAction(0, x.optString("no"), no).addAction(0, x.optString("yes"), yes).build();
        n.flags |= Notification.FLAG_INSISTENT;
        notes(c).cancel(NOTE); notes(c).notify(NOTE, n); return true;
    }

    private static void hush(Context c, String id) { notes(c).cancel(NOTE); AlarmActivity.over(id); }

    /** It has gone: taken, run out, rung off. missed: what to leave on the device, or null */
    static synchronized void over(Context c, String id, String missed) {
        if (up == null || !up.optString("id").equals(id)) return;
        up = null; dealt.add(id); hush(c, id); if (missed != null) Alarms.note(c, missed, "Tap to open TaxiDesk");
    }

    /** The app is on the screen, or nobody is ON any more. What's still ringing isn't dealt with: the page rings it itself */
    static synchronized void clear(Context c) { if (up == null) return; String id = up.optString("id"); up = null; hush(c, id); }

    /** The call they tapped Answer on, for the page: once, and not long after */
    static synchronized JSONObject wished() {
        JSONObject o = new JSONObject(); try { if (wish != null && System.currentTimeMillis() - wishAt < 60_000) o = new JSONObject(wish); } catch (JSONException e) { Log.w("CabAway", "wish"); }
        wish = null; return o;
    }

    /** They've answered. then: the words for the driver, "" when the app says the rest, once it's known. False: it isn't there any more */
    static boolean answer(Context c, String id, boolean yes, Consumer<String> then) {
        JSONObject x;
        synchronized (Live.class) {
            x = up; if (x == null || !x.optString("id").equals(id)) return false;
            up = null; notes(c).cancel(NOTE);
            if (yes && !x.optBoolean("accept")) {
                if (!"offer".equals(x.optString("what"))) { dealt.add(id); wish = "{\"" + x.optString("what") + "\":\"" + id + "\"}"; wishAt = System.currentTimeMillis(); }
                then.accept(""); return true;
            }
            dealt.add(id); if (!yes && "offer".equals(x.optString("what")) && !x.optString("job").isEmpty()) nos.put(x.optString("job"), x.optInt("pence", -1));
        }
        new Thread(() -> { String said; try { said = send(c, x, yes); } catch (JSONException | InterruptedException e) { said = "That didn't go through. Open TaxiDesk"; } then.accept(said); }).start();
        return true;
    }

    /** Both are safe to send twice, so with no reply it's sent again */
    private static String send(Context c, JSONObject x, boolean yes) throws JSONException, InterruptedException {
        boolean offer = "offer".equals(x.optString("what")); String gd = Away.config(c).optString("gd"); Away.Answer a = new Away.Answer();
        for (int i = 0; i < 5; i++) {
            if (i > 0) Thread.sleep(1500);
            a = "ring".equals(x.optString("what")) ? Away.ask(c, "ring_reply", new JSONObject().put("id", x.optString("id")).put("do", "decline"), 8000)
                : Away.post(gd, null, new JSONObject().put("line", x.optString("line")).put("action", yes ? "accept" : offer ? "decline" : "end"), 8000);
            if (a.status > 0 && a.status < 500) break;
        }
        if (!yes) { if (offer) Away.ask(c, "line_set", new JSONObject().put("id", x.optString("id")).put("to", "over"), 8000); return "Declined"; }
        JSONObject o = a.j.optJSONObject("offer");
        if (a.status == 200 && o != null && "accepted".equals(o.optString("status"))) { ours(c, x.optString("id"), a.j.optJSONObject("job")); return "The job is yours"; }
        if (a.status == 409 && !Away.text(a.j, "error").isEmpty()) return Away.text(a.j, "error");
        return a.status == 200 || a.status == 404 || a.status == 409 ? "Sorry, that job has gone" : "That didn't go through. Open TaxiDesk";
    }

    /** CabDesk is told it's theirs now, as the page does (driver-line.js), so it's on their list even if the page doesn't open. One for later leaves them free until 45 minutes before */
    static void ours(Context c, String id, JSONObject job) throws JSONException {
        long due = Away.time(Away.text(job, "pickup_at")) - 45 * 60_000L; JSONObject b = new JSONObject().put("id", id).put("to", "answered");
        if (due > System.currentTimeMillis()) b.put("due", java.time.Instant.ofEpochMilli(due).toString());
        Away.ask(c, "line_set", b, 8000);
    }
}
