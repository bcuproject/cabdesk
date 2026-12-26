# TaxiDesk Driver for Android

The driver web app (`web/driver-app.html`) in a real Android app, made with Capacitor. It opens the live driver page,
so most changes reach drivers without a new APK. What the app adds:

- Location keeps going to the office map while the driver is ON, also with the screen locked or in Waze/Google Maps
  (a foreground service with a "TaxiDesk: you're ON" notice; `@capacitor-community/background-geolocation`).
- New job notifications when the app isn't on screen, and calls that Android doesn't slow down in the background.
- The passenger translator's voice (`@capacitor-community/text-to-speech`) and microphone.
- Sign-in with the same driver link as the web app: tap it and choose "Open in the app" (`taxidesk://driver?k=...`),
  or paste it into the app.

- On a tablet it opens full screen, and the screen stays on while the driver is ON or BUSY (`CabScreenPlugin.java`).

Built by GitHub Actions (`.github/workflows/android-app.yml`); download link for drivers:
https://github.com/bcuproject/cabdesk/releases/download/android-app/TaxiDesk-Driver.apk

To build by hand: Node 24, JDK 21 and the Android SDK, then `npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.
iPhone can be added later with `npx cap add ios` (needs an Apple developer account and a Mac or a macOS GitHub runner).
