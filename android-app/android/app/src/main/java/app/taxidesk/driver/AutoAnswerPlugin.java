package app.taxidesk.driver;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The driver app's switch for AutoAnswerService (Me tab > Answer WhatsApp calls for me).
 *   status()       → { on, allowed, last }: switched on here, allowed in Android's Accessibility settings, the last call
 *   set({on})      → switch it on or off here
 *   state({free})  → can the driver take a call now? The page says so every 15 seconds; after 3 minutes without, no
 *   openAccess()   → Android's Accessibility settings
 *   openAppInfo()  → this app's info page ("Allow restricted settings" is there, for apps not from the Play Store)
 */
@CapacitorPlugin(name = "AutoAnswer")
public class AutoAnswerPlugin extends Plugin {

    private SharedPreferences prefs() { return getContext().getSharedPreferences(AutoAnswerService.PREFS, Context.MODE_PRIVATE); }

    private boolean allowed() {
        String on = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (on == null) return false;
        ComponentName me = new ComponentName(getContext(), AutoAnswerService.class);
        for (String s : on.split(":")) if (me.equals(ComponentName.unflattenFromString(s))) return true;
        return false;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", prefs().getBoolean("on", false));
        r.put("allowed", allowed());
        r.put("last", prefs().getString("last", ""));
        call.resolve(r);
    }

    @PluginMethod
    public void set(PluginCall call) {
        prefs().edit().putBoolean("on", Boolean.TRUE.equals(call.getBoolean("on", false))).apply();
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        prefs().edit().putBoolean("free", Boolean.TRUE.equals(call.getBoolean("free", false))).putLong("saidAt", System.currentTimeMillis()).apply();
        call.resolve();
    }

    @PluginMethod
    public void openAccess(PluginCall call) { open(call, new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }

    @PluginMethod
    public void openAppInfo(PluginCall call) {
        open(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
    }

    private void open(PluginCall call, Intent i) {
        try {
            getContext().startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open Android's settings. Open them yourself: Settings > Accessibility > TaxiDesk Driver.");
        }
    }
}
