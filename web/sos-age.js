// For an SOS, in the office app and the driver app. Its own file, so a browser holding an older lib.js still opens the app.
/** How old a position is, once that matters (2 minutes): "12 minutes old", or "" while it's fresh. */
export const oldPlace = (iso, now = Date.now()) => { const m = iso ? Math.floor((now - new Date(iso)) / 60000) : 0; return m < 2 ? "" : m < 60 ? `${m} minutes old` : `${Math.floor(m / 60)} h ${m % 60} min old`; };
