# CabDesk WhatsApp Backup (Windows)

A small app for the office PC. It opens WhatsApp Web, signed in with a **second, spare number**, and sends and
receives CabDesk messages when the firm's Meta WhatsApp line is down or not set up.

**Read first:** this is not Meta's official route. WhatsApp's terms don't allow automating an ordinary or Business app
account, and the number can be banned without warning. Never use the number that's on your Meta line (a number on
Meta's line can't sign in to WhatsApp Web anyway). Ask drivers to save the backup number in their contacts.

## Set up (once)

1. In CabDesk: Settings > WhatsApp desktop backup > **Make a key for the PC**. Copy the key (it's shown once).
2. On the PC: run `CabDesk WhatsApp Backup.exe`. Two windows open.
3. In the WhatsApp window, scan the QR code with the backup phone (WhatsApp > Linked devices).
4. In the status window, paste the key and press **Save key**. Within 15 seconds Settings shows **Online**.

Leave the PC on and the app running. Closing a window only hides it; press **Quit backup** to stop. Open the backup
phone at least every two weeks so WhatsApp keeps the PC linked.

## What it does

- Every 15 seconds it checks in with CabDesk and picks up waiting messages. It sends them one at a time with a few
  seconds between each, and reports back whether WhatsApp took each one. A send it isn't sure about is marked
  "unknown" and never sent twice.
- New one-to-one text messages (and a note for voice notes) go to CabDesk's WhatsApp log. Groups, statuses and
  view-once media are ignored. If CabDesk can't be reached, they wait in an encrypted file on the PC.
- The key is stored encrypted with Windows' own per-user protection.

## Build the .exe

Needs Node.js 20 or newer on a Windows PC. In this folder:

```
npm install
npm test
npm run build
```

The portable app is written to `dist/`. `npm start` runs it without building.

Uses [WA-JS](https://github.com/wppconnect-team/wa-js) (Apache-2.0) to read and send messages in WhatsApp Web. If
WhatsApp changes its website and the app stops working, update `@wppconnect/wa-js` in `package.json` and rebuild.
