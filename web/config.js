// Public settings for the web pages. The publishable key is safe in a browser: every table is protected by
// row-level security, so it only ever shows a logged-in user their own company's data.
export const SUPABASE_URL = "https://dbytafxjoxwvwpnhykrr.supabase.co";
export const SUPABASE_KEY = "sb_publishable_wlxqGVAE87-kp7-wi0X56w_CUVeYGMk";
// Optional: a Google Maps Platform browser key with "Places API (New)" on, restricted to this website.
// Leave empty to use the free address suggestions (OpenStreetMap and postcodes.io).
// Where new drivers sign up for a TaxiCode: CabDesk's own page (it sends everything to the taxicode server function).
export const TAXICODE_SIGNUP = "https://cabdesk.im-tech.uk/taxicode.html";
export const GOOGLE_PLACES_KEY = "";
// Booking emails (migration 047): the domain Resend receives email on, e.g. "in.yourdomain.co.uk" or the
// "xxxx.resend.app" one Resend gives you. Each firm's address is bookings-<web name>-<code>@ this. Empty = not set up yet.
export const INBOUND_EMAIL_DOMAIN = "fnonoxa.resend.app";
// Emergency sound recording when a driver holds SOS (sos-rec.js). Keep this false until TfL has said it is OK.
export const SOS_RECORDING = false;
