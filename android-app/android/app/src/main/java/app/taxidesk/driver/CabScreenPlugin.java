package app.taxidesk.driver;

import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * awake({on}) keeps the screen from switching itself off while the app is in front (web/driver-screen.js says when). A page inside an
 * app can't ask for that itself, as it can in Chrome.
 */
@CapacitorPlugin(name = "CabScreen")
public class CabScreenPlugin extends Plugin {

    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }
}
