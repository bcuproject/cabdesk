package app.taxidesk.driver;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.Locale;

/**
 * Two people, two microphones, two speakers, for the passenger screen (web/driver-app.html).
 * The driver wears a Bluetooth headset (or uses a Bluetooth car kit) paired with the tablet; the passenger uses the
 * tablet's own microphone, or a USB microphone if one is plugged in, and hears the tablet's speaker.
 *
 *   status()                 → { bluetooth: "Jabra Talk 25" | null, passengerMic: "USB mic" | "Tablet mic" }
 *   micFor({who})            → who "driver": the next recording comes from the Bluetooth headset (if there is one);
 *                              who "passenger": from the tablet or USB microphone. Answers { route: "bluetooth" | "tablet" }
 *   say({text, lang, to})    → reads text out loud: to "driver" in the Bluetooth headset (or the speaker if there's none),
 *                              to "cab" on the tablet's own speaker, even when the headset is connected. Resolves when finished.
 *   stop()                   → stops speaking and lets go of the headset.
 *
 * Android 12 and later choose the device with setCommunicationDevice; older ones turn Bluetooth SCO on and off.
 */
@CapacitorPlugin(name = "CabAudio")
public class CabAudioPlugin extends Plugin {

    private AudioManager am;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private MediaPlayer player;
    private PluginCall speaking;
    private final Handler main = new Handler(Looper.getMainLooper());
    private int n = 0;

    @Override
    public void load() {
        am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        tts = new TextToSpeech(getContext(), (status) -> ttsReady = status == TextToSpeech.SUCCESS);
    }

    private AudioDeviceInfo find(int flag, int... types) {
        for (AudioDeviceInfo d : am.getDevices(flag)) for (int t : types) if (d.getType() == t) return d;
        return null;
    }

    private AudioDeviceInfo bluetoothMic() {
        if (Build.VERSION.SDK_INT >= 31) {
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices())
                if (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || d.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET) return d;
            return null;
        }
        return find(AudioManager.GET_DEVICES_ALL, AudioDeviceInfo.TYPE_BLUETOOTH_SCO);   // a paired headset with its call profile on
    }

    private AudioDeviceInfo usbMic() {
        return Build.VERSION.SDK_INT >= 26
            ? find(AudioManager.GET_DEVICES_INPUTS, AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADSET)
            : null;
    }

    private static String name(AudioDeviceInfo d) {
        CharSequence s = d == null ? null : d.getProductName();
        return s == null || s.length() == 0 ? null : s.toString();
    }

    @PluginMethod
    public void status(PluginCall call) {
        AudioDeviceInfo bt = bluetoothMic(), usb = usbMic();
        JSObject r = new JSObject();
        r.put("bluetooth", bt == null ? null : (name(bt) == null ? "Bluetooth headset" : name(bt)));
        r.put("passengerMic", usb == null ? "Tablet mic" : (name(usb) == null ? "Plugged-in mic" : name(usb)));
        call.resolve(r);
    }

    /** Headset on: the Bluetooth headset is the microphone (and, while on, the earpiece). */
    private boolean headsetOn() {
        AudioDeviceInfo bt = bluetoothMic();
        if (bt == null) return false;
        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        if (Build.VERSION.SDK_INT >= 31) return am.setCommunicationDevice(bt);
        am.startBluetoothSco();
        am.setBluetoothScoOn(true);
        return true;
    }

    /** Headset off: back to the tablet's own (or a plugged-in) microphone and speaker. */
    private void headsetOff() {
        if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
        else if (am.isBluetoothScoOn()) { am.setBluetoothScoOn(false); am.stopBluetoothSco(); }
        am.setMode(AudioManager.MODE_NORMAL);
    }

    @PluginMethod
    public void micFor(PluginCall call) {
        boolean driver = "driver".equals(call.getString("who"));
        boolean bt = driver && headsetOn();
        if (!bt) headsetOff();
        JSObject r = new JSObject();
        r.put("route", bt ? "bluetooth" : "tablet");
        // the headset's microphone takes a moment to connect
        main.postDelayed(() -> call.resolve(r), bt ? 700 : 0);
    }

    @PluginMethod
    public void say(PluginCall call) {
        String text = call.getString("text", ""), lang = call.getString("lang", "en-GB");
        boolean toDriver = "driver".equals(call.getString("to"));
        if (!ttsReady || text.isEmpty()) { call.reject("Voice not ready"); return; }
        finish();
        speaking = call;
        int r = tts.setLanguage(Locale.forLanguageTag(lang));
        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) tts.setLanguage(Locale.forLanguageTag(lang.split("-")[0]));
        File f = new File(getContext().getCacheDir(), "cabaudio-" + (n++ % 4) + ".wav");
        String id = f.getName() + System.nanoTime();
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String u) {}
            @Override public void onDone(String u) { if (u.equals(id)) main.post(() -> play(call, f, toDriver)); }
            @Override public void onError(String u) { if (u.equals(id)) main.post(() -> done(call, false)); }
        });
        if (tts.synthesizeToFile(text, new Bundle(), f, id) != TextToSpeech.SUCCESS) done(call, false);
    }

    private void play(PluginCall call, File f, boolean toDriver) {
        if (speaking != call) return;
        try {
            boolean bt = toDriver && headsetOn();
            if (!bt) headsetOff();
            MediaPlayer p = new MediaPlayer();
            p.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(bt ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            p.setDataSource(f.getAbsolutePath());
            if (!bt && Build.VERSION.SDK_INT >= 28) {   // the cab's speaker, even if the headset also plays music
                AudioDeviceInfo spk = find(AudioManager.GET_DEVICES_OUTPUTS, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
                if (spk != null) p.setPreferredDevice(spk);
            }
            p.setOnCompletionListener((m) -> done(call, true));
            p.setOnErrorListener((m, w, e) -> { done(call, false); return true; });
            p.prepare();
            player = p;
            // the headset's earpiece takes a moment to connect, or the first words are lost
            main.postDelayed(() -> { if (player == p) p.start(); }, bt ? 600 : 0);
        } catch (Exception e) {
            done(call, false);
        }
    }

    private void done(PluginCall call, boolean ok) {
        if (player != null) { try { player.release(); } catch (Exception ignored) {} player = null; }
        headsetOff();
        if (speaking == call) speaking = null;
        if (ok) call.resolve(); else call.reject("Couldn't read it out");
    }

    /** Stops whatever is being said (its call resolves) and lets go of the headset. */
    private void finish() {
        tts.stop();
        if (player != null) { try { player.stop(); player.release(); } catch (Exception ignored) {} player = null; }
        if (speaking != null) { PluginCall c = speaking; speaking = null; c.resolve(); }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        finish();
        headsetOff();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        headsetOff();
    }
}
