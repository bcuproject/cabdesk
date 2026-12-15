# TaxiDesk Translator for Android tablets

The passenger screen on its own, for a tablet mounted in the back of the cab facing the passenger: the tour guide
(London's famous sights read out as you pass them) and the translator (passenger and driver hold a button and speak),
all in the passenger's language. It is the same page as the driver app (`web/driver-app.html`), opened with
`?app=translator`, which signs in as the driver and goes straight to the passenger screen: no jobs, no alerts, and it
doesn't send the tablet's location to the office (the driver's phone does that).

- Landscape only, made for tablets (10 inch or bigger).
- The driver's Bluetooth headset and a USB-C passenger mic work through the `CabAudio` plugin (`CabAudioPlugin.java`,
  the same as the driver app's).
- Sign in once with the driver's TaxiCode, or open the driver's link as `taxidesk-translator://driver?k=...`.

Built by GitHub Actions (`.github/workflows/translator-app.yml`), signed with the same key as the driver app; download:
https://github.com/bcuproject/cabdesk/releases/download/translator-app/TaxiDesk-Translator.apk

To build by hand: Node 24, JDK 21 and the Android SDK, then `npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.
