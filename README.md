# TaxiDesk

Dispatch for black-cab firms, built for many companies on one system: enquiries and quotes, group bookings
over several cabs, matching drivers to each job by their cab and checks, WhatsApp job offers with
Accept and Decline, VIP privacy, account clients with a login, invoices and money owed.

- **Database:** Supabase project `cabdesk` (London). Every table has the company on each row, and access rules
  limit each login to its own company. Links between rows include the company in the foreign key, so a job
  can't point at another firm's driver or client. `supabase/tests/isolation.sql` proves it with two firms.
- **WhatsApp:** one webhook for every firm's number, built on
  [whatsapp-kit](https://github.com/bcuproject/whatsapp-kit). Each event goes only to the firm that owns the
  number it arrived on, and replies are checked against that firm and the driver's phone before anything changes.
  Each firm's token is kept in Supabase Vault and can't be read back through the app.
- **Web app:** plain HTML and JavaScript in `web/`, published to GitHub Pages.

## Pages

| Page | Who | What |
|---|---|---|
| `index.html` | Office staff | Jobs and allocation, regular bookings, enquiries and quotes, clients, money owed, live map, reports, drivers and pay statements, driver rota (working hours, holidays, school runs), driver profiles, WhatsApp log, settings (tariff, auto-offer) |
| `index.html` | Account clients | Their trips, quotes and balance, and a form to ask for a trip (when invited by the firm) |
| `book.html?c=<firm>` | Anyone | The firm's quote request form; after sending, it becomes the customer's own page (`&q=<code>`) |
| `pay.html?c=<firm>&q=<code>` | That customer | DEMO payment for their booking (no money moves) |
| `admin.html` | Platform admin only | Standalone admin panel with its own sign-in (separate from the office app): overview of every firm, everyone who has signed up, and Block / Unblock (enforced by the database, migration 028); New trial firm makes a firm and a sign-up link for the customer, with Extend and Mark as paying (migration 033); Map shows every firm's live drivers, coloured and filterable by firm (migration 035) |
| `translate-test.html` | Platform admin only | Translator test: OpenAI's live translator (`gpt-realtime-translate`, `_shared/live_translate.ts`) beside the cab's own on the same microphone. Uses the admin panel's sign-in and the `OPENAI_API_KEY` function secret, which never leaves the server. Stops after 3 minutes or 30 seconds of quiet. Not linked from any driver or passenger page |
| `index.html?trial=<link>` | A new firm on a free trial | Shows the trial, then the customer makes their login and becomes the firm's owner. When the trial ends the firm is suspended like a blocked firm until it is extended or marked as paying |
| `cab.html#<sticker>` | Passengers | The TaxiCode cab sticker (migrations 069 and 105): see who should be driving, talk to them in their own language, send where they're going, save the driver as a favourite, rate the ride, ask to book them again (the driver says yes or no in their Diary), send them a private message (106) |
| `driver-app.html` (Diary, Me) | TaxiCode drivers | **Find cover** (migration 091): the drivers someone shares work with are asked at once to take a booking they can't do, and the first yes gets it, with the passenger's name and number only then. *Can't do it* on a passenger's request does this by itself (switch in Me). See below |
| `driver-app.html` (Pay, job cards) | Drivers | **Request payment** (migration 110, `driver-paylink.js`): a link to SumUp's own page for a price the driver and passenger have agreed. It goes into the passenger's WhatsApp chat on a General Dispatcher job, and anyone else scans a code or is sent it. The money goes straight to the driver's SumUp. A driver who used *Log in with SumUp* adds a key from their own SumUp account once, and the app asks them for it. That stops being needed if SumUp approves its `payments` permission: add it to `SUMUP_SCOPES`, then each driver logs in again. Never fall back to a TaxiDesk or BCU SumUp account |
| `driver-app.html` (Pay) | Drivers | **Tips** (091): £1, £2 or £5 on top of the fare, or *Solo asks* lets the SumUp Solo ask the passenger. `card_payments.amount_pence` is the fare alone and `tip_pence` the tip |
| `driver-app.html` (Pay, *Set up your card machine*) | Drivers | **SumUp Solo setup** (`driver-solo.js`): log in with SumUp, pair the Solo with the code it shows, then check it's on and take a £1 test. Fares go to the driver's own SumUp account. `SUMUP_CLIENT_SECRET` is needed for the login; `SUMUP_AFFILIATE_KEY` and `SUMUP_APP_ID` are optional. `node supabase/tests/solo_setup.mjs` |
| `driver-app.html` | Drivers | **Taps** (`driver-touch.js`): buttons light as the finger lands and pulse while they wait for the signal, and ON / BUSY / DND lights at once. The page isn't drawn again under a finger, so Accept can't land on a job that has just come in, and overlapping taps on the keypads all count. A soft click goes with each tap (`driver-tap.js`, switch in Me), but not over a call, the radio, a voice, the translator or an SOS. `node supabase/tests/touch.mjs` |
| `driver-app.html` | Drivers | **Airport arrivals** (`driver-airport.js`, on the Ranks tab): what lands at Birmingham and the London airports in the next 11 hours, by the hour and terminal, and a look-up for any one flight, without a job for it. One list is saved and shared by every driver (`_shared/flight_board.ts`, migration 112) and looked up again only when a driver is looking and it's old. It has its own allowance, so booked pickups keep theirs: secrets `FLIGHT_BOARD_MONTH` (units a month, 2 a look-up; 120 if not set, for the free plan) and `FLIGHT_BOARD_MIN` (minutes before a list is old; 60). On AeroDataBox's Pro plan (5,000 units) try 3000 and 20. |
| `driver-app.html` on a phone or tablet | Drivers | **Typing** (`driver-typing.js`): a form moves to the top and scrolls inside the part of the screen above the keyboard, with Save always in sight. A box outside a form is scrolled clear of it. Where a full screen browser doesn't say how tall the keyboard is, it's taken as just over half the screen. Test: `supabase/tests/typing.mjs`. |
| `driver-app.html` on an Android tablet or phone | Drivers | **Exit** (`driver-exit.js`): in the top bar on a tablet, at the bottom of Me on a phone. In the Android app, *Go to the home screen* leaves it running and still ON, and *Close TaxiDesk* puts the driver on DND and then closes it. It warns when a job is under way or an SOS is on, or when there's no signal to tell the office. In a browser it comes out of full screen; a browser may not let a page close itself, and then it says what to do. `node supabase/tests/exit_app.mjs` |
| `driver-app.html` in the Android app (Me > Settings > Alarm) | Drivers | **Alarm with the app closed** (`driver-away.js`): it's time to set off for a booked job, a new offer or inbox job, a passenger's call, or a job running late, like an alarm clock, with Accept or Answer on it. Needs the APK that has it; older ones, browsers and iPhones go on as before. See `android-app/README.md`. `node supabase/tests/away.mjs`, and on a simulated tablet `android-app/test/closed.mjs` |
| `driver-app.html` (Jobs) | Drivers | **New jobs, Quotes, My jobs, My customers, History**: each job is in one place only. On a tablet, New jobs is one list: offers with their time running, then those nobody has taken, with My way as a button. Quotes has the jobs they name a price for, the office's and passengers', and what they've quoted. A job the dispatcher was given by another company says "From" and its name (General Dispatcher's 260). Each is a low coloured block (`driver-quote.js`), blue until it's quoted for and then green, and its Quote button opens the keypad (`driver-keypad.js`) with the price, the details and Not for me. One for within 45 minutes brings Quotes to the front, unless there's an offer or a job to take. My customers is the driver's own customers (`driver-customers.js`). History (`driver-past.js`, `_shared/history.ts`) has their finished bookings, about a month at a time: the office's, their own, and General Dispatcher's straight from there (its migration 213; left out until then). No passenger's name, and nothing about where for a VIP job. While TaxiCode keeps the diary, their own bookings show without addresses. Phones have Jobs and Quotes at the top, and My customers and History as buttons under the jobs. `node supabase/tests/jobs_tab.mjs` |
| `driver-app.html` on a tablet | Drivers | **Icons along the top of the panels** (`driver-panel.js`): each menu button opens a panel with a row of captioned icons, one page each, so a card payment fits on one screen. Phones and the old look keep the long pages. `node supabase/tests/panel_icons.mjs` checks them at 8 and 10 inches |
| `driver-app.html`, office screen | Drivers, offices | **Pass on an office job** (092): offered only to the drivers in someone's TaxiCode club who also work for that office, first yes gets it, and the office and the passenger's tracking link change to the new driver at once. If nobody can, it stays with the driver, who can give it back to the office. Not in the last 15 minutes, after Arrived or once paid by card. Rules: `supabase/tests/pass_office_jobs.sql` |
| `callacab.html?k=<link>` | Customers | **callacab** (migration 077): the firm's nearest free drivers to ring directly, from the private link they get by texting CALLACAB |
| `receipt.html#r=<link>` / `#i=<link>` | Passengers and account customers | A TaxiCode driver's receipt, or a company's monthly invoice (migration 071), printable |
| `driver-app.html` (Map 🔥, Ranks) | Drivers | **Where's busy** heat map (migration 074, `_shared/news.ts` `demandNear`): glows where trains are arriving in the next 30 minutes (more for cancelled or late ones; London termini plus stations near the driver), at Tube, Elizabeth line, Overground and DLR stations on lines that are down, and where events are finishing (Skiddle key). Each spot shows how many other cabs are within about half a mile (the driver's own firms' cabs and TaxiCode drivers who share their location, numbers only), and the list sorts spots by busy, cabs already there and distance |
| `driver-app.html` (Me) and `admin.html` (Perks) | TaxiCode drivers / platform admin | **Member perks** (migration 074): partner deals on insurance, replacement cabs, tyres, servicing and fuel, added and edited by the platform admin. Platform-wide like the TaxiCode register, so no company on these rows; firms can't read or change them. Until real deals are agreed only offers ticked **Sample** are listed, and drivers see them as samples with nothing to claim |
| `driver-app.html` (Map, Jobs) | Drivers | **A job offer fits the screen** (`offerFit`): the fare, the seconds left, when, every address and any help needed show without scrolling, with Decline and Accept clear of them. On a short screen the card is drawn tighter a step at a time, and a long building's name is cut before its street or postcode. `node supabase/tests/offer_card.mjs` checks 12 screens |
| `driver-app.html` (Me) | Drivers | **New jobs read out loud** (`driver-read.js`): the device's own voice, on unless switched off in Me. It waits for calls, the walkie-talkie, the radio, an SOS and the sat-nav, never says a passenger's name or number, and with a passenger on board or while BUSY leaves out the addresses and the pay |
| `driver-app.html` (Break) | Drivers | **Break** (`driver-break.js`) fills the whole screen with nothing about jobs on it, only an End break button, and a choice of **Watch** (YouTube, only while the cab is parked) or **Quiz**. Offers and the radio go on as sound only (the video is turned down for the radio, and paused for a call); another driver's SOS closes Break. Everything is sized to the window and never scrolls. The quiz is the London Knowledge Challenge from blackcabunite.co.uk (`driver-quiz.js`): ten questions a day from midday London time, copied for 2027 into `web/quiz`, so changes on that site don't arrive here by themselves and 2028 starts the same year again. The advert space (`ADVERTS` in `driver-break.js`, pictures in `web/adverts`) is on Break's menu and beside the videos; adverts take turns, 20 seconds each, and an empty list takes the space away. The ones there now are examples with made-up firms, marked "Example · not real". The owner chose that knowing YouTube's Developer Policies (III.G.1.d) restrict selling adverts on a screen with its videos. `node supabase/tests/break.mjs` checks nine screen sizes |
| `driver-app.html` (Me) | Drivers | **Break reminders** (`driver-rest.js`): after about 2 hours of driving without 15 minutes stopped (Highway Code rule 91), and after 10 hours ON. On unless switched off in Me, on that device. It only shows and speaks when the cab is stopped with nobody on board, and not over a call, the radio, an SOS or an offer. Only a reminder: nothing is locked and no firm is told. Driving is worked out from the app's own positions, so what it can't see (app closed, no location) isn't counted, or is estimated from how far the cab moved. `node supabase/tests/rest.mjs` checks it |
| `driver-app.html` (Jobs, Translate) | Drivers | **Passenger QR** (`driver-passenger.js`): the passenger scans the code, or the sticker in the cab, and talks from their own phone, on General Dispatcher's tracking page or `talk.html`. Their words show over the map and are read out in the driver's language, and the driver holds a button to answer. Starts by itself at the pickup of a General Dispatcher job and ends with it, so each passenger gets their own link (`pax_links`, 150 messages at most). `node supabase/tests/passenger_phone.mjs` checks it |
| `driver-app.html` (Map) | Drivers | **Closed roads, delays and today's events** (`_shared/news.ts`, `roads_events.ts`, `rail.ts`). *Delays* on the map: a closed road is a No Entry sign, hollow when it closes in the next 12 hours, and other delays are purple dots. *More > News near me* lists closed roads first, what's planned, and today's events with when they finish. London's roads are TfL's (no key); elsewhere they need `TOMTOM_API_KEY`. TfL's `hasClosures` is always false, so its streets and its words decide what is closed. Events need `TICKETMASTER_API_KEY` (developer.ticketmaster.com) or `SKIDDLE_API_KEY`, or both; "about" is a finish time worked out from the kind of event. Trains need `RAIL_API_KEY`: the Consumer key of *Live Arrival Board* on raildata.org.uk (free). The free stand-in used without it has failed since at least 26 December 2026. `deno test --allow-env supabase/functions/_shared/roads_events_test.ts` and `node supabase/tests/road_news.mjs` check it |
| `driver-app.html` (Map, Jobs, Ranks) | Drivers | **Live traffic** (`driver-road.js`, `_shared/traffic.ts`): sat nav routes, arrival times, a job offer's drive to the pickup and Fare from here use TomTom's traffic. Slow stretches are orange on the route, bad ones red, and the traffic is looked at again every 5 minutes on the way. Needs the function secret `TOMTOM_API_KEY`, which never leaves the server. Without it, or once the month's free requests (20,000) are used up, the free route server is used as before. One driver can ask 40 times in 10 minutes at most. `node supabase/tests/live_traffic.mjs` and `deno test --allow-env supabase/functions/_shared/traffic_test.ts` check it |
| `driver-app.html` (Map, Me) | Drivers | **Sat nav voice** (`driver-voice.js`): directions are said one at a time and never late. They wait for calls, the walkie-talkie, the radio and the translator. The voice and speed are picked in Me, on that device. In a browser the best voices need signal; without it the device's own voice takes over. `node supabase/tests/nav_voice.mjs` checks it |
| `driver-app.html` (Me > Settings > Calls) | Drivers | **Answer calls and jobs by voice** (`driver-ears.js`): while a passenger's call rings, "answer" or "reject" said out loud does what the button does. Off until it's switched on, on that device. It rings, then listens for a few seconds, in turns, and only the command by itself counts, so "I'll answer that later" does nothing. Only with the app on the screen. In a browser it needs the browser's speech recognition (Chrome sends the sound to Google, only while a call rings); the Android app uses the tablet's own. If it can't listen, it says so, rings as usual and tries again after a few seconds. A few likely mishearings count too ("and sir" for "answer"), and it says out loud when a call was rejected or didn't connect. `node supabase/tests/call_voice.mjs` checks it with a stand-in for the recogniser; hearing a real voice has to be tried in a cab, with the pretend call in Me. The same switch covers General Dispatcher's job offers: once one has been read out it says "Please say accept, or reject" and listens until it's answered or over, with no ticking. Not with a passenger on board or with two offers waiting. `node supabase/tests/offer_voice.mjs` checks that, and that the countdown waits for the reading even if another of the driver's devices reads nothing out |
| `driver-app.html` (Me, Pay) | TaxiCode drivers | **My earnings** (migration 090, `driver-earn.js`): today, week, month and tax year, filled in by themselves, with a file for the accountant. See *Earnings that fill themselves in* |
| `driver.html?t=<link>` | Drivers | The job they accepted, with directions, and On my way / Arrived / Passenger on board / Done buttons |

## Server functions (`supabase/functions`)

- `whatsapp`: Meta webhook for every firm (driver accept and decline, drivers texting ON / OFF / STATUS to set their
  availability, customer quote replies, delivery status). No JWT.
- `email`: Resend inbound webhook for booking emails (migration 047). Each firm has its own address
  (`bookings-<web name>-<code>@<inbound domain>`, shown in Settings > Booking emails); the AI turns each trip into a
  request in New jobs (source "email"), emails the customer a link to their own page, asks for anything missing, and
  flags changes. The office sees every email in the Emails tab. No JWT: Resend's signature is checked instead.
  Booking or normal mail (`_shared/email_sort.ts`): anything sent to a bookings address (the TaxiDesk one, the booking
  email in Settings, or `bookings@` / `reservations@` style) is read as a booking email. From a connected normal inbox,
  robot senders (noreply, notifications, digest, invoice …), mailing-list headers, unsubscribe links and long emails
  that never mention a trip stay as "Normal email" without using the AI. The rest is read with the signature and quoted
  replies stripped and its length given (a booking is usually about 200 characters); when the AI isn't sure, the email
  goes to "Needs a look" instead of becoming a request. Customers in the Conversations list are only people with a
  booking, question or change.
- `dispatch`: office actions that send WhatsApp messages (job offers, quotes, line test, cancelling a job, telling the
  customer who their driver is). Needs the user's login.
- `public`: booking form and the driver job page (including the driver's progress taps). No JWT.
- `relay`: the WhatsApp desktop backup on the office PC (see below). Signs in with the firm's backup key. No JWT.
- `_shared/notify.ts`: customer updates (driver details, on the way, outside), used by all three. Deploy each function
  with this file included. Updates only go out when the firm switches them on in Settings. The "driver given the job" and "outside" updates include the driver's mobile unless the firm
  switches off Settings > "Give passengers the driver's phone number".
- `_shared/offers.ts` `offerCustomerBooking`: when a customer books a price themselves (Book it on their page, YES on WhatsApp
  or the desktop backup), cabs with no driver go straight to the best-matched drivers (Settings > Auto-offer new jobs), or to the
  boss first if one is ticked. With "First driver to accept gets it" on, the first Accept gets the job and the customer is told.

**Deploying:** `.github/workflows/functions.yml` deploys all the functions whenever `supabase/functions/` changes on
main. It needs one GitHub secret, `SUPABASE_ACCESS_TOKEN` (Supabase > Account > Access tokens), under
Settings > Secrets and variables > Actions. It never touches the database. You can also run it by hand from the
Actions tab.

**Database by hand:** Actions > Database > Run workflow (never runs on its own). `status` lists recorded migrations and
tables (read-only); `check` runs a file from `supabase/tests/` inside a transaction that is always thrown away and prints
each result; `migration` applies a file from `supabase/migrations/` all-or-nothing and records it (type
`apply migration` in the confirm box). The token needs Database "Read and write" as well as Edge Functions.

## Setting up

1. **Web hosting:** make the repo public (Settings > General > Danger zone), then Settings > Pages > Source: GitHub Actions.
   The app appears at https://cabdesk.im-tech.uk/ (custom domain in Settings > Pages; DNS at IONOS: CNAME `cabdesk` ->
   `bcuproject.github.io`). The old https://bcuproject.github.io/cabdesk/ forwards there, so old links keep working.
2. **Logins:** in Supabase, Authentication > URL Configuration: set Site URL to the address above and add it to Redirect URLs.
3. **Meta app:** in Supabase, Edge Functions > Secrets, add `META_APP_SECRET` (Meta app > App settings > Basic) and
   `META_VERIFY_TOKEN` (any long random text) and `SITE_URL` = `https://cabdesk.im-tech.uk`
   (used for the booking-form and driver-job links in WhatsApp messages).
   For emailed invoices also add `RESEND_API_KEY` (from resend.com, with your sending domain verified) and `INVOICE_FROM`
   (for example `TaxiDesk Invoices <invoices@yourdomain.co.uk>`). In the Meta app, WhatsApp > Configuration: callback URL
   `https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/whatsapp`, the same verify token, and subscribe to `messages`.
4. **Each firm:** signs up on the site, creates its company, then Settings > WhatsApp line: phone number ID, display number,
   access token, and the names of its approved templates (offer, quote and, for customer updates, update; wording is shown on that page).

## Database changes

Migrations are in `supabase/migrations`, in order. They were applied to the live project with the same contents.
`supabase/tests/isolation.sql` checks firms can't see or change each other's data; `supabase/tests/day_to_day.sql` checks
returns, extras, cancellation fees and driver progress; `supabase/tests/money_and_drivers.sql` checks expired documents
and the credit check; `supabase/tests/map_and_regulars.sql` checks regular bookings and driver locations;
`supabase/tests/driver_rota.sql` checks that matching skips drivers who are away or off shift;
`supabase/tests/client_prices.sql` checks each client's fixed prices stay inside its firm. All roll back.

When a change needs a migration, release in this order: migration, then the server functions, then the web app
(pushing to main publishes the web app straight away).

## Fair to drivers (075)

Saying no never counts against a driver: there is no acceptance score, level or block, and nothing here should add one.
**Busy** (driver app, or text BUSY) keeps a driver ON and visible but with no offers. A driver who said no to a job isn't
offered it again unless the pay goes up. For a pickup within 90 minutes, matching goes by where drivers are now, and leaves
out anyone who'd be over 30 minutes late. `supabase/tests/driver_fairness.sql` checks it.

## Drivers' phone alerts (079)

Web push from `_shared/push.ts`. The server makes its own key pair the first time it's needed and keeps it in the database
vault, so there's nothing to enter; `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` secrets are used instead if both are set (changing
keys switches every driver's alerts off until they turn them on again). Each driver taps *Turn on job alerts* once on each
device. On an iPhone or iPad the app must be on the Home Screen first. The Android app doesn't use web push: it checks for
itself while the driver is ON.

## Finding cover (091)

A passed job is always somebody's. It stays the first driver's until another says yes. If nobody does by `pass_until` (half the time left, at most
12 hours), a booking goes back to them and a request is answered no, and they get an alert. A driver who took it and can't do it gives it back; if
they delete their TaxiCode, the 5-minute schedule gives it back. Not in the last 30 minutes before the pickup. All of it goes through the
`taxicode_pass_...` database functions. `supabase/tests/cover.sql` checks the rules, and `node supabase/tests/cover_and_tips.mjs` the screens and tips.

## Callacab: customers ring a driver directly (077)

Settings > Messages > *Let customers ring drivers directly* (off by default). A customer texts **CALLACAB** to the firm's
WhatsApp (Meta line or the office PC's backup number) and gets a private link, `callacab.html?k=...`, that asks where they
are and lists up to 10 of that firm's nearest drivers with WhatsApp and phone buttons. Only drivers who are ON, not Busy, not
on a job, with a position under 10 minutes old, and who **agreed in their own app** (Me tab) are listed; the office can't
agree for them (`driver_callacab` is written by the server only). A link belongs to one WhatsApp number and lasts an hour or
60 looks. The customer's position isn't kept, and nothing is booked in TaxiDesk. Code: `_shared/callacab.ts`;
`supabase/tests/callacab.sql` and `isolation.sql` check it.

**Call driver (078):** the same page can ring the driver inside the driver app (browser or Android), with Answer, Decline and
an optional "Answer for me after 4 seconds" (Me tab, per device). The voice goes through LiveKit, in a private room made for
that call, and a pass is given out only once the driver has answered. Calls can have their own LiveKit project: set
`CALLS_LIVEKIT_URL`, `CALLS_LIVEKIT_API_KEY` and `CALLS_LIVEKIT_API_SECRET` (all three; while the radio has no `LIVEKIT_URL`,
`CALLS_LIVEKIT_URL` with `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` works too). Otherwise they use the radio's
`LIVEKIT_...` ones; with neither, the button doesn't show. The app hears
about a call on the driver's own secret Realtime channel, or at its 20-second check if that's down. It only rings while the
page is open; otherwise the driver gets a phone alert (if job alerts are on). Calls ring for 45 seconds and last up to 10
minutes. Code: `web/app-call.js`, `web/driver-ring.js`; `supabase/tests/app_calls.sql` checks it.

## The passenger rings the driver of their job (093)

**Call** on General Dispatcher's tracking page rings the driver inside the driver app, so passengers never get the driver's own number.
It's the call from *Call driver (078)* without a callacab link: the same screen (`web/driver-ring.js`), LiveKit keys and phone alert, 45 seconds
to answer and 10 minutes to talk. General Dispatcher checks the job, then asks with `partner_job_ring {code, ref}`; the passenger's page
follows the call through `public` (`jobcall`) with the secret id that gives back. It rings although the driver is Busy on that job, but not while
they're OFF, on another call or when the app can't hear it. Nothing answers it for them. Only the job's reference comes to CabDesk; the name on
the ringing screen is the app's own, and shows only for the job they're on. `supabase/tests/job_calls.sql` checks the rules, and
`node supabase/tests/job_ring.mjs` the screens. Release order: migration 093, then functions and pages, then General Dispatcher's side.

## The passenger of a General Dispatcher job didn't show

**Passenger didn't show** comes on the job's card at the pickup, 5 minutes after Arrived or the pickup time (10 for a booking made ahead; General Dispatcher says when, in `no_show_from`).
It closes the job, tells the passenger and frees the driver at once. *Can't do* would send another driver there. Nothing is charged. The rules are General Dispatcher's (its 230 and part 22 of
its `docs/cabdesk-calls.md`); with an older one there's no button. `node supabase/tests/job_ring.mjs` checks the screens. Release order: General Dispatcher's side first, then the pages.

## The driver rings the passenger of their job (094)

**Call passenger** on a General Dispatcher job's card rings the passenger's tracking page: `callOut` in `web/driver-ring.js`, with the voice and time limits
of 093 and neither number shown. CabDesk makes the call (`pax_ring`), and the app gives its secret id to General Dispatcher with the job's line, so CabDesk
never learns whose page it is. The page says that it's ringing (`jobcall`, `do: "seen"`). If that hasn't come after 15 seconds the page isn't open, and the
app asks General Dispatcher to message the passenger (`action: "message"`), who can then ring back. If it can't, it says why. When General Dispatcher's reply
has `alerted`, the passenger's phone was told as well, so the app rings for the whole 45 seconds instead. No button once the passenger is on board. 30 calls an hour for each driver. `supabase/tests/driver_rings.sql` checks the
rules and `job_ring.mjs` the screens. Release order: General Dispatcher's side first, then migration 094, then functions and pages.

## Translating a call (111)

On the calls of 093 and 094, **Translate** lets the driver and the passenger each speak their own language and hear the other in theirs. Either can switch it on or off;
the driver is told out loud, so they needn't touch anything. Off for everyone until a driver's TaxiCode is in `call_translate_drivers` (see the migration for how to add one, or
switch it off for all at once). Each side sends the voice it hears straight from its browser to OpenAI (`gpt-realtime-translate`, 13 languages, `OPENAI_API_KEY`), with a one-minute pass from
`_shared/call_translate.ts`: $0.034 a minute for each side, 12 passes a call and 100 a day. If it fails, the call goes on with the plain voices. Nothing is recorded here; OpenAI may keep the sound
for up to 30 days to check for misuse. Code: `web/call-translate.js`, the same file as in General Dispatcher: change them together. `supabase/tests/call_translate.sql` checks the rules, and General Dispatcher's
`dev/test-call-translate.mjs` both screens. Release order: migration 111, then functions and pages, then General Dispatcher's page.

A passenger who pressed **Call a cab** on General Dispatcher's passenger page isn't on a phone call (`by_page` in the call). **Answer** takes the job without
sound, then rings their page by itself, which is waiting and picks up: `byPage` in `web/driver-line.js`, checked by `job_ring.mjs` too.

It doesn't ring an ordinary phone. That needs a phone line that can make calls: a SIP trunk joined to the calls' LiveKit project could ring the passenger into
the same room.

## A passenger off the street, by the QR code (104)

The QR code on the driver's screen opens General Dispatcher's passenger app (`qrLink` in `web/driver-passenger.js`), where the passenger talks through the
translator (072) straight away. The driver's TaxiCode is written under the code, but it isn't in it. The sticker in the cab still opens `cab.html`, and `talk.html` still works.

If the passenger types where they're going, General Dispatcher's server asks whose code it is (`partner_talk`) and offers the job to that driver alone. The
card has **Meter**, **£ Price** and **No**. A price stays on the screen until the passenger accepts it, for 5 minutes at most. The passenger stays linked for the
translator when it becomes a job. `supabase/tests/partner_talk.sql` checks the rules and `street_qr.mjs` the screens. Release order: migration 104, then
General Dispatcher's side, then functions and pages, because the code opens a page there.

## Walkie-talkie with General Dispatcher (084)

Short voice messages between General Dispatcher's dispatcher and its drivers in the driver app: hold, talk, let go. It comes on by
itself for the TaxiCode drivers that system names (`taxicode` actions `partner_walkie` and `partner_walkie_say`, with the firm's key),
while they're ON or BUSY, and takes the place of the LiveKit radio button. No LiveKit and nothing to set up. The Radio button switches it off on
that device. Drivers talk only to the dispatcher. A message waits while the driver is on a call or a passenger is using the screen, can be
fetched for 15 minutes and is deleted within the hour (`cabdesk-walkie-tidy`). Code: `web/walkie.js`, `web/walkie-sound.js` (the same file as
in General Dispatcher), `_shared/walkie.ts`; `supabase/tests/walkie.sql` checks it, and
`node supabase/tests/walkie_firm.mjs` checks that a driver of two firms answers the right one: the firm just heard, settled as the button goes down.
`node supabase/tests/walkie_sound.mjs` checks the sound: the hiss before the voice goes, the first word stays whole, and loud and quiet messages come out alike.

## After a flat battery

The driver app picks up where it was when the tablet comes back on. Jobs and their steps, ON / BUSY / OFF, offers, calls' jobs and rank trips are on the
servers, so they come back on any device the driver signs in on. `web/driver-keep.js` keeps what only the tablet knew, written to its disk as it changes:

- **The sat nav**: a job is kept as its id, and comes back only while it's still theirs and at that stage. Another place comes back within 30 minutes, or with its passenger still on board.
- **A step tapped with no signal** goes by itself when there's signal. *On my way* and *Arrived* tell the passenger something, so one over 10 minutes old isn't sent and the driver is told. The office sees the time it got through.
- **A fare being taken**: the amount, the split, and a payment on the Solo, which is checked again, so nobody is charged twice.
- **Still ON after 2 hours off** with no job: the app asks *Are you working now?* Until they say, nobody sees where they are and passenger calls don't ring in the app.

No passenger's name, number or notes, and no job's address, is kept. It goes when someone else signs in. With no signal at all the app itself can't open, because it isn't stored on the tablet.
`node supabase/tests/power_cut.mjs` (needs Playwright) kills the app in the middle of each of these and opens it again.

## Passenger calls from General Dispatcher (081)

A firm's General Dispatcher rings its TaxiCode drivers in the driver app when a passenger on the phone wants a cab. It uses the
firm's TaxiCode key (Settings > Connections) for two more `taxicode` actions: `partner_calls_ready` lists who can be rung now, and
`partner_call_ring {code, line, seconds}` rings one. The line is a secret id for that one call: treat it like a password and never
log it. The app (`web/driver-line.js`) then talks **straight to General Dispatcher** with it: answer, hang up, the job and its steps.
The sound goes straight between the app and its phone server (WebRTC, no LiveKit). The passenger's name and notes never come to CabDesk.

- **Off until the driver switches it on** (Me > *Passenger calls with a job*; shown once a linked system has asked who's ready).
- **Answering takes the job, so nothing answers for the driver**: *Answer for me after 4 seconds* (078) doesn't apply.
- Rung only while ON, not Busy, not on a job or call at any of their firms, documents in date, seen in the last 30 minutes (2 hours with the app open now, 100), and the
  app is open or can get a phone alert. While they have the call or its job the app keeps them Busy (`drivers.call_busy`), and undoes
  it afterwards unless someone changed their status meanwhile. The office sees them as Busy.
- **Follow-on jobs (085)**: once the talking is over and only the job is left (the app says so: `line_set` *talked*), the same firm's
  system may ring them for one more job; it chooses who, and `call.follow_on` in its answer makes the app say so, on screen and out
  loud. Never during a call, with two such jobs, with a CabDesk job, or when they or the office chose Busy. The app then follows both
  lines, shows the next passenger's name only when that job is the current one, and Busy ends with the last. An app page opened
  before 085 never says *talked*, so it isn't rung for one.
- **ON with a job still open (099)**: a driver who sets themselves ON (or the office does) is free again, whatever jobs from that system were left open. Those
  lines are put aside (`partner_call_lines.aside_at`): they don't stop calls or offers, and `partner_calls_ready` gives `back_on` so the system stops counting
  them too. The jobs stay on the app, after a newer one. Never during a call. `supabase/tests/back_on.sql` checks it. Release order: migration 099, then the
  pages; General Dispatcher's side first or last.
- **Waiting still counts as here**: while the driver is ON and the app is on screen it asks the device where it is once a minute, so a cab
  on a rank doesn't go out of date. A browser stops giving the position when the app is off the screen, so after 10 minutes like that
  calls can't ring (the Android app keeps going). The driver is told on the way back, and sees a banner if location is off or refused.
  On a PC without a touchscreen (`isPc` in `driver-break.js`) the last position goes on counting while the app is open on screen and
  location is allowed, because a PC that stays put may get no newer one. It's dropped after 5 minutes away or asleep. One rougher than
  2 miles isn't used or sent, and the banner says so. Phones, tablets and the Android app never reuse an old position.
- **A driver's own private customers** (`driver-customers.js`): Diary > *My customers*. A booking link (`cab.html?book#<sticker>`) for anyone, and a list the driver keeps. Each person they
  add gets a link of their own (`cab.html?book#<sticker>.<id>`) that already knows them. Requests go only to that driver's Diary, never to a firm or the shared inbox. A booking the driver
  adds for a customer shows on that page too, never the price or the note. The driver sends every message themselves. Kept on TaxiCode; the button only shows once TaxiCode has
  012 (taxicode-server, `012_customers.sql`). `node supabase/tests/customers.mjs` checks the screens.
- **On my way on a WhatsApp job** (`driver-line.js`, General Dispatcher's 248): the first button on a job whose passenger booked on the taxi number's WhatsApp.
  Accepting tells them only that a driver has accepted, because the driver may be finishing another trip. The tap sends them the link to follow the cab. It isn't on a follow-on
  job until that's the one they're on, and the app reminds them 2 and 6 minutes after that. With an older General Dispatcher there's no such step. `node supabase/tests/on_my_way.mjs` checks it.
- **Arrived and No-show on a driver's own bookings** (`driver-show.js`): in the Diary, from 30 minutes before the pickup. No-show opens 10 minutes after the pickup time or
  Arrived, whichever is later. TaxiCode sets the times and decides whether the phone was at the pickup (taxicode-server, `011_arrived.sql`), and keeps only that answer, not the place.
  The passenger sees both on `cab.html` and can say "I'm here" or "I was there". The buttons only show once TaxiCode has 011.
- **Arrived only near the pickup** (`driver-arrive.js`, these jobs and CabDesk's own in the driver app): further than 400 metres away the
  button is grey. A tap on it still works, after asking "Are you at the pickup?", as it does with no recent position, a rough
  one, or a pickup that isn't on the map. Only the app checks this: the servers take the driver's word. **No-show** goes by where the cab is, whatever they
  answered, and the server checks it again (`_shared/no_show.ts`).

`supabase/tests/partner_calls.sql` and `isolation.sql` check it. Release order: migration 081, then functions, then the pages.

**Only jobs towards an area (086):** in the *Heading to* box a driver who takes these calls can tick *Only ring me for passenger calls
going that way*. It lasts 4 hours, or until they go OFF or clear it, and a banner on every tab says it's on (`web/driver-towards.js`).
CabDesk still lists them as ready and only passes the choice on; General Dispatcher knows where each job goes, so it does the choosing.
CabDesk's own offers, and passengers who pick a cab before saying where they're going, aren't limited. How the two agree:
- `partner_calls_ready` gives each driver `towards` (`{place, lat, lng, miles, until}` or null) and `towards_at`, when they last chose or cleared it.
- The tick shows only once that system has sent `towards: true` with `partner_calls_ready`, meaning it acts on the area.
- A driver can choose on General Dispatcher's own page too: it sends `partner_call_towards {code, towards, at}`, and the app shows it. The
  latest choice wins, to the millisecond. An area that ran out, or ended by going OFF, is null with `towards_at` left as it was.
- The firm can see the place, and the box says so. The activity log keeps that they chose, not where.

`supabase/tests/calls_towards.sql` checks it. Release order: migration 086, then functions and pages. General Dispatcher can go first or last.

**The sticker in the back of the cab (105):** a passenger scans it and `web/cab.html` shows the driver's name, photo and number plate, and two buttons.
- *Translate* starts the translator (072) in that driver's app by itself when the passenger's phone is by the cab, or after the driver's yes when that isn't known.
- *Where to?* sends a destination to that driver alone (`web/driver-sticker.js`). Only their yes does anything: it starts the sat nav, and off the rank they're BUSY until
  they drop off (087). On the meter: no price, no countdown and no other driver. With a job already on, yes only sets the sat nav.
- Talking (`talk.html`) opens over the page: hold the button and speak, in any of its 15 languages. The driver hears it in theirs, and after a beep the app listens for the answer,
  with nothing to touch (`driver-passenger.js`; a box in the card switches that off).
- *Map and sights* (`web/cab-tour.js`) follows the passenger's own phone and shows sights as they pass, in their language. The places come from `web/tour-places.js`, as for the
  driver app's tour guide. The phone's place goes to Wikipedia only to within about 100 metres, and to no server of ours. No adverts.
- The phone's place is asked for on that tap, compared with the cab's last place, and not kept. Too far away is refused, so a photo of the sticker is no use elsewhere.
- What was asked for (`cab_asks`) is deleted after a day. The page says that the details come from the driver and weren't checked with the licensing authority. A driver with no photo
  gets a drawing marked TEST.
- `web/sticker.js` draws the sticker (A6, and 180 × 40 mm). The code only holds the page's address, so printed stickers get whatever the page learns to do.

`supabase/tests/cab_sticker.sql` and `cab_sticker.mjs` check it. Release order: migration 105, then functions, then pages. General Dispatcher isn't touched.

**Private messages between a passenger and a driver (106):** *Message John* on the driver's page (`cab.html`) sends a note, such as "Can you pick me up next Friday?". It waits in
the driver's app under *Private*, and they answer there. A message books nothing.
- No sign-up: a conversation belongs to the driver's TaxiCode and the random id the passenger's phone has. The page is `web/chat-box.js`, the driver's list `web/driver-messages.js`.
- Only the two of them can read it. Firms can't: the tables (`cab_chats`, `cab_messages`) are out of reach of every sign-in, and only the server functions use them.
- The driver's alert says that there's a message, never what it says, and the list is hidden while a passenger is on board.
- **From WhatsApp (107):** a passenger sends *drivers* to General Dispatcher's WhatsApp number and swipes a favourite driver to send a voice note or a message. It waits in the same
  box, with a button to play it. The driver's answer goes back to that WhatsApp, for a day after the passenger last wrote there: WhatsApp allows no longer, and the driver is told if it
  didn't go. The sound is kept with its message.
- 500 letters, 10 messages without an answer, 30 an hour from a passenger and 60 from a driver. The driver can block someone or delete the conversation. Everything goes 6 months after
  the last message.
- The passenger sees the answer when they next open the page, or the number of new ones on My Taxi App's home page. There's no alert on their phone yet.

`supabase/tests/private_messages.sql` and `private_messages.mjs` check it. Release order: migration 106, then functions and pages. General Dispatcher's 226 comes last.

**Is the driver free? (108):** when somebody asks for a driver at a clear day and time, the driver's diary is looked at first, and the driver sees *You're free then* or *You have a
job at 16:30* with the request. It covers booking requests, private messages (from the page or WhatsApp) and jobs other drivers want to pass on.
- Not free means a pickup less than an hour away in time (a firm's own *minutes per job* for its jobs), or time off. Being DND now doesn't count. The driver can still say yes.
- `_shared/when_asked.ts` finds the time in a message, with no AI. It has to be clear: "at 5" with no am or pm isn't. "Friday" is the next one to come, "next Friday" the one in next
  week, and the answer always gives the date. The words of a voice note aren't known here, so nothing is said about it.
- **Auto reply** is a switch in the driver's Diary, off until they turn it on. The passenger is then told at once whether the driver is available, never why not. It's marked
  *Automatic*, books nothing, and isn't the driver's answer: the message stays unread. The same words go at most once an hour.
- A diary that can't be reached is never called free: the driver is told that it couldn't be checked, and the passenger gets no automatic reply.
- For job offers the app only warns of a clash with what it already has (`web/driver-fit.js`).

`supabase/tests/diary_check.sql`, `_shared/when_asked_test.ts`, `customers.mjs` and `private_messages.mjs` check it. Release order: TaxiCode's 013 and its function, then migration 108,
then functions and pages. General Dispatcher isn't touched.

**The Private page (109):** one plain list of names in the driver's app: their own customers and whoever has written. New messages are highlighted at the top, and the rest are in order of name.
- A name opens the conversation. Somebody who hasn't written has the same window, with *WhatsApp* and *Call*. *More* has their details, booking, block and delete.
- *+ Add customer* and *Remove* stay at the bottom. *Remove* takes a customer off the list and keeps what was said: they're back in it if they write again. Jobs in the diary stay.
- Each person is there once. A customer who writes from their own link is known by it. For WhatsApp or another phone, the driver picks who it is under *More*, once (`cab_chats.customer`).

`private_messages.sql` and `private_messages.mjs` check it. Release order: migration 109, then functions and pages.

**The small keyboard (`web/small-keys.js`):** our own keys, about 230 pixels high and never wider than 560, in place of the device's keyboard, which hides most of a tablet.
- In the driver's app for words, phone numbers, emails and prices (big number keys for numbers). Codes, web addresses and the sign-up boxes the device can fill in by itself keep
  the device's own, and so do the passenger's screens. Should the device's keyboard come up all the same, ours goes, so there are never two. For the passenger, only in private messages.
- ⌨ brings the device's own keyboard. In the driver's app that's for the one box, so a press by mistake doesn't last, and the lasting switch is in *Me > Settings*. The passenger's phone
  remembers it.
- English letters, and no autocorrect. The box is read-only while the cursor is in it, because some tablets bring their keyboard up in spite of `inputmode="none"`. So the cursor is drawn by us,
  and pasting needs ⌨. A real keyboard makes the box an ordinary one again at its first key.

`node supabase/tests/typing.mjs` checks it.

**A passenger off the rank (087):** there's no booking, but the driver types where they're going into the sat nav. The app then asks *Passenger on
board?* (`web/driver-trip.js`), and only Yes does anything: that place counts as their drop-off for follow-on jobs until the trip ends.
- Asked only when the place was typed in, and the driver is ON with no other job or call. A second place asks whether it's the same passenger.
- They're Busy at every firm meanwhile, and can be rung for one job after it. Its steps, and that passenger's name, wait until the trip is over.
- It ends when they tap *Passenger dropped off*, go ON, OFF or Busy, sign out, or when its time runs out: about 15 minutes more than a slow
  drive, moved on only while the cab gets nearer, 2 minutes after arriving, never over 3 hours. Stopping the sat nav doesn't end it. The
  database cleans up every 5 minutes (`cabdesk-trip-tidy`), so an app that was closed leaves nobody Busy.
- `partner_calls_ready` with `trips: true` also lists drivers on a trip, with `trip` (`{lat, lng, until}`, to about 100 metres, or null), and
  `partner_call_ring` needs `trip: true` to ring one. Without those they're neither listed nor rung, so either side can go live first. The
  app asks only once that system has sent `trips: true`.
- `partner_call_ring` with `back: true` (102) is a passenger who already has this driver, calling back. It rings while they're Busy with that job, but not while
  they're OFF or on another call. The app shows an existing customer, with only Answer and Decline. Release order: migration 102, then functions, then the pages.
- The place's name never comes to CabDesk, the rough point is wiped when the trip ends, and neither is logged. The office sees Busy.

`supabase/tests/rank_trips.sql` checks it. Release order: migration 087 (after 086), then functions and pages.

**Job offers from General Dispatcher (089):** it chooses the driver, times the offer and holds the job; CabDesk's office and matching aren't involved.
The app (`web/driver-offers.js`) shows the offer with a sound, reads it out, and sends Accept or Decline straight to General
Dispatcher with the offer's own secret line. It goes away within 2 seconds of being withdrawn or taken, and when it runs out. CabDesk is never sent the job, only its fixed fare when it's done, for the driver's own earnings (090).
- `partner_offers_ready` lists who can be offered a job, and `not_ready` says why the others can't. A driver's Yes to the firm is enough: there's no switch.
- `partner_offer {code, line, seconds, given?}` sends one. The same line again is a reminder, and alerts the phone only if the app isn't open.
- **30 seconds to answer** (`seconds: 30`, and what it is when not said), from when the app has read the job out: it tells General Dispatcher `heard` (with `read: true` if this device really read it, which starts the time again after another of the driver's devices that read nothing out), and shows "Reading…" until
  then. If the browser refuses the voice, or it ends too soon to have said it, "Get ready" shows for about as long as the reading would have taken before `heard` goes
  (at once only when reading is switched off in Me). Without `offer.started` in the replies the time runs from when it was sent. The seconds tick, but not during a call, the radio or with a passenger
  on board (one beep). Minimised or behind another window it still reads, and with several copies open only one does (web locks). The app looks every 2 seconds, stops reading one that's over, and asks CabDesk
  every 5 seconds whenever its live channel is down.
- **Accept and Decline on the notification.** Browser: the push says only that there's an offer; `driver-sw.js` then asks for the job itself, with the sign-in
  the app leaves on that device (cache `cabdesk-app`, removed at sign-out), answers, shows how it went, and closes it when the offer ends. Chrome and Edge
  show the buttons; Safari doesn't, so a tap opens the app. Android app: the page puts up its own while it's behind other apps, and a button opens
  the app to answer. This needs no new APK. A follow-on offer shows no details, as a passenger may see it.
- Not while OFF, Busy by choice, on a CabDesk job or a call. Going BUSY with an offer open hides it, which isn't a no. Nothing accepts for the driver.
- Accepted, it goes on as a passenger call's job does: its card and steps in `driver-line.js`, BUSY at every firm until it's done.
- **A job for later** leaves them free until 45 minutes before pickup, or until they tap *I'm starting this job*. Then they're BUSY, and the 5-minute
  check (066) alerts the phone, even with the app closed.
- **Running late** (General Dispatcher's 285, `web/driver-late.js`, no migration): when that system expects the driver 5 minutes late or more for a pickup, the open app reads it out
  and shows a popup: *Keep the job*, or *Give it back* so a closer driver gets it. Again for each 10 minutes more. Over 20 minutes it says the passenger is being told, or asks the driver to
  call them. Nothing about who or where is said or shown, as a passenger may be in the cab. A closed app gets `partner_job_news`. Without `job.late` nothing changes.
  `supabase/tests/running_late.mjs` checks it.
- **Time to set off (113):** before a job booked ahead, a firm's or a linked system's, the driver is told once: 30 minutes before the pickup, or earlier when the drive from
  where they are takes longer (TomTom's time in the traffic now, and 10 minutes to spare). `_shared/leave.ts` works it out in the 5-minute check, looks a few times for each job in
  its last 3 hours, and alerts the phone; the open app shows a popup and reads it out (`web/driver-leave.js`). With no position from the last 30 minutes it's 30 minutes before.
  Not for a driver who switched every reminder off, and not for drivers' own bookings, which keep the times chosen in the app.
  Until then *I'm starting this job*, or a firm's *On my way*, is grey and says when it opens, such as *Start from 8.15pm*: 45 minutes before, or earlier for a long drive.
  Pressing it sooner asks first. `supabase/tests/time_to_set_off.sql`, `set_off.mjs` and `_shared/leave_test.ts` check it. Release order: migration 113, then functions and pages.

`supabase/tests/dispatch_offers.sql` checks it. Release order: migration 089, then functions and pages, then General Dispatcher's side. Until that system
first asks, nothing changes for drivers.

**The job inbox (098):** the driver app's third button says DND, do not disturb. It is the same status as OFF: `off today` in the database, and drivers can text either word. A driver who is OFF or Busy gets no offers, sound or phone alert, but jobs nobody has taken wait in
an inbox on the app's Jobs tab (`web/driver-inbox.js`), bookings for later included, to look at in their own time. A driver who is ON has it too, as one line to tap, and hears about a cab needed now.
- Nothing is copied into it, so a job goes from every inbox as soon as somebody has it or it's cancelled. *Not for me* hides it from that driver for good, unless the pay goes up.
- **The office's own jobs** (`driver_inbox`): once a job is out to drivers. That's when it's been offered to anyone, when *Auto-offer new jobs* is on, or when the office presses
  *Put it in drivers' inbox* on the job. Only drivers who fit the job by the usual rules see it. Taking one is a yes to an offer, so it's theirs at once or the office picks, as set in Settings.
  A driver who is ON doesn't see it while somebody else has it on offer. An offer the office sends to an OFF driver with the app goes to the inbox only, with no WhatsApp message.
- **General Dispatcher's jobs**: it hands CabDesk a secret line for each driver's inbox once a day (`partner_inbox`), and the app reads the list straight from there, every 15 seconds while it's
  on screen and once a minute otherwise. A job they take comes back as one that's given, marked `taken`, which reaches them while OFF too. For a pickup within 45 minutes the app
  makes them BUSY, so their passenger can ring them. For a later one they stay OFF.
- **The Favourites box:** bookings from passengers who saved this driver, by scanning their QR code on WhatsApp, are in a box of their own above the inbox. General Dispatcher marks them `favourite`,
  and `only_favourites` while nobody else can see them: it asks the passenger before other drivers get one. A driver who is ON hears about each once, even for days ahead. `partner_sticker` tells
  General Dispatcher whose code was scanned, only for that firm's own drivers.
- With a passenger on board the inbox is hidden. A document out of date stops them taking a job from it.
- **A cab needed now** is anyone's for a minute or two before the nearest free driver is rung. A driver who is ON hears about it: the inbox opens, it beeps, the job is read out, and their phone is alerted when the app isn't on screen (`partner_inbox_news`, sent by General Dispatcher). The first to take it gets it. OFF or BUSY, it's silent. A booking for later never makes a sound here.
  With the app off the screen the alert sounds again every few seconds until the job is answered or gone, for up to 90 seconds (`web/driver-sw.js`). The app itself sounds too, as a call does, and says "New job" out loud (`web/driver-alarm.js`): Android's Notification cooldown can mute every alert after the first. A browser whose page has been put to sleep has only the phone's own notification sound, so cooldown has to be off there.
- **Jobs to price**: while General Dispatcher's owner has drivers' prices switched on, its bookings are in the inbox without one. The driver types a price or taps + and −, and the passenger chooses between them or rings first. A driver who is ON hears about a new one, OFF or BUSY it's silent. When a passenger accepts, the job is theirs and their phone is alerted, OFF or not (`chosen` in `partner_offer`).

`supabase/tests/job_inbox.sql` checks the rules and `node supabase/tests/job_inbox.mjs` the screens. Release order: migration 098, then the functions `driver`, `taxicode`,
`dispatch`, `public`, `relay` and `whatsapp`, then pages, then General Dispatcher's side.

**Drivers signing up by themselves (082):** the owner ticks "Drivers can sign up to <firm> themselves" beside the key in Settings >
Connections. Drivers signed in to the driver app with their TaxiCode, and not yet on that firm's list, then get a card to sign up
(`web/driver-join.js`), which also switches these calls on. Being signed in is the proof the TaxiCode is theirs. The firm's system
gets them through `partner_requests`, marked `joined`, and checks the badge before ringing them.

**Typing a TaxiCode shows whose it is (083):** a firm's own system can fill in a driver's name, phone, cab, registration, badge and
languages from their TaxiCode before the driver has said yes. It is off for every firm, and only the platform can switch it on:
`update taxicode_partners set lookup = true where company_id = '...';`. A firm can look up 20 codes an hour and 60 a day, and every
one is kept in `taxicode_lookups`. The driver's yes is still what shares where they are and lets their app ring. Release order:
migration 083, then functions and pages, then tell drivers who already have a TaxiCode, then the switch. `supabase/tests/taxicode_lookup.sql` checks it.

## Earnings that fill themselves in (090)

For drivers signed in with a TaxiCode. The database function `taxicode_earnings` puts each London day together from:
- firm jobs they finished, at the driver's pay, at every firm they said Yes to (also one they've left);
- General Dispatcher jobs: the app sends the time and a fixed fare when one is done, never the passenger or the addresses. One on the meter has no fare until it's
  paid on the Pay screen, or the driver types it in;
- the Pay screen, card and cash, sent from the app as it's taken and kept on the device until there's signal (`driver-keep.js`), and card payments from before;
- own bookings marked done, at their price; and the tips, costs, miles and other fares they type in.

**Nothing counts twice.** A payment for a job is part of that job: a firm job is its pay, a dispatcher's job is its fixed fare or what was taken if that's more. A payment
goes to the dispatcher's job at the pickup or on board, or finished in the last 5 minutes, and the Pay screen shows which. An own booking paid there the same day for the same amount
counts once. A day typed in before 090 keeps the fares as typed. A tip is on top of the fare (`tip_pence`).
The driver can change an amount or leave one out; that's only in their report (`taxicode_earn_fix`). No firm can read any of it.

`supabase/tests/earnings.sql` and `isolation.sql` check the database, `node --experimental-strip-types supabase/tests/earnings.mjs` the app. Release order: migration 090,
then functions and pages. If the functions go first the Me tab still opens, with only what was typed in.

**While the TaxiCode server is followed (migration 095)** the report is put together and kept there, by the same rules: takings, changes and what the driver types in go to
TaxiCode with the driver's own key and aren't kept here. `taxicode_earnings_found` gives the firm jobs, card payments and own bookings TaxiDesk has, which go with each question
and aren't kept there. If TaxiCode doesn't answer, the Me tab opens without the earnings and the app keeps what it couldn't send. Release order: TaxiCode's `005_report.sql` and
function, migration 095 here, then functions and pages, then copy over what's in `taxicode_takings`, `taxicode_earn_fix` and `taxicode_log`.

## WhatsApp photos, files and calls

- **Photos and files:** photos, voice notes, videos and documents people send are saved in the private `wa-media`
  storage bucket, in the firm's own folder, and open from the WhatsApp log. The office can send a photo or file from
  the log to anyone who has messaged in the last 24 hours. Code: `_shared/media.ts`, `web/whatsapp.js`.
- **Typing:** people see "typing…" while an automatic reply is on its way.
- **Calls:** Settings > WhatsApp calls: decline (default) or answer with an AI voice agent. Every call is listed in the
  firm's WhatsApp log. Code: `_shared/calls.ts`. To use the voice agent:
  1. In the Meta app, WhatsApp > Configuration, also subscribe the webhook to `calls`.
  2. A LiveKit Cloud project with the WhatsApp connector switched on, and a LiveKit voice agent running under the name
     set in Settings (default `cabdesk`). The agent gets the firm's id, name and notes as attributes, never a token.
  3. Supabase secrets `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`. Without them calls are declined.
- Needs migration `020_whatsapp_media_calls.sql`; `supabase/tests/whatsapp_media_calls.sql` checks firms can't see
  each other's files or calls.

## WhatsApp desktop backup

For when a firm's Meta line is down or not set up yet. **TaxiDesk for Windows** (`desktop/`) is the office app plus a
WhatsApp tab, signed in to WhatsApp Web with a **second number**. When a message can't go out on the Meta line,
`dispatch` (offers, quotes, giving out and cancelling jobs) and `_shared/notify.ts` (customer updates) queue it in
`wa_outbox`, and the PC sends it. Replies come back through the `relay` function: drivers answer YES / NO to their
latest offer and ON / OFF / STATUS; customers answer YES / NO to their latest quote; anyone else gets the booking link.

- **Risk:** this is not Meta's official route. WhatsApp can ban an automated number without warning, so never use the
  firm's main number. To keep the risk down the backup only messages drivers, and customers who have written to the
  backup number in the last 30 days; it waits a few seconds between sends; and messages over 2 hours old are dropped.
- **Setup:** in the Windows app, Settings > WhatsApp desktop backup: scan the QR code in the WhatsApp tab, then
  **Connect this PC** (no key to copy). The panel shows when the PC is online. See `desktop/README.md`.
- **AI phone calls (TaxiDesk 1.0.7+):** Settings > WhatsApp desktop backup > *AI answers calls to this number*. When a
  customer calls the backup number and nobody picks up within the ring time, the PC answers (WA-JS call API,
  `desktop/caller.js`), cuts what the caller says at their pauses and sends it to the `relay` function
  (`call_start` / `call_turn` / `call_end`). There Fish Audio turns it into words, the message reader (`reader.ts`, with
  `call: true`) works out the trip exactly as for a WhatsApp message, and Fish Audio speaks the answer
  (`_shared/phone_call.ts`). Once the request is made it says goodbye, hangs up and sends the details on WhatsApp too.
  Nothing is booked or priced on the phone except by the firm's own automatic prices. Needs "Read customers' messages"
  on, and the `FISH_AUDIO_API_KEY` and `ANTHROPIC_API_KEY` secrets (optional `FISH_TTS_MODEL`, default `s3-pro`).
  Calls are in `wa_calls` (call id `pc:...`) and what was said in `wa_log` (kind `call`).
  **Streaming (TaxiDesk 1.0.8+):** each answer comes back as one JSON line followed by the speech as raw 16 kHz PCM
  while Fish makes it (`stream: true`), and the reader runs Claude in fast mode on calls. When `FISH_AUDIO_API_KEY` is
  a *Scoped* key with `tokens:mint`, `stt:write` and `tts:write`, `call_start` also hands the PC a single-use
  `ek-fish-` token and the PC streams the caller live to Fish's realtime transcription (`desktop/fishlive.cjs`), which
  decides when they've finished and notices them talking over the AI. With a Classic key it falls back to cutting
  speech at pauses on the PC and transcribing each piece here.
- Needs migration `026_desktop_backup.sql`; `supabase/tests/desktop_backup.sql` and `isolation.sql` check it.

## Prices

Settings > Tariff: start charge, per mile, minimum, nights and weekends, airport fee. **Zones** group postcodes or
places under one name (`Central: W1, SW1, WC2`); a postcode district matches its sub-districts (W1 matches W1K) but not
a longer one (not W10). **Fixed prices** (`Heathrow | Central | 95`) work both ways and can use zone names.
Each client can also have **its own fixed prices** (client page; needs migration 014), which "Suggest a price" uses first.

**Stops on the way (vias):** the booking form, client portal, New enquiry and New/Edit job take up to 5 extra pickups or
drops between pickup and drop-off, in order. Trips with stops are priced on the miles leg by leg through every stop
(fixed prices don't apply), plus the tariff's **charge per extra stop**; trip length for driver checks counts every
leg plus 5 minutes a stop. Booking an enquiry copies its stops to the job, and a return gets them in reverse. Drivers
see the stops in the app (navigation calls at each one after Passenger on board), on the job page and in WhatsApp
messages; VIP jobs hide them until the job is the driver's. Regular bookings don't have stops yet.
Needs migration `027_vias.sql`; `supabase/tests/vias.sql` and `isolation.sql` check it.

**The customer's booking page (migration 032):** a request sent from the booking form gets a private link
(`book.html?c=<firm>&q=<code>`). The form turns into that page as soon as it's sent. It shows the price with Book it /
No thanks (the same steps as the WhatsApp buttons), then the booking ref, then the driver's first name, cab and reg,
on the way and outside (driver details only when the firm has customer updates on). It refreshes every 20 seconds and
stops working 2 days after the pickup. WhatsApp keeps working as before. If WhatsApp can't deliver a price for a form
request, the office still sees it as sent because it's on the page. Once booked, the page has a **Pay now** button that
opens `pay.html`, a DEMO card payment (clearly labelled): the card boxes are never read or sent, and only the time it was
"authorised" is kept (`enquiries.demo_paid_at`, shown to the office as "Card authorised (demo)"). While the driver is on
the way (after On my way, before Arrived) the page shows a live map of the cab from the driver app's location, if the
position is under 10 minutes old and the firm has customer updates on. `supabase/tests/booking_page.sql` checks it.

## TaxiCode (one driver register for every firm)

Needs migrations `037_taxicode.sql` and `038_taxicode_ready_for_jobs.sql`; `supabase/tests/taxicode.sql` and `isolation.sql` check it.

A driver fills in their details once at `taxicode.html` and gets a 4-character code like `K7PX` (no 0/O or 1/I/L, so it
reads out clearly). Any firm types it under Drivers > **Add by TaxiCode**. The driver is asked "Firm X wants to add
you, yes or no?" on their private TaxiCode page (and on WhatsApp once the TaxiCode number is live). Only after Yes are
their details copied into that firm's own `drivers` row, with the firm on it; before that the firm sees nothing, so a
guessed code is no use. Each firm gets 10 code tries an hour. The register (`taxicodes`) belongs to no firm and only the
`taxicode` server function reaches it; the driver's page signs in with a long private key (only its hash is kept).
A driver can update or delete their TaxiCode; firms that already added them keep their own copy.

**Following the TaxiCode server (migration 088, OFF):** TaxiCode is getting its own server, the one register for every firm and system. TaxiDesk can follow
it: drivers then sign up, sign in, change their details and answer firms there, and TaxiDesk keeps a copy, so the diary, earnings, calls and walkie-talkie work
as before. It is off until `TAXICODE_URL` and `TAXICODE_KEY` are set for the functions and `taxicode_server_switch(true, '<address>')` is run in the SQL
editor; until then nothing changes. While it's on, the database refuses any other change to a driver's TaxiCode details. A firm's copy of a driver follows
what the driver changes, and what the office wrote stays until the driver changes that same field. A driver who leaves a firm is switched off in its list, and their
past jobs stay. The code is in `_shared/taxicode_server.ts`; `supabase/tests/taxicode_server.sql` checks the database part. Release order: migration 088, then functions and pages.

**Find drivers on TaxiCode (migration 097):** while the TaxiCode server is followed, an owner can put the firm in TaxiCode's list of firms offering work, under
Settings > Drivers & offers: area, types of work, a few words, and "we need drivers now" for 14 days. Drivers join from the list and go straight onto the firm's Drivers
list. The entry is kept on TaxiCode (`taxicode_listing` in `dispatch`). Release order: TaxiCode's `010_listing.sql` and function, migration 097, then functions and pages.

**TaxiCode in a firm's own system (migration 069):** a firm that runs its drivers on its own booking system (BCU London
does) can still add drivers by TaxiCode. The owner makes a key under Settings > Connections > TaxiCode in your own system
(shown once; only its hash is kept) and puts it in that system. The system calls the `taxicode` function with the key in
the `X-TaxiCode-Key` header: `partner_ask {code}` asks the driver exactly as the office would (email, WhatsApp, their
page, same 10 tries an hour), `partner_requests` lists the firm's requests with the driver's details once they say Yes,
`partner_cancel {request}` withdraws one, `partner_location {code, lat, lng, on}` sends a driver's GPS from the firm's own
app (shared with every firm they said Yes to, as below; `on: false` clears it), and `partner_locations` says where the
firm's TaxiCode drivers are now, from whichever firm's app sent it. A Yes also puts the driver on the firm's Drivers list
here. The key only ever reaches that one firm's requests and drivers. `supabase/tests/taxicode_partner.sql` checks it.

**Driver status through TaxiCode (migration 070):** every TaxiCode driver has one status, with a code every system
uses: **OW** open for work, **OJ** on a job, **BY** busy, **OF** offline (the list is in `taxicode_statuses`). It follows
whichever app the driver last used: CabDesk's driver app through the firm's drivers row (available → OW, on a job → OJ,
off today → OF), or a firm's own system with `partner_state {code, state}`. OF clears the shared pin everywhere; a GPS
ping while offline counts as open for work. `partner_locations` gives each joined driver's status as well as where they
are. `supabase/tests/taxicode_status.sql` checks it.

**Driver languages (migration 080):** picked from one list (table `languages`, and `web/languages.js` for the pages;
`supabase/tests/languages.sh` checks they match). It is the same list as General Dispatcher's, so change them together.
A TaxiCode driver ticks theirs in the driver app (Me > Languages, action `langs_save`) or on `taxicode.html`. Their
TaxiCode is the master: the database copies a change to every firm that added them with it, and the office can't change
it on its own copy. Drivers without a TaxiCode are ticked by the office. English is always taken as spoken. Names are
stored ("Polish"); `partner_requests` and `partner_locations` also give a linked system the codes (`lang_codes`: `["en","pl"]`).
`supabase/tests/languages.sql` checks it.

**Live location through TaxiCode:** while a TaxiCode driver is ON in any firm's driver app (or has a job there), their
GPS is also kept on their TaxiCode and copied to their own row at every other firm they said Yes to, so it shows on
each firm's map with no change to the maps. Tapping OFF clears the shared pin everywhere. The driver can switch sharing
off on their TaxiCode page. Only firm rows joined through a Yes take part, so a firm can't point a driver at someone's code.

**More driver tools (migration 071, `_shared/taxicode_more.ts`):** in the driver app, signed in with a TaxiCode.
- *Invite a driver:* each TaxiCode has an invite link (`taxicode.html#r=<invite id>`, never the TaxiCode). Drivers who sign up
  with it are recorded against the inviter; each one whose badge the platform admin checks earns a free month. Admin >
  TaxiCodes shows invites, months earned and used, and a button to record months given.
- *Profile page:* the sticker page (`cab.html`) shows the driver's own photo (private `taxicode-faces` bucket, an hour-long
  link), a few lines about them, passengers' recent good words and a Book me button.
- *Cab upkeep:* service and road tax dates sit with the documents, with the same 30/14/7/1/0-day alerts (app and email).
- *Shared work:* drivers add each other by TaxiCode (the other says yes). An own booking can then be passed to a mate from
  the Diary; it waits in their Diary until they say yes, and can be taken back until then. A driver can show mates where
  they're heading in the Going home box, so the passer sees who is going that way.
- *Receipts and invoices:* a receipt for an own booking or a street job, emailed (Resend) or sent on WhatsApp from the
  phone, at `receipt.html#r=<link>`. Receipts marked with a company's name go on that company's monthly invoice.
  While the TaxiCode server is followed they're made and kept there, and open on TaxiCode's own page.
- *While the TaxiCode server is followed (migration 096, `_shared/taxicode_diary.ts`):* own bookings, favourite passengers and shared work are kept there, with
  the same rules, and reached with the driver's own key, or by a passenger with the sticker. TaxiCode sends no phone alerts, so TaxiDesk collects the ones waiting
  there, after anything a driver or passenger does and every 5 minutes, and checks the flights. It keeps a copy of who shares work with whom (`taxicode_mates`), for
  passing on office jobs (092). Ratings, the profile and the sticker's page are still here. If TaxiCode doesn't answer, the app says so and shows the rest. Release
  order: TaxiCode's `007_diary.sql` and function, `runs_app` for TaxiDesk there, migration 096 here, copy over what's in the tables, then functions and pages.
- *Busy-area alerts:* while ON, the app asks the driver function (`busy`) every 10 minutes: events finishing within the
  hour (Skiddle key), Tube / Elizabeth / Overground / DLR lines suspended or badly delayed (TfL), trains cancelled or late
  at the nearest station. Each item alerts once. Switch off in the Me tab or the 📻 panel.
`supabase/tests/taxicode_more.sql` and `isolation.sql` check it.

**WhatsApp (off until set up):** add these Supabase secrets for the platform's own number (not a firm's line), and
subscribe the number to the same webhook as the firms' lines:
`TAXICODE_PHONE_NUMBER_ID`, `TAXICODE_WA_TOKEN`, optional `TAXICODE_DISPLAY_NUMBER` (shown on the sign-up page) and
`TAXICODE_TEMPLATE` (an approved template with the firm's name as its one body variable and two quick-reply buttons,
Yes and No, for drivers who haven't messaged in 24 hours). A driver texts TAXICODE and gets a sign-up link that uses
the number they messaged from (marked as checked). Texting again gets their code and a fresh private link, which is
how they get back in on a new phone.

**Badge photo and welcome email (migration 049):** the sign-up form asks for an email address and a photo of the
driver's badge. The photo goes in a private bucket only the platform admin can open (Admin > TaxiCodes, where it is
marked checked or rejected). The server then emails the driver their code and their private page link. When a firm
adds a driver by TaxiCode, the driver is also emailed a link to a page with Yes and No for that request (migration 052).
Emails go through Resend from CabDesk itself (`RESEND_API_KEY`, the same key booking emails use, and sender
`TAXICODE_FROM` on a domain verified in Resend, else `BOOKINGS_FROM` or `INVOICE_FROM`; optional `TAXICODE_REPLY_TO`).
Links in them open `taxicode.html` on CabDesk (`TAXICODE_SITE` overrides the site). Fallback only: if Resend isn't set
up or refuses, and `TAXICODE_EMAIL_SECRET` is set, the BCU Lovable app's email sends it. `GET /functions/v1/taxicode`
shows `email_via` and `sender_verified`. Set
`TAXICODE_APP_URL` to the driver app's address to add an "Open the TaxiCode app" button to the email and the driver's
page; change it there at any time, no code change needed. Without it the button is left out. Admin > TaxiCodes has
"Email a new link" to send a driver their code and a new private link.
