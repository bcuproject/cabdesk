package app.taxidesk.driver;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Two people, two microphones, two speakers, for the passenger screen (web/driver-app.html).
 * The driver wears a Bluetooth headset (or uses a Bluetooth car kit) paired with the tablet; the passenger uses the
 * tablet's own microphone, or a USB microphone if one is plugged in, and hears the tablet's speaker.
 *
 *   status()                 → { bluetooth: "Jabra Talk 25" | null, passengerMic: "USB mic" | "Tablet mic",
 *                                passengerSpeaker: "PowerConf S330" | "Tablet speaker" }
 *   micFor({who})            → who "driver": the next recording comes from the Bluetooth headset (if there is one);
 *                              who "passenger": from the tablet or USB microphone. Answers { route: "bluetooth" | "tablet" }
 *   say({text, lang, to})    → reads text out loud: to "driver" in the Bluetooth headset (or the speaker if there's none),
 *                              to "cab" on the passenger's side: a USB speakerphone or speaker, or a wired one, else the
 *                              tablet's own speaker, even when the headset is connected. Resolves when finished.
 *   stop()                   → stops speaking and lets go of the headset.
 *
 * Offline backup (no signal): the phone's own speech recognition and Google's on-device translation (ML Kit).
 *   prepare({langs})         → downloads the translation packs for these languages (about 30 MB each, once) while
 *                              there is signal. Answers { ready: ["fr", …] }.
 *   listen({lang})           → listens with the on-device speech recogniser; resolves { text } when they stop or
 *                              endListen() is called (text is "" if nothing was caught).
 *   endListen()              → stops listening (listen then resolves with what was heard).
 *   translate({text, from, to}) → on-device translation ("fr" → "en"); rejects if that pack isn't downloaded.
 *
 *   keys({on})               → while on, a Bluetooth button by the passenger's seat (a camera shutter remote or any
 *                              small Bluetooth button) is theirs to talk with: its presses come to the page as "key"
 *                              events {down, key, device} instead of changing the volume. The tablet's own buttons and
 *                              the driver's headset buttons (call and media keys) are left alone.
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
    private static CabAudioPlugin self;
    private volatile boolean keysOn = false;

    @PluginMethod
    public void keys(PluginCall call) {
        keysOn = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** From MainActivity.dispatchKeyEvent: true when the press was the passenger's button (and is used up here). */
    public static boolean onKey(KeyEvent e) {
        CabAudioPlugin p = self;
        if (p == null || !p.keysOn) return false;
        InputDevice d = e.getDevice();
        if (d == null || d.isVirtual()) return false;
        boolean external = Build.VERSION.SDK_INT >= 29 ? d.isExternal() : d.getVendorId() != 0;
        if (!external) return false;                      // the tablet's own volume and power buttons
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_MEDIA_PLAY || k == KeyEvent.KEYCODE_MEDIA_PAUSE || k == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            || k == KeyEvent.KEYCODE_MEDIA_NEXT || k == KeyEvent.KEYCODE_MEDIA_PREVIOUS || k == KeyEvent.KEYCODE_MEDIA_STOP
            || k == KeyEvent.KEYCODE_MUTE || k == KeyEvent.KEYCODE_HEADSETHOOK || k == KeyEvent.KEYCODE_CALL
            || k == KeyEvent.KEYCODE_ENDCALL || k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_HOME
            || k == KeyEvent.KEYCODE_POWER || k == KeyEvent.KEYCODE_APP_SWITCH) return false;   // the driver's headset, and Android's own keys
        int a = e.getAction();
        if ((a == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) || a == KeyEvent.ACTION_UP) {
            JSObject o = new JSObject();
            o.put("down", a == KeyEvent.ACTION_DOWN);
            o.put("key", KeyEvent.keyCodeToString(k));
            o.put("device", d.getName());
            p.notifyListeners("key", o);
        }
        return true;
    }

    @Override
    public void load() {
        self = this;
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

    /** The passenger's speaker: a USB speakerphone or speaker, or a wired one, before the tablet's own. */
    private AudioDeviceInfo cabSpeaker() {
        AudioDeviceInfo d = Build.VERSION.SDK_INT >= 26
            ? find(AudioManager.GET_DEVICES_OUTPUTS, AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET)
            : find(AudioManager.GET_DEVICES_OUTPUTS, AudioDeviceInfo.TYPE_USB_DEVICE);
        if (d == null) d = find(AudioManager.GET_DEVICES_OUTPUTS, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_AUX_LINE);
        return d != null ? d : find(AudioManager.GET_DEVICES_OUTPUTS, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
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
        r.put("offline", true);   // this app has the offline backup (listen, translate, prepare)
        AudioDeviceInfo spk = cabSpeaker();
        r.put("passengerSpeaker", spk == null || spk.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? "Tablet speaker" : (name(spk) == null ? "Plugged-in speaker" : name(spk)));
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

    /** Passenger talking: their USB speakerphone or mic if one is plugged in, else the tablet's own mic. On Android 12
     *  and later this is said outright, or Android could pick the driver's Bluetooth headset for the call-style recording. */
    private void passengerOn() {
        if (Build.VERSION.SDK_INT < 31) { headsetOff(); return; }
        AudioDeviceInfo pick = null;
        for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_WIRED_HEADSET) { pick = d; break; }
            if (t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER && pick == null) pick = d;
        }
        if (pick == null) { headsetOff(); return; }
        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        am.setCommunicationDevice(pick);
    }

    @PluginMethod
    public void micFor(PluginCall call) {
        boolean driver = "driver".equals(call.getString("who"));
        boolean bt = driver && headsetOn();
        if (!bt) passengerOn();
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
            if (!bt && Build.VERSION.SDK_INT >= 28) {   // the passenger's speaker (USB or wired, else the tablet's), never the driver's headset
                AudioDeviceInfo spk = cabSpeaker();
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

    // ---------- offline backup ----------
    private SpeechRecognizer sr;
    private PluginCall hearing;
    private String partial = "";

    private static String mlLang(String tag) {
        String l = tag == null ? "" : tag.toLowerCase(Locale.ROOT).split("-")[0];
        return TranslateLanguage.fromLanguageTag(l);   // null when ML Kit hasn't got it
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        JSArray langs = call.getArray("langs", new JSArray());
        new Thread(() -> {
            JSArray ready = new JSArray();
            DownloadConditions any = new DownloadConditions.Builder().build();
            try {
                List<String> list = langs.toList();
                for (String tag : list) {
                    String l = mlLang(tag);
                    if (l == null) continue;
                    if (l.equals(TranslateLanguage.ENGLISH)) { ready.put(l); continue; }
                    Translator tr = Translation.getClient(new TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH).setTargetLanguage(l).build());
                    try { Tasks.await(tr.downloadModelIfNeeded(any)); ready.put(l); } catch (Exception ignored) {} finally { tr.close(); }
                }
            } catch (Exception ignored) {}
            JSObject r = new JSObject(); r.put("ready", ready); call.resolve(r);
        }).start();
    }

    @PluginMethod
    public void translate(PluginCall call) {
        String text = call.getString("text", ""), from = mlLang(call.getString("from")), to = mlLang(call.getString("to"));
        if (text.isEmpty() || from == null || to == null) { call.reject("Language not available offline"); return; }
        if (from.equals(to)) { JSObject r = new JSObject(); r.put("text", text); call.resolve(r); return; }
        Translator tr = Translation.getClient(new TranslatorOptions.Builder().setSourceLanguage(from).setTargetLanguage(to).build());
        // only packs already on the tablet: no signal to download one now
        tr.downloadModelIfNeeded(new DownloadConditions.Builder().build())
            .continueWithTask((t) -> tr.translate(text))
            .addOnSuccessListener((out) -> { JSObject r = new JSObject(); r.put("text", out); call.resolve(r); tr.close(); })
            .addOnFailureListener((e) -> { call.reject("Offline translation isn't ready for this language"); tr.close(); });
    }

    @PluginMethod
    public void listen(PluginCall call) {
        String lang = call.getString("lang", "en-GB");
        main.post(() -> {
            if (hearing != null) { JSObject r = new JSObject(); r.put("text", partial); hearing.resolve(r); hearing = null; }
            if (sr != null) { try { sr.destroy(); } catch (Exception ignored) {} sr = null; }
            Context c = getContext();
            boolean onDevice = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(c);
            if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(c)) { call.reject("No speech recognition on this tablet"); return; }
            sr = onDevice ? SpeechRecognizer.createOnDeviceSpeechRecognizer(c) : SpeechRecognizer.createSpeechRecognizer(c);
            hearing = call; partial = "";
            sr.setRecognitionListener(new RecognitionListener() {
                private void end(String text) {
                    if (hearing != call) return;
                    hearing = null;
                    JSObject r = new JSObject(); r.put("text", text == null ? "" : text); call.resolve(r);
                }
                private String best(Bundle b) {
                    ArrayList<String> m = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    return m == null || m.isEmpty() ? "" : m.get(0);
                }
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onError(int e) { end(partial); }
                @Override public void onResults(Bundle b) { String t = best(b); end(t.isEmpty() ? partial : t); }
                @Override public void onPartialResults(Bundle b) { String t = best(b); if (!t.isEmpty()) partial = t; }
                @Override public void onEvent(int t, Bundle b) {}
            });
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
            try { sr.startListening(i); } catch (Exception e) { hearing = null; call.reject("Couldn't start listening"); }
        });
    }

    @PluginMethod
    public void endListen(PluginCall call) {
        main.post(() -> { if (sr != null) try { sr.stopListening(); } catch (Exception ignored) {} call.resolve(); });
    }

    @Override
    protected void handleOnDestroy() {
        if (sr != null) try { sr.destroy(); } catch (Exception ignored) {}
        if (tts != null) tts.shutdown();
        headsetOff();
    }
}
