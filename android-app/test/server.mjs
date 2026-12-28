// A stand-in for CabDesk's server while the Android app is checked on a simulated tablet (test/tablet.mjs): one made-up driver, no real
// firm, passenger or job. GET /test/log is what the app sent, /test/offer makes a job offer, and
// /test/ring has the passenger of a job ring, until /test/ringoff.
import { createServer } from "node:http";
const w = { status: "available", offers: [], log: [], ring: null };
const home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: false, jobs: [], offers: w.offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
  callacab: { on: false }, walkie: { on: false }, dispatch: { on: false, ring: w.ring }, lines: { on: false } });
const offer = () => ({ id: "0a0a0a0a-0000-4000-8000-000000000002", ref: "T100", cab: 1, cabs: 1, status: "sent", pickup: "1 Praed Street, London W2 1AA", pickup_lat: 51.5155, pickup_lng: -0.1756, dropoff: "10 Downing Street, London SW1A 2AA",
  vias: [], pickup_at: new Date(Date.now() + 36e5).toISOString(), expires_at: new Date(Date.now() + 9e5).toISOString(), pax: 1, bags: 0, pay_pence: 2350, vip: false });
createServer(async (q, r) => {
  let s = ""; for await (const c of q) s += c;
  const send = (x) => r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*" }).end(JSON.stringify(x));
  if (q.method === "OPTIONS") return send({});
  if (q.url === "/test/log") return send(w.log);
  if (q.url === "/test/offer") { w.offers = [offer()]; return send({ ok: true }); }
  if (q.url === "/test/ring") { w.ring = { id: `0b0b0b0b-0000-4000-8000-${String(Date.now()).slice(-12)}`, job: true, ref: "T100", left: 45, firm: "Test Cabs" }; return send({ ok: true }); }
  if (q.url === "/test/ringoff") { w.ring = null; return send({ ok: true }); }
  let b = {}; try { b = JSON.parse(s); } catch { /* not ours */ }
  if (!q.url.endsWith("/driver")) return send({});
  w.log.push({ at: Date.now(), action: b.action, k: b.k, lat: b.lat, lng: b.lng });
  console.log(new Date().toISOString(), b.action, b.lat ?? "", b.lng ?? "");
  if (b.action === "home") return send(home());
  if (b.action === "ring") return send({ ring: w.ring });
  if (b.action === "status") { w.status = b.on ? "available" : "off today"; return send(home()); }
  return send({ ok: true });
}).listen(8787);
