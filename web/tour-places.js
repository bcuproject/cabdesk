// Places of interest near a cab or a phone, for the tourist guide: on the driver's app and passenger screen (driver-app.html), and on the passenger's own phone (cab-tour.js).
// English Wikipedia finds the most places; each is then read from the passenger's own Wikipedia where it has an article,
// otherwise its English lines are translated just before they're read out (the server's translator, a fraction of a penny).
const SKIP = /\b(railway station|tube station|underground station|bus station|overground station|DLR station|tram stop|\(ward\)|constituency|electoral|postcode|list of|parish)\b/i;
const wiki = async (lang, q) => (await (await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&${q}`, { signal: AbortSignal.timeout(10000) })).json()).query ?? {};
const clip = (t) => String(t ?? "").replace(/\s*\([^()]*\)/g, "").replace(/\s+/g, " ").trim().slice(0, 320);
const R = 6371000, rad = (d) => d * Math.PI / 180;
export const metres = (a, b) => Math.hypot(rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2)), rad(b[1] - a[1])) * R;   // [lng, lat]
let sightsLoad = null;
const loadSights = () => sightsLoad ??= import("./london-sights.js").then((m) => m.SIGHTS).catch(() => { sightsLoad = null; return []; });
/** c: {latitude, longitude}. The famous ones first. own: the famous ones in the words of the passenger's own Wikipedia too, for a phone, where nothing can be translated. */
export async function placesNear(c, lang, own = false) {
  const q = await wiki("en", `generator=geosearch&ggscoord=${c.latitude.toFixed(5)}|${c.longitude.toFixed(5)}&ggsradius=1200&ggslimit=20`
    + `&prop=coordinates|pageimages|extracts|langlinks&exintro=1&explaintext=1&exsentences=2&exlimit=20&piprop=thumbnail&pithumbsize=600&colimit=40&lllimit=max${lang === "en" ? "" : `&lllang=${lang}`}`).catch((e) => { if (own) return {}; throw e; });   // on a phone the famous ones are better than nothing
  const famous = await tourSights(c, lang), fam = new Set(famous.map((p) => p.w));
  const places = Object.values(q.pages ?? {}).filter((p) => p.coordinates?.[0] && p.extract && !SKIP.test(p.title) && !fam.has(p.title))
    .map((p) => ({ id: p.pageid, name: p.title.replace(/\s*\(.*?\)\s*$/, ""), lat: p.coordinates[0].lat, lng: p.coordinates[0].lon,
      text: clip(p.extract), img: p.thumbnail?.source ?? null, lang: "en", local: lang === "en" ? null : p.langlinks?.[0]?.["*"] ?? null }));
  const theirs = own ? [...famous, ...places] : places, titles = theirs.filter((p) => p.local).map((p) => p.local);
  if (titles.length) {   // the passenger's own Wikipedia, for the places it has
    const lq = await wiki(lang, `titles=${encodeURIComponent(titles.slice(0, 20).join("|"))}&prop=extracts&exintro=1&explaintext=1&exsentences=2&exlimit=20&redirects=1`).catch(() => ({}));
    const by = new Map(Object.values(lq.pages ?? {}).filter((p) => p.extract).map((p) => [p.title, p.extract]));
    for (const r of lq.redirects ?? []) if (by.has(r.to)) by.set(r.from, by.get(r.to));
    for (const p of theirs) if (p.local && by.has(p.local)) { p.name = p.local.replace(/\s*\(.*?\)\s*$/, ""); p.text = clip(by.get(p.local)); p.lang = lang; }
  }
  return [...famous, ...places];
}
// the famous sights within 2 km, with their photo, exact spot and name in the passenger's language from Wikipedia
async function tourSights(c, lang) {
  const at = [c.longitude, c.latitude], near = (await loadSights()).filter((s) => metres(at, [s.lng, s.lat]) < 2000);
  if (!near.length) return [];
  const q = await wiki("en", `titles=${encodeURIComponent(near.map((s) => s.w).join("|"))}&redirects=1&prop=coordinates|pageimages|langlinks`
    + `&piprop=thumbnail&pithumbsize=600&pilimit=50&colimit=50&lllimit=max${lang === "en" ? "" : `&lllang=${lang}`}`).catch(() => ({}));
  const to = new Map([...(q.normalized ?? []), ...(q.redirects ?? [])].map((r) => [r.from, r.to]));
  const by = new Map(Object.values(q.pages ?? {}).map((p) => [p.title, p]));
  return near.map((s) => {
    let t = s.w; for (let i = 0; i < 3 && to.has(t); i++) t = to.get(t);
    const p = by.get(t) ?? {}, local = lang === "en" ? null : p.langlinks?.[0]?.["*"] ?? null;
    return { id: `s:${s.w}`, w: s.w, star: true, r: s.r, name: (local ?? p.title ?? s.w).replace(/\s*\(.*?\)\s*$/, ""), en: s.w.replace(/\s*\(.*?\)\s*$/, "").replace(/, London$/, ""),
      lat: p.coordinates?.[0]?.lat ?? s.lat, lng: p.coordinates?.[0]?.lon ?? s.lng, text: s.t, img: p.thumbnail?.source ?? null, lang: "en", local };
  });
}
