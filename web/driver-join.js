// Joining a firm from the driver app with the TaxiCode the driver is signed in with (082), such as General Dispatcher, whose
// passengers' calls then ring here (driver-line.js). Shows nothing until a firm lets drivers join this way.
import { askMic } from "./app-call.js";

/** x: { api, esc, toast, joins() → [{company_id, firm}], done(answer) } */
export function makeJoin(x) {
  const card = () => x.joins().map((j) => `<div class="card" data-joincard><h2>Get passenger calls from ${x.esc(j.firm)}</h2>
    <p>Sign up with your TaxiCode, and passengers near you who want a cab can ring you in this app. <b>If you answer a call that comes with a job, the job is yours.</b></p>
    <p>${x.esc(j.firm)} checks your badge first. Calls start after that, while you're ON and free.</p>
    <label class="tog"><input type="checkbox" data-joinok> I agree to share my name, mobile number, badge number, cab and document dates with ${x.esc(j.firm)}, and my location while I'm ON. Passengers looking for a cab see my first name, cab and how far away I am. When I take their job they also see my full name, number, badge, registration and where I am.</label>
    <button class="btn brick bigbtn" data-join="${x.esc(j.company_id)}" disabled style="margin-top:10px;opacity:.5">Sign up</button></div>`).join("");

  function wire(root) {
    root.querySelectorAll("[data-joincard]").forEach((c) => {
      const b = c.querySelector("[data-join]"), ok = c.querySelector("[data-joinok]");
      ok.onchange = () => { b.disabled = !ok.checked; b.style.opacity = ok.checked ? "" : ".5"; };
      b.onclick = async () => {
        b.disabled = true; b.textContent = "Signing up…";
        try {
          await askMic();   // now, so the first ring doesn't stop to ask
          const r = await x.api("tc_join", { company: b.dataset.join });
          x.toast(`You've signed up to ${r.answer.firm}. They'll check your badge next.`); x.done(r);
        } catch (e) { x.toast(e.message, true); b.disabled = false; b.textContent = "Sign up"; }
      };
    });
  }
  return { card, wire };
}
