# TaxiDesk Driver for Android

The driver web app (`web/driver-app.html`) in a real Android app, made with Capacitor. It opens the live driver page,
so most changes reach drivers without a new APK. What the app adds:

- Location keeps going to the office map while the driver is ON, also with the screen locked or in Waze/Google Maps
  (a foreground service with a "TaxiDesk: you're ON" notice; `@capacitor-community/background-geolocation`).
- New job notifications when the app isn't on screen, and calls that Android doesn't slow down in the background.
- The passenger translator's voice (`@capacitor-community/text-to-speech`) and microphone.
- Sign-in with the same driver link as the web app: tap it and choose "Open in the app" (`taxidesk://driver?k=...`),
  or paste it into the app.

- A passenger's call wakes the screen and opens the app on it, also over the lock screen, until the call is over (`CabScreenPlugin.java`). The app
  has to be running with the driver ON. Android 14 and later can switch this off for an app: Settings > Apps > Special app access > Full screen
  notifications. In a browser the phone's alert is all there is: a tap on it opens the call, after unlocking.
- **An alarm with the app closed** (`CabAwayPlugin.java`, `Alarms.java`, `web/driver-away.js`). The page tells the app when to set off for each booked job, and the app
  sets Android's own alarm clock. That needs no signal and no running app, works on DND, and is set again after a restart. It rings at the alarm volume for a minute, up
  to three times, until Stop or the app is opened. First it asks the server if the job is still theirs; with no answer it rings. No address is shown.
- **Closed while ON** (`AwayService.java`): swiped away, the app goes on sending the location every minute, and sounds the alarm for a new job offer, or a General
  Dispatcher job running late (its 285). Every 10 seconds it also looks for what lasts only seconds (`Live.java`): a General Dispatcher offer, with Accept and Decline, and
  a passenger's call, with Answer and Decline. Accept is sent at once, before the device is unlocked. Answer opens the page, which has the voice, so a device with a PIN
  has to be unlocked first. It stops ringing when the offer or the call has gone. It tells the server it can ring only while alerts are allowed, and not for calls while
  the driver is on the phone. Its words have no address when somebody may be in the cab. New inbox jobs sound the alarm too. It's started while the app is on the screen, so the "all
  the time" location permission isn't needed. After a restart, an alert asks the driver to open the app, as Android won't let it start by itself.
- Nothing works after *Force stop* in Android's settings, until the app is opened again. Some makes also stop apps to save battery: Settings > Alarm in the app has a
  button for that, and one to try the alarm.
- For the Play Store the exact alarm permission has to change: see `AndroidManifest.xml`.
- On a tablet it opens full screen, and the screen stays on while the driver is ON or BUSY (`CabScreenPlugin.java`).

Built by GitHub Actions (`.github/workflows/android-app.yml`); download link for drivers:
https://github.com/bcuproject/cabdesk/releases/download/android-app/TaxiDesk-Driver.apk

To build by hand: Node 24, JDK 21 and the Android SDK, then `npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.
iPhone can be added later with `npx cap add ios` (needs an Apple developer account and a Mac or a macOS GitHub runner).
