// The languages a driver can tick and a job can ask for. The database keeps the names (migration 080, table languages) and
// gives linked systems the codes. This is the same list as General Dispatcher's web/languages.js: change them together.
// supabase/tests/languages.sh checks this file against the database's list.
// English isn't in the tick lists: every driver is taken to speak it.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const LANGUAGES = { sq: "Albanian", am: "Amharic", ar: "Arabic", bn: "Bengali", bg: "Bulgarian", zh: "Chinese", hr: "Croatian", cs: "Czech", nl: "Dutch",
  fa: "Farsi", fr: "French", de: "German", el: "Greek", gu: "Gujarati", hi: "Hindi", hu: "Hungarian", it: "Italian", ku: "Kurdish", lv: "Latvian",
  lt: "Lithuanian", ml: "Malayalam", ne: "Nepali", ps: "Pashto", pl: "Polish", pt: "Portuguese", pa: "Punjabi", ro: "Romanian", ru: "Russian",
  sr: "Serbian", sk: "Slovak", so: "Somali", es: "Spanish", sw: "Swahili", ta: "Tamil", te: "Telugu", ti: "Tigrinya", tr: "Turkish", uk: "Ukrainian",
  ur: "Urdu", vi: "Vietnamese", yo: "Yoruba" };
export const MAX_LANGS = 9;   // besides English, on a TaxiCode

const others = (langs) => (langs ?? []).filter((n) => n !== "English");
/** "English, Polish and Urdu" */
export const langWords = (langs) => { const l = ["English", ...others(langs)]; return l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : l[0]; };
/** Tick boxes for a driver's languages. One they already have that isn't in the list keeps its own box. */
export const langBoxes = (langs) => { const have = others(langs), names = Object.values(LANGUAGES);
  return `<div class="langgrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:0 10px">${[...names, ...have.filter((n) => !names.includes(n))]
    .map((n) => `<label style="display:flex;gap:10px;align-items:center;min-height:44px;font-size:15px"><input type="checkbox" name="lang" value="${esc(n)}"${have.includes(n) ? " checked" : ""} style="width:22px;height:22px;flex:none;margin:0;accent-color:var(--brick)"> ${esc(n)}</label>`).join("")}</div>`; };
export const langsTicked = (root) => [...root.querySelectorAll('[name="lang"]:checked')].map((i) => i.value);
/** The choice on a job: "" is any language. */
export const langOptions = (lang) => `<option value="">Any language</option>${[...new Set([...Object.values(LANGUAGES), ...(lang ? [lang] : [])])]
  .map((n) => `<option${n === lang ? " selected" : ""}>${esc(n)}</option>`).join("")}`;
