// The sticker for the back of the cab, A6 (105 × 148 mm), for the driver's own printer or, with 3 mm over on each side to cut off, for a print shop.
// Its code only opens the driver's page (cab.html), so whatever that page learns to do, a sticker that's already printed does too.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const GLOBE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c3.4 3 3.4 16 0 19M12 2.5c-3.4 3-3.4 16 0 19"/></svg>`;
const PIN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s7-7.2 7-12.5a7 7 0 1 0-14 0C5 14.8 12 22 12 22z"/><circle cx="12" cy="9.5" r="2.6"/></svg>`;

/** qr: the code as svg, with no margin. over: millimetres past the cut on each side. */
export function stickerPage({ name, id, qr, over = 0 }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>My cab sticker</title><style>@page{size:${105 + 2 * over}mm ${148 + 2 * over}mm;margin:0}*{box-sizing:border-box}html,body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .s{width:${105 + 2 * over}mm;height:${147.8 + 2 * over}mm;padding:${7 + over}mm ${7 + over}mm ${5 + over}mm;background:#ffcc00;color:#141210;font-family:Arial,"Liberation Sans",sans-serif;text-align:center;display:flex;flex-direction:column;justify-content:space-between;align-items:center;overflow:hidden}
    h1{font-size:33pt;line-height:1;margin:0;letter-spacing:-.5pt}.q{background:#fff;padding:7mm;border-radius:4mm;width:72mm}.q svg{width:100%;height:auto;display:block}
    .go{display:grid;grid-template-columns:1fr 1fr;gap:3mm;width:100%}.go div{border-radius:3mm;padding:2.5mm 2mm;color:#fff;font-size:15pt;font-weight:700;line-height:1.1}.go svg{width:8mm;height:8mm;display:block;margin:0 auto 1mm}.t{background:#1d4ed8}.w{background:#141210}
    .go small{display:block;font-size:7.5pt;font-weight:400;margin-top:1mm;line-height:1.3}p{margin:0;font-size:9.5pt}.n{font-size:13pt;font-weight:700}.i{font-size:7.5pt}</style></head><body>
    <div class="s"><h1>SCAN ME</h1><div class="q">${qr}</div>
    <div class="go"><div class="t">${GLOBE}Translate<small>Traduire · Traducir<br>Übersetzen · Tradurre</small></div><div class="w">${PIN}Where to?<small>Send your destination<br>to your driver</small></div></div>
    <div><p class="n">${esc(name)}</p><p>Scan to check it's your driver</p></div><p class="i">TaxiCode · ${esc(id)}</p></div></body></html>`;
}

/** A slim one, 180 × 40 mm: the most Transport for London's 2016 guidelines allow for a code that isn't round. They need its approval first. */
export function stripPage({ name, id, qr, over = 0 }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>My cab sticker</title><style>@page{size:${180 + 2 * over}mm ${40 + 2 * over}mm;margin:0}*{box-sizing:border-box}html,body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .s{width:${180 + 2 * over}mm;height:${39.8 + 2 * over}mm;padding:${3 + over}mm ${5 + over}mm ${3 + over}mm ${3 + over}mm;background:#ffcc00;color:#141210;font-family:Arial,"Liberation Sans",sans-serif;display:flex;align-items:center;gap:5mm;overflow:hidden}
    .q{background:#fff;padding:3.4mm;border-radius:2mm;width:33.8mm;flex:none}.q svg{width:100%;height:auto;display:block}h1{font-size:21pt;line-height:1.05;margin:0 0 1.5mm}ul{display:flex;gap:6mm;list-style:none;margin:0 0 1.5mm;padding:0;font-size:14pt;font-weight:700}li{display:flex;align-items:center;gap:1.5mm}li svg{width:6mm;height:6mm}p{margin:0;font-size:9pt}</style></head><body>
    <div class="s"><div class="q">${qr}</div><div><h1>Scan to check your driver</h1><ul><li>${GLOBE}Translate</li><li>${PIN}Where to?</li></ul><p>${esc(name)} · TaxiCode ${esc(id)}</p></div></div></body></html>`;
}
