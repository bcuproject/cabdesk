package app.taxidesk.driver;

import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CabAudioPlugin.class);   // driver's Bluetooth headset and the passenger's mic (passenger screen)
        registerPlugin(AutoAnswerPlugin.class);   // answering WhatsApp calls (Me tab)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (CabAudioPlugin.onKey(event)) return true;   // the passenger's Bluetooth button (passenger screen)
        return super.dispatchKeyEvent(event);
    }
}
