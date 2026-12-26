package app.taxidesk.driver;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.telephony.TelephonyManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * For the 999 screen that comes up with an SOS (web/driver-999.js). It never rings anyone and has no permission to.
 *
 *   status() → { calls: can this device make phone calls at all, sim: "ready" | "none" | "unsure" }
 *   keypad() → opens the phone's own keypad with 999 typed in; the driver presses call there. Answers { opened }.
 */
@CapacitorPlugin(name = "CabPhone")
public class CabPhonePlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
        JSObject o = new JSObject();
        o.put("calls", tm != null && tm.getPhoneType() != TelephonyManager.PHONE_TYPE_NONE && tm.isVoiceCapable());
        o.put("sim", tm == null ? "none" : sim(tm));
        call.resolve(o);
    }

    // "none" only when every slot says it's empty: a SIM that's locked or still starting up may yet work
    private static String sim(TelephonyManager tm) {
        int slots = Math.max(1, Build.VERSION.SDK_INT >= 30 ? tm.getActiveModemCount() : tm.getPhoneCount());
        boolean empty = true;
        for (int i = 0; i < slots; i++) {
            int s = tm.getSimState(i);
            if (s == TelephonyManager.SIM_STATE_READY) return "ready";
            if (s != TelephonyManager.SIM_STATE_ABSENT) empty = false;
        }
        return empty ? "none" : "unsure";
    }

    @PluginMethod
    public void keypad(PluginCall call) {
        boolean opened = true;
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:999")));   // DIAL shows the keypad; it can't start the call
        } catch (ActivityNotFoundException | SecurityException e) {
            opened = false;
        }
        JSObject o = new JSObject();
        o.put("opened", opened);
        call.resolve(o);
    }
}
