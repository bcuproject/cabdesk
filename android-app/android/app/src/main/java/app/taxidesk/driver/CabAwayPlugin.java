package app.taxidesk.driver;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * For when the app is closed (web/driver-away.js). The alarm is Alarms.java, and what goes on while the driver is ON is AwayService.java.
 *
 *   set({ on, url, key, body, gd, jobs, keep, offers, late })  the page is here, and this is how things stand. jobs: [{ id, pickup, at, title, body }], the alarms to set
 *   now({ id, title, body })    sound the alarm now: the page is off the screen and it's time to set off
 *   off()                       the app is being closed for good: nothing goes on but the alarms of booked jobs
 *   clear()                     nobody is signed in
 *   tryIt({ secs })             a pretend alarm
 *   status()                    { alerts, exact, full, battery }, each true when Android allows it
 *   fix({ what })               opens Android's page for that one
 */
@CapacitorPlugin(name = "CabAway")
public class CabAwayPlugin extends Plugin {

    private static volatile boolean resumed = false;
    /** On the screen, and its page is running */
    static boolean onScreen() { return resumed && System.currentTimeMillis() - AwayService.beat < 45_000; }

    @Override public void load() { AwayService.gone = false; Alarms.channels(getContext()); Alarms.next(getContext(), Alarms.list(getContext())); }
    @Override protected void handleOnResume() { super.handleOnResume(); resumed = true; Alarms.stop(getContext()); Away.opened(getContext()); }
    @Override protected void handleOnPause() { resumed = false; super.handleOnPause(); }
    @Override protected void handleOnDestroy() { resumed = false; AwayService.gone = true; super.handleOnDestroy(); }

    private static Set<String> set(JSONArray a) { Set<String> s = new HashSet<>(); for (int i = 0; a != null && i < a.length(); i++) s.add(a.optString(i)); return s; }

    @PluginMethod
    public void set(PluginCall call) {
        Context c = getContext(); JSObject d = call.getData(); boolean on = d.optBoolean("on"); AwayService.beat = System.currentTimeMillis(); AwayService.gone = false;
        try {
            JSONObject f = new JSONObject(); for (String k : new String[] { "on", "url", "key", "body", "gd" }) if (d.has(k)) f.put(k, d.get(k));
            if (!f.toString().equals(Away.config(c).toString())) Away.keep(c, f);
            JSONArray jobs = d.optJSONArray("jobs"); if (jobs == null) jobs = new JSArray();
            for (int i = 0; i < jobs.length(); i++) jobs.getJSONObject(i).put("kind", "job").put("max", 3);
            Alarms.jobs(c, jobs, set(d.optJSONArray("keep")));
        } catch (JSONException e) { call.reject("Bad list"); return; }
        synchronized (AwayService.offers) { AwayService.offers.clear(); AwayService.offers.addAll(set(d.optJSONArray("offers"))); }
        synchronized (AwayService.late) { AwayService.late.clear(); JSONObject l = d.optJSONObject("late"); if (l != null) for (Iterator<String> k = l.keys(); k.hasNext(); ) { String id = k.next(); AwayService.late.put(id, l.optInt(id)); } }
        boolean placed = c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!on || resumed && placed) AwayService.tell(c, on);   // Android only lets the app on the screen start it
        call.resolve(new JSObject().put("running", AwayService.running));
    }

    @PluginMethod
    public void now(PluginCall call) { Alarms.now(getContext(), call.getString("id", "now"), call.getString("title", "TaxiDesk"), call.getString("body", ""), 3); call.resolve(); }

    @PluginMethod
    public void off(PluginCall call) { Away.off(getContext()); AwayService.tell(getContext(), false); call.resolve(); }

    @PluginMethod
    public void clear(PluginCall call) { Away.keep(getContext(), new JSONObject()); AwayService.tell(getContext(), false); Alarms.clear(getContext()); call.resolve(); }

    @PluginMethod
    public void tryIt(PluginCall call) {
        long t = System.currentTimeMillis(), at = t + 1000L * call.getInt("secs", 30);
        Alarms.put(getContext(), Alarms.entry("try", "try", t, at, "This is a test alarm", "It works with TaxiDesk closed", 1)); call.resolve();
    }

    private PowerManager power() { return (PowerManager) getContext().getSystemService(Context.POWER_SERVICE); }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        call.resolve(new JSObject().put("alerts", Alarms.allowed(c))
            .put("exact", Build.VERSION.SDK_INT < 31 || ((AlarmManager) c.getSystemService(Context.ALARM_SERVICE)).canScheduleExactAlarms())
            .put("full", Build.VERSION.SDK_INT < 34 || ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).canUseFullScreenIntent())
            .put("battery", power().isIgnoringBatteryOptimizations(c.getPackageName())));
    }

    @PluginMethod
    public void fix(PluginCall call) {
        String what = call.getString("what", ""), pkg = getContext().getPackageName(); Uri app = Uri.parse("package:" + pkg);
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
        if ("battery".equals(what)) i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app);
        else if ("exact".equals(what) && Build.VERSION.SDK_INT >= 31) i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app);
        else if ("full".equals(what) && Build.VERSION.SDK_INT >= 34) i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, app);
        try { getActivity().startActivity(i); }
        catch (RuntimeException e) { getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)); }   // this device hasn't got that page
        call.resolve();
    }
}
