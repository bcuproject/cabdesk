// Setting up a SumUp Solo in the driver app, one step on screen at a time: log in with SumUp, pair the Solo with the code
// it shows, then check it's on and take a £1 test. The server side is _shared/sumup.ts. sumup.html shares the pairing steps.

export const SOLO_ONLY = "It has to be the SumUp Solo, the one with its own screen. The Solo Lite and the Air can't take payments sent from the app.";
/** How to get the code from the Solo. */
export const PAIR_HOW = `<ol class="cpsteps"><li>Turn the Solo on. If you're logged in on it, log out first.</li>
  <li>Open its menu and tap:<div class="solopath"><b>Connections</b><i>›</i><b>API</b><i>›</i><b>Connect</b></div></li>
  <li>Type the code it shows. You have 5 minutes.</li></ol>`;

/** Which step the driver is on: 1 log in, 2 pair, 3 check and test. */
export const stepOf = (c) => (!c?.linked ? 1 : !c.reader ? 2 : 3);
/** What SumUp says about the Solo (card_solo), in words. */
export function soloSays(r) {
  if (r.gone) return { ok: false, text: "SumUp can't find this Solo any more. Pair it again below." };
  if (r.waiting) return { ok: false, text: "The Solo hasn't finished pairing. Look at its screen, then check again." };
  if (r.online === null) return { ok: null, text: "SumUp couldn't say if the Solo is on. Try the £1 test." };
  if (!r.online) return { ok: false, text: "The Solo is off or has no signal. Turn it on, wait a minute, then check again." };
  return { ok: true, text: `The Solo is on and ready.${r.battery == null ? "" : ` Battery ${r.battery}%.`}` };
}

export function makeSolo({ $, api, S, esc, toast, sheet, native, test }) {
  let seen = null;   // the last check, for the Solo on screen
  const key = "sup_sk_", keyForm = `<ol class="cpsteps"><li>Log in to <b>me.sumup.com</b>.</li><li>Go to <b>Profile › Settings › Developer settings › API keys</b> and make a key.</li><li>Paste it here. It's never shown again.</li></ol>
      <form id="cpkey" class="cpform"><input name="key" aria-label="SumUp API key" placeholder="${key}…" autocomplete="off" autocapitalize="off" spellcheck="false" required><button class="btn brick">Link</button></form>`;
  /** For a driver who logged in with SumUp: their own key as well, which SumUp needs for payment links. Their Solo stays paired. */
  function addKey() {
    sheet(`<div class="cphd"><b>Switch on payment links</b><button class="btn alt" id="cpx">Close</button></div><p>SumUp needs a key from your own account. You only do this once, and the money still goes straight to you.</p>${keyForm}`);
    wire();
  }
  function open() {
    const c = S.card ?? {}, at = stepOf(c);
    if (seen && seen.reader !== c.reader) seen = null;
    const bar = `<ol class="solosteps">${["Log in", "Pair", "Test"].map((n, i) => `<li class="${i + 1 < at ? "done" : i + 1 === at ? "on" : ""}"${i + 1 === at ? ` aria-current="step"` : ""}><i>${i + 1 < at ? "✓" : i + 1}</i>${n}</li>`).join("")}</ol>`;
    const pair = `<form id="cppair" class="cpform"><input name="code" aria-label="Code on the Solo" placeholder="Code on the Solo" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" required style="text-transform:uppercase"><button class="btn ${at === 2 ? "brick" : "alt"}">Pair</button></form>`;
    const says = seen && soloSays(seen);
    const body = at === 1 ? `<h3>Log in to your own SumUp account</h3><p>Fares go straight to your SumUp account. The app never sees your password.</p>
        ${c.oauth ? `<button class="btn brick bigbtn" id="cpoauth">Log in with SumUp</button><p class="note">No account yet? Make one at sumup.com first, then come back here.</p><p class="note">${SOLO_ONLY}</p><details><summary class="note">Use a SumUp API key instead</summary>${keyForm}</details>` : keyForm}`
      : at === 2 ? `<h3>Pair your Solo</h3>${PAIR_HOW}${pair}<p class="note">${SOLO_ONLY}</p>`
      : `<h3>Test your Solo</h3><p>${esc(c.reader)} is paired with ${esc(c.account)}.</p>
        ${says ? `<p class="solosays ${says.ok ? "ok" : says.ok === false ? "bad" : ""}" role="status">${esc(says.text)}</p>` : ""}
        <button class="btn ${says?.ok ? "alt" : "brick"} bigbtn" id="cpcheck">${says ? "Check again" : "Check my Solo is on"}</button>
        ${c.ready ? `<button class="btn ${says?.ok ? "brick" : "alt"} bigbtn" id="cptest">Take a £1 test payment</button><p class="note">Use your own card. It's a real £1, and you can refund it in the SumUp app.</p>` : `<p class="note">Card payments switch on soon.</p>`}
        <details${seen?.gone ? " open" : ""}><summary class="note">Pair a different Solo</summary>${PAIR_HOW}${pair}</details>`;
    sheet(`<div class="cphd"><b>Set up card payments</b><button class="btn alt" id="cpx">Close</button></div>${bar}${body}${at > 1 ? `<p class="note">${c.oauth ? `<a href="#" id="cpoauth">Log in with SumUp again</a> · ` : ""}<a href="#" id="cpunlink">Unlink my SumUp account</a></p>` : ""}`);
    wire();
  }
  function wire() {
    const send = async (f, action, body, done) => { const b = f.querySelector("button"); b.disabled = true;
      try { S.card = await api(action, body); seen = null; toast(done); open(); } catch (e) { toast(e.message, true); b.disabled = false; } };
    const click = (id, fn) => $(id)?.addEventListener("click", async (e) => { e.preventDefault(); const b = e.currentTarget; b.disabled = true; try { await fn(b); } catch (er) { toast(er.message, true); b.disabled = false; } });
    click("#cpoauth", async () => { location.href = (await api("card_oauth_start", { from: native ? "app" : "web" })).url; });   // SumUp sends them back to sumup.html (or into this app)
    $("#cpkey")?.addEventListener("submit", (e) => { e.preventDefault(); send(e.target, "card_link", { key: e.target.key.value.trim() }, "SumUp linked ✅"); });
    $("#cppair")?.addEventListener("submit", (e) => { e.preventDefault(); send(e.target, "card_pair", { code: e.target.code.value.trim() }, "Solo paired ✅"); });
    click("#cpcheck", async (b) => { b.textContent = "Checking…"; const reader = S.card?.reader;
      try { seen = { ...(await api("card_solo")), reader }; } finally { if ($("#cpcheck") === b) open(); } });
    click("#cptest", test);
    click("#cpunlink", async () => { if (!confirm("Unlink your SumUp account? You can't take cards until you link it again.")) return; S.card = await api("card_unlink"); toast("SumUp unlinked"); open(); });
  }
  return { open, addKey };
}
