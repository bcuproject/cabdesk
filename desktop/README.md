# TaxiDesk for Windows

One window with two tabs:

- **Office**: the normal TaxiDesk screens (the same site as https://bcuproject.github.io/cabdesk/).
- **WhatsApp**: WhatsApp Web, signed in with the firm's **second, spare number**.

While it's open, the PC is the firm's **WhatsApp backup**. When a message can't go out on the Meta WhatsApp line
(not set up, down, or outside the 24-hour window), TaxiDesk queues it and this app sends it through the WhatsApp tab.
Replies come back into TaxiDesk's WhatsApp log.

**Read first:** this is not Meta's official route. WhatsApp's terms don't allow automating an ordinary or Business app
account, and the number can be banned without warning. Never use the number that's on your Meta line. Ask drivers to
save the backup number in their contacts.

## Set up (once, on the office PC)

1. Run `TaxiDesk.exe` and sign in on the **Office** tab as the owner.
2. Settings > WhatsApp desktop backup > **Open WhatsApp and scan the QR code**. Scan it with the backup phone
   (WhatsApp > Linked devices > Link a device).
3. Back on Settings, press **Connect this PC**. The panel shows **Online** within 15 seconds.

Leave the PC on with TaxiDesk open (minimised is fine). Open the backup phone at least every two weeks so WhatsApp keeps
the PC linked. The bar at the top shows whether WhatsApp is signed in and how many messages have gone each way.

## AI phone calls (1.0.7 and later)

Switch on in Settings > WhatsApp desktop backup > **AI answers calls to this number** (needs "Read customers' messages"
on too). When a customer calls the backup number, the WhatsApp tab rings as usual for the set number of seconds. If
nobody answers, TaxiDesk's AI answers with a Fish Audio voice, asks for the pickup, destination and time, makes the
request in New jobs, says goodbye and sends the details on WhatsApp as well. Group and video calls, hidden numbers and
anyone the office switched the AI off for are left to ring.

The PC's own microphone and speakers aren't used by the AI: the voice goes straight into the call (WA-JS's virtual
microphone) and the caller's voice is taken straight from it. While the AI is on a call you can still hear the caller
through the PC. `caller.js` does this; `test/caller.test.cjs` checks it against a pretend WhatsApp.

From 1.0.8 the AI's voice plays as it's made, and when TaxiDesk's Fish key allows it the caller's voice is streamed
live to Fish's transcription (`fishlive.cjs`, with a single-use token for each call, so no key is on the PC). Fish
then decides when the caller has finished (not only by silence) and the caller can talk over the AI to interrupt it.

## Jobs to the drivers' group (1.0.18 and later)

Settings > WhatsApp desktop backup > **Drivers' group chat** lists the groups this WhatsApp number is in; the owner picks one. **Send to group
chat** on a job then posts it there, after the office has checked the words. Nothing is posted by itself, and replies in the group
aren't read: the office sees them in WhatsApp and gives the job out. The number must be a member of the group.

## What it does

- Every 15 seconds it checks in with TaxiDesk and picks up waiting messages. It sends them one at a time with a few
  seconds between each, and reports back whether WhatsApp took each one. A send it isn't sure about is marked
  "unknown" and never sent twice.
- New one-to-one text messages (and a note for voice notes) go to TaxiDesk's WhatsApp log. Groups, statuses and
  view-once media are ignored. If TaxiDesk can't be reached, they wait in an encrypted file on the PC.
- The firm's backup key is handed over by the Settings page and stored encrypted with Windows' own per-user
  protection. Only the TaxiDesk page itself can hand it over.

## Build the .exe

Needs Node.js 20 or newer on a Windows PC. In this folder:

```
npm install
npm test
npm run build
```

The portable `TaxiDesk.exe` is written to `dist/`. `npm start` runs it without building.

Uses [WA-JS](https://github.com/wppconnect-team/wa-js) (Apache-2.0) to read and send messages in WhatsApp Web. If
WhatsApp changes its website and the backup stops working, update `@wppconnect/wa-js` in `package.json` and rebuild.
