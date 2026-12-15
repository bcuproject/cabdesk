package app.taxidesk.driver;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CabAudioPlugin.class);   // driver's Bluetooth headset and the passenger's mic (passenger screen)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
