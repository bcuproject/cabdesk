package app.taxidesk.driver;

import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.EdgeToEdge;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CabAudioPlugin.class);   // driver's Bluetooth headset and the passenger's mic (passenger screen)
        registerPlugin(CabScreenPlugin.class);   // keeps the screen on while the page asks for it
        registerPlugin(CabAwayPlugin.class);   // the alarm, and what goes on with the app closed
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** A tablet shows only the app, with no Android bars. A swipe from the edge brings them back for a moment. Android shows them again after some things
        (the keyboard, another window), so this is done each time the app is in front. Phones keep their bars. */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus || getResources().getConfiguration().smallestScreenWidthDp < 500) return;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (CabAudioPlugin.onKey(event)) return true;   // the passenger's Bluetooth button (passenger screen)
        return super.dispatchKeyEvent(event);
    }
}
