// A stand-in for CabDesk's server while the Android app is checked on a simulated tablet (test/tablet.mjs): one made-up driver, no real
// firm, passenger or job. GET /test/log is what the app sent, /test/offer makes a job offer, and
// /test/ring has the passenger of a job ring, until /test/ringoff. /test/jobs?mins=32,33 books jobs for then, /test/jobs?drop=0 takes the first one away, and
// /test/late is a General Dispatcher job that is running late. /test/gd?offer, /test/gd?call and /test/gd?inbox are its job offer, a passenger's call and a job in
// the inbox, until /test/gd.
import { createServer } from "node:http";
const w = { status: "available", offers: [], log: [], ring: null, jobs: [], late: false, gd: null };
const LINE = "0c0c0c0c-0000-4000-8000-000000000003";
const gd = (kind) => w.gd?.kind === kind && !w.gd.over, trip = () => ({ ref: `T${w.gd?.id.slice(-6) ?? 400}`, status: "allocated", on_way: true, pickup: "1 Praed Street, London W2 1AA", pickup_lat: 51.5155, pickup_lng: -0.1756, dropoff: "10 Downing Street, London SW1A 2AA", pickup_at: new Date(Date.now() + 6e5).toISOString(), price_kind: "fixed", price_pence: 2350, people: 1 });
const home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: false, jobs: w.jobs, leave: [], offers: w.offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
  callacab: { on: false }, walkie: { on: false }, dispatch: gd("offer") || gd("inbox") ? { on: true, waiting: gd("offer") ? [w.gd.id] : [], inbox: gd("inbox") ? "inbox-line" : null, ring: w.ring } : { on: false, ring: w.ring },
  lines: w.late ? { on: true, agreed: false, calls: [LINE] } : gd("call") ? { on: true, agreed: true, calls: [w.gd.id] } : { on: false } });
const offer = () => ({ id: "0a0a0a0a-0000-4000-8000-000000000002", ref: "T100", cab: 1, cabs: 1, status: "sent", pickup: "1 Praed Street, London W2 1AA", pickup_lat: 51.5155, pickup_lng: -0.1756, dropoff: "10 Downing Street, London SW1A 2AA",
  vias: [], pickup_at: new Date(Date.now() + 36e5).toISOString(), expires_at: new Date(Date.now() + 9e5).toISOString(), pax: 1, bags: 0, pay_pence: 2350, vip: false });
createServer(async (q, r) => {
  let s = ""; for await (const c of q) s += c;
  const send = (x) => r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*" }).end(JSON.stringify(x));
  if (q.method === "OPTIONS") return send({});
  if (q.url === "/test/log") return send(w.log);
  if (q.url === "/test/offer") { w.offers = [offer()]; return send({ ok: true }); }
  if (q.url.startsWith("/test/jobs")) {
    const u = new URL(q.url, "http://x"), drop = u.searchParams.get("drop");
    if (drop !== null) w.jobs.splice(Number(drop), 1);
    else w.jobs = u.searchParams.get("mins").split(",").filter(Boolean).map((m, i) => ({ ...offer(), id: `0d0d0d0d-0000-4000-8000-${String(Date.now() + i).slice(-12)}`, ref: `T20${i}`, status: "allocated", pickup_at: new Date(Date.now() + m * 60000).toISOString() }));
    return send(w.jobs);
  }
  if (q.url.startsWith("/test/late")) { w.late = !q.url.endsWith("off"); return send({ ok: true }); }
  if (q.url.startsWith("/test/gd")) { const kind = q.url.split("?")[1]; w.gd = kind ? { kind, id: `0e0e0e0e-0000-4000-8000-${String(Date.now()).slice(-12)}`, status: "waiting", started: false } : null; return send({ ok: true }); }
  if (q.url === "/test/nooffer") { w.offers = []; return send({ ok: true }); }
  if (q.url === "/test/ring") { w.ring = { id: `0b0b0b0b-0000-4000-8000-${String(Date.now()).slice(-12)}`, job: true, ref: "T100", left: 45, firm: "Test Cabs" }; return send({ ok: true }); }
  if (q.url === "/test/ringoff") { w.ring = null; return send({ ok: true }); }
  let b = {}; try { b = JSON.parse(s); } catch { /* not ours */ }
  if (q.url.endsWith("/driver-line")) { w.log.push({ at: Date.now(), action: `line ${b.action}`, lat: b.lat, lng: b.lng });
    if (b.line === "inbox-line") return send({ ok: true, jobs: gd("inbox") ? [{ ...trip(), id: w.gd.id, booked_at: new Date().toISOString() }] : [] });
    if (b.line === "call-line") return gd("call") ? send({ ok: true, call: { status: b.action === "answer" ? "answered" : "ringing", mins: 4 }, job: { ...trip(), status: b.action === "answer" ? "allocated" : "offered" } }) : send({ ok: true, call: { status: "over" }, job: null });
    if (b.line === "offer-line") {
      if (!w.gd) return send({ ok: true, offer: { status: "gone" }, job: null });
      if (b.action === "heard") w.gd.started = true; if (b.action === "accept") w.gd.status = "accepted"; if (b.action === "decline") w.gd.status = "declined";
      return send({ ok: true, offer: { status: w.gd.status, left: 30, started: w.gd.started, km: 1.2 }, job: trip() });
    }
    return send({ ok: true, job: { ref: "T300", status: "allocated", on_way: true, pickup_at: new Date(Date.now() + 6e5).toISOString(), pickup: "1 Praed Street", late: { mins: 12, n: 1, at: new Date(Date.now() + 132e4).toISOString() } } }); }
  if (!q.url.endsWith("/driver")) return send({});
  w.log.push({ at: Date.now(), action: b.action, k: b.k, lat: b.lat, lng: b.lng, dispatch: b.dispatch, can_ring: b.can_ring, to: b.to, id: b.id });
  console.log(new Date().toISOString(), b.action, b.lat ?? "", b.lng ?? "");
  if (b.action === "home") return send(home());
  if (b.action === "offer_get") return send({ offers: gd("offer") ? [{ id: w.gd.id, line: "offer-line", firm: "Test Cabs" }] : [] });
  if (b.action === "line_set") { if (w.gd?.id === b.id && ["over", "answered"].includes(b.to)) w.gd.over = true; return send({ ok: true }); }
  if (b.action === "line_get" && gd("call")) return send({ calls: [{ id: w.gd.id, line: "call-line", answered: false, at: new Date().toISOString() }] });
  if (b.action === "line_get") return send({ calls: w.late ? [{ id: LINE, line: "test-line", answered: true, at: new Date().toISOString() }] : [] });
  if (b.action === "ring") return send({ ring: w.ring });
  if (b.action === "status") { w.status = b.on ? "available" : "off today"; return send(home()); }
  return send({ ok: true });
}).listen(8787);
