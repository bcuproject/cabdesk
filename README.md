# CabDesk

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
| `index.html` | Office staff | Jobs and allocation, regular bookings, enquiries and quotes, clients, money owed, live map, reports, drivers and pay statements, driver profiles, WhatsApp log, settings (tariff, auto-offer) |
| `index.html` | Account clients | Their trips, quotes and balance, and a form to ask for a trip (when invited by the firm) |
| `book.html?c=<firm>` | Anyone | The firm's quote request form |
| `driver.html?t=<link>` | Drivers | The job they accepted, with directions, and On my way / Arrived / Passenger on board / Done buttons |

## Server functions (`supabase/functions`)

- `whatsapp`: Meta webhook for every firm (driver accept and decline, customer quote replies, delivery status). No JWT.
- `dispatch`: office actions that send WhatsApp messages (job offers, quotes, line test, cancelling a job, telling the
  customer who their driver is). Needs the user's login.
- `public`: booking form and the driver job page (including the driver's progress taps). No JWT.
- `_shared/notify.ts`: customer updates (driver details, on the way, outside), used by all three. Deploy each function
  with this file included. Updates only go out when the firm switches them on in Settings.

## Setting up

1. **Web hosting:** make the repo public (Settings > General > Danger zone), then Settings > Pages > Source: GitHub Actions.
   The app appears at https://bcuproject.github.io/cabdesk/.
2. **Logins:** in Supabase, Authentication > URL Configuration: set Site URL to the address above and add it to Redirect URLs.
3. **Meta app:** in Supabase, Edge Functions > Secrets, add `META_APP_SECRET` (Meta app > App settings > Basic) and
   `META_VERIFY_TOKEN` (any long random text) and `SITE_URL` = `https://bcuproject.github.io/cabdesk`
   (used for the booking-form and driver-job links in WhatsApp messages).
   For emailed invoices also add `RESEND_API_KEY` (from resend.com, with your sending domain verified) and `INVOICE_FROM`
   (for example `CabDesk Invoices <invoices@yourdomain.co.uk>`). In the Meta app, WhatsApp > Configuration: callback URL
   `https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/whatsapp`, the same verify token, and subscribe to `messages`.
4. **Each firm:** signs up on the site, creates its company, then Settings > WhatsApp line: phone number ID, display number,
   access token, and the names of its approved templates (offer, quote and, for customer updates, update; wording is shown on that page).

## Database changes

Migrations are in `supabase/migrations`, in order. They were applied to the live project with the same contents.
`supabase/tests/isolation.sql` checks firms can't see or change each other's data; `supabase/tests/day_to_day.sql` checks
returns, extras, cancellation fees and driver progress; `supabase/tests/money_and_drivers.sql` checks expired documents
and the credit check; `supabase/tests/map_and_regulars.sql` checks regular bookings and driver locations. All roll back.

When a change needs a migration, release in this order: migration, then the server functions, then the web app
(pushing to main publishes the web app straight away).
