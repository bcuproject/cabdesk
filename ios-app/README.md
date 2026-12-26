# TaxiDesk Driver for iPhone

The driver web app (`web/driver-app.html`) in a real iPhone app, made with Capacitor like the Android one (`android-app/`). It opens
the live driver page, so most changes reach drivers without a new version of the app.

**Not on any phone yet.** Apple only lets an app onto an iPhone when it's signed by an Apple Developer account. Until there is one,
GitHub builds the app and checks it on a simulated iPhone, and that's as far as it goes.

- Location goes on while the driver is ON, also with another app on screen (`@capacitor-community/background-geolocation`). iOS shows
  its own location sign while it does. That is also what keeps the app awake to look for jobs.
- An alert, with a sound, for a new job while another app is on screen. If the app is OFF or swiped away nothing runs, so nothing alerts:
  that needs Apple's push service, which comes with the account.
- Sign-in with the same driver link as Android: `taxidesk://driver?k=...`.
- Not here, unlike Android: `CabAudio` (the driver's headset and the passenger's speaker kept apart, and translating with no signal).
  The page notices and does without.

## Building

`.github/workflows/ios-app.yml` runs on GitHub's Macs, free for a public repository. It builds for a real iPhone without signing, then
puts the branch's `web/` pages in the app and runs `ios/App/AppUITests` on a simulated iPhone against `test/server.mjs`, a stand-in for
CabDesk's server with one made-up driver. The pictures are under the run's Artifacts.

After changing `package.json`, run `npm install && npx cap sync ios` (Node 24; Windows and Linux are fine) and commit
`ios/App/CapApp-SPM/Package.swift`.

## When there's an Apple account

1. Make the app `app.taxidesk.driver` in App Store Connect, with an API key, and put the key in GitHub Secrets.
2. Add signing and an upload to TestFlight to the workflow.
3. Add push alerts (Apple's push service, in `_shared/push.ts` beside web push), and turn on *Time Sensitive Notifications*, or an
   iPhone in Driving Focus may hold job alerts back.
