-- Run in the SQL editor: two companies in one transaction, rolled back at the end. Every "B ..." line must say 0 or blocked.
-- Needs migrations up to 013 (cancel, returns, extras, driver steps, rota) 021 (driver app), 022 (drivers price enquiries)
-- 023 (demo mode), 024 (the office gives jobs out), 026 (WhatsApp desktop backup), 027 (vias), 029 (airport fees)
-- 032 (the customer's booking page), 034 (boss picks first), 035 (the platform admin's map of every firm's drivers)
-- 037 (TaxiCode), 039 (saved customers with their own booking link), 040 (boarding cards and live flight status)
-- 042 (flight delays on airport pickups), 044 (driver SOS), 045 (card payments), 046 (price changes), 047 (booking emails), 048 (connected mailboxes)
-- 049 (TaxiCode badge photos and welcome email), 052 (the admin emails a TaxiCode driver a new link), 053 (map data)
-- 064 (one driver app: signed in with a TaxiCode, a driver sees every firm they said yes to, and no other)
-- 065 (the driver app answers firms asking to add them), 067 (Log in with SumUp), 068 (passenger screen adverts), 072 (passenger talks from their phone), 073 (quick phrases), 074 (TaxiCode perks), 076 (rank reports)
-- and 070 (TaxiCode driver tools: reminder times, own bookings, sticker favourites and ratings, earnings log).
begin;
-- Driver details are kept on TaxiCode once that's switched on (088). This lets the made-up drivers in, for this rolled-back transaction only.
select set_config('taxidesk.mirror', 'on', true);
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated; grant usage on sequence t_out_i_seq to authenticated;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; da uuid; db uuid; acc uuid; e uuid; bk uuid; cab uuid; k int; akey text; e2 uuid; eb uuid; bb uuid; de uuid; dj uuid; rkey text; qa uuid; qref text;
  tcj jsonb; tcr uuid; rba uuid; rbb uuid; own uuid; pj jsonb; sca uuid; stok uuid; sos uuid; cpay uuid; ekey text; etok uuid; eref text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,badge_years,lat,lng) values (ca,'Alan A','447700900001',4.9,12,51.51,-0.15) returning id into da;
  insert into driver_rota (company_id,driver_id,kind,note,starts_at,ends_at) values (ca,da,'holiday','Spain',now(),now()+interval '7 days');
  insert into accounts (company_id,alias,kind) values (ca,'Falcon','VIP') returning id into acc;
  insert into account_private (account_id,company_id,real_name) values (acc,ca,'Famous Actor');
  insert into enquiries (company_id,account_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name,vias)
    values (ca,acc,'The Dorchester','Heathrow T5',now()+interval '1 day',3,2,24000,'Assistant','{"Claridge''s W1K 4HR"}') returning id into e;
  bk := book_enquiry(e);
  select bc.id into cab from booking_cabs bc where bc.booking_id = bk and bc.n = 1;
  select count(*) into k from cab_matches(cab);
  insert into t_out(k,v) values ('A sees own matches', k::text);
  akey := make_driver_app_link(da);
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (ca,'Savoy','Gatwick',now()+interval '2 days',1,1,'Client') returning id into e2;
  perform ask_drivers(e2, array[da], 5000, 30);
  select id into eb from enquiry_bids where enquiry_id = e2;
  insert into t_out(k,v) select 'A sees own app links (1)', count(*)::text from driver_app_keys;
  rkey := make_wa_relay_key(ca);
  reset role;   -- messages are only ever queued by the server
  insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900001', 'Job offer', 'offer');
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own desktop backup (1) and outbox (1)', (select count(*) from wa_relays)||' and '||(select count(*) from wa_outbox);
  de := (demo_step(ca, 'enquiry')->>'enquiry')::uuid;
  perform demo_step(ca, 'ask', de);
  dj := (demo_step(ca, 'job')->>'booking')::uuid;
  reset role;   -- the public booking form goes through the server
  qref := public_enquiry('acme-cabs', '{"contact_name":"Web Customer","contact_phone":"07700900123","pickup":"Ritz W1J 9BR","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z"}');
  qa := public_track_token('acme-cabs', qref);
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A form request has its own page (1)', count(*)::text from enquiries where track_token = qa;
  update drivers set sees_new_jobs = true where id = da;   -- A's owner makes Alan the boss (034)
  insert into t_out(k,v) select 'A ticks own boss driver (1)', count(*)::text from drivers where sees_new_jobs;
  reset role;   -- a driver signs up for a TaxiCode (037) through the server, then A asks to add them
  tcj := taxicode_register('{"name":"Tess TaxiCode","phone":"447700900444"}');
  perform set_config('role','authenticated',true);
  tcr := (taxicode_ask(ca, tcj->>'code')->>'id')::uuid;
  insert into t_out(k,v) select 'A sees own TaxiCode request (1)', count(*)::text from taxicode_requests;
  insert into saved_customers (company_id,name,phone,usual_pickup,notes) values (ca,'Sarah Saved','447700900321','10 Downing St','Front seat')
    returning id, link_token into sca, stok;   -- a saved customer with their own booking link (039)
  reset role;
  perform public_customer_enquiry(stok, '{"pickup":"10 Downing St","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z"}');
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own saved customer and link request (1 and 1)', (select count(*) from saved_customers)||' and '||(select count(*) from enquiries where customer_id = sca);
  reset role;   -- the server keeps the customer's boarding card details and the live flight status (040)
  perform public_flight_info('acme-cabs', qref, '{"flight":"BA553","date":"2026-11-29","to_iata":"LHR","arr_time":"16:35"}');
  insert into flight_status (company_id, flight, flight_date, info) values (ca, 'BA553', '2026-11-29', '{"status":"Landed"}');
  insert into flight_watch (booking_id, company_id, flight, first_pickup, our_pickup, moved_min) values (bk, ca, 'BA553', now(), now(), 40);   -- 042
  insert into flight_suggestions (company_id, wa_id, code, to_name) values (ca, '447700900321', 'isotestcode1', 'Italy');   -- 043
  insert into driver_alerts (company_id, driver_id, lat, lng) values (ca, da, 51.51, -0.15) returning id into sos;   -- 044 (the driver server function writes it)
  insert into driver_sumup (company_id, driver_id, api_key, merchant_code) values (ca, da, 'sup_sk_isotestkey123', 'MISOTEST');   -- 045 (server only)
  insert into sumup_oauth_states (state, company_id, driver_id) values ('isoteststate067', ca, da);   -- 067 (server only)
  insert into card_payments (company_id, driver_id, cab_id, amount_pence, status) values (ca, da, cab, 4250, 'paid') returning id into cpay;
  -- 047: a booking email read by the email server function: its log, the conversation and the request it made
  insert into enquiries (company_id, source, contact_name, contact_email, pickup, dropoff, pickup_at)
    values (ca, 'email', 'Email Customer', 'guest@example.com', 'Savoy WC2R 0EZ', 'Heathrow T5', '2099-01-02T09:00:00Z') returning track_token, ref into etok, eref;
  insert into email_log (company_id, direction, address, subject, outcome, refs, resend_id) values (ca, 'in', 'guest@example.com', 'Cab please', 'request', array[eref], 'isotest-email-1');
  insert into email_chats (company_id, address, state) values (ca, 'guest@example.com', '{"draft":null}');
  select email_key into ekey from companies where id = ca;
  perform save_mail_account(ca, 'bookings@acme.example', 'bookings@acme.example', 'imap.acme.example', 'smtp.acme.example', 'isotest-app-password', 1, 10);   -- 048: A connects its mailbox
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own flight watch (1)', count(*)::text from flight_watch;
  insert into t_out(k,v) select 'A sees own flight suggestion (1)', count(*)::text from flight_suggestions;
  insert into t_out(k,v) select 'A sees own driver SOS (1)', count(*)::text from driver_alerts;
  insert into t_out(k,v) select 'A sees own card payment (1)', count(*)::text from card_payments;
  perform change_cab_price(cab, 12345, 9876, 'Isolation test');   -- 046
  insert into t_out(k,v) select 'A sees own price change (1)', count(*)::text from cab_price_changes;
  insert into t_out(k,v) select 'A sees own booking email (1)', count(*)::text from email_log;
  begin insert into t_out(k,v) select 'A office reads email conversations', count(*)::text from email_chats;
  exception when others then insert into t_out(k,v) values ('A office reads email conversations (server only)','blocked'); end;
  begin insert into email_log (company_id, direction, subject) values (ca, 'in', 'typed by the office'); insert into t_out(k,v) values ('A office writes the email log (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office writes the email log (server only)','blocked'); end;
  insert into t_out(k,v) select 'A email request has its own page (1)', count(*)::text from enquiries where track_token = etok;
  begin insert into t_out(k,v) select 'A office reads a driver SumUp key', count(*)::text from driver_sumup;
  exception when others then insert into t_out(k,v) values ('A office reads a driver SumUp key (server only)','blocked'); end;
  begin insert into t_out(k,v) select 'A office reads a SumUp login in progress', count(*)::text from sumup_oauth_states;
  exception when others then insert into t_out(k,v) values ('A office reads a SumUp login in progress (server only)','blocked'); end;
  begin insert into sumup_oauth_states (state, company_id, driver_id) values ('isotestforged067', ca, da); insert into t_out(k,v) values ('A office starts a SumUp login for a driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office starts a SumUp login for a driver (server only)','blocked'); end;
  insert into t_out(k,v) select 'A sees own flight status (1) and boarding card (BA553)',
    (select count(*) from flight_status)||' and '||coalesce((select flight_info->>'flight' from enquiries where ref = qref), 'none');

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  -- the customer's booking page (032)
  select count(*) into k from enquiries where track_token is not null;
  insert into t_out(k,v) values ('B sees A booking page codes', k::text);
  begin perform public_track(qa); insert into t_out(k,v) values ('B read A booking page (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A booking page (server only)','blocked'); end;
  begin perform public_track_token('acme-cabs', qref); insert into t_out(k,v) values ('B get A page code (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B get A page code (server only)','blocked'); end;
  begin perform public_demo_pay(qa); insert into t_out(k,v) values ('B mark A booking paid (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B mark A booking paid (server only)','blocked'); end;
  select count(*) into k from enquiries where demo_paid_at is not null;
  insert into t_out(k,v) values ('B sees A demo payments', k::text);
  cb := create_company('Royal Cars','royal-cars');
  insert into drivers (company_id,name,phone) values (cb,'Bob B','447700900001') returning id into db;
  insert into t_out(k,v) select 'B sees companies (1 = own)', count(*)::text from companies;
  insert into t_out(k,v) select 'B sees A booking emails', count(*)::text from email_log;
  insert into t_out(k,v) select 'B sees A connected mailbox', count(*)::text from mail_accounts;
  begin perform * from mail_account_of(ca); insert into t_out(k,v) values ('B read A mailbox password (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A mailbox password (server only)','blocked'); end;
  begin perform save_mail_account(ca, 'spy@b.example', 'spy@b.example', 'imap.b.example', null, 'x', 1, 0); insert into t_out(k,v) values ('B swap A mailbox for its own','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B swap A mailbox for its own','blocked'); end;
  begin perform mail_account_seen(ca, 1, 999); insert into t_out(k,v) values ('B move A inbox position','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B move A inbox position','blocked'); end;
  begin perform disconnect_mail_account(ca); insert into t_out(k,v) values ('B disconnect A mailbox','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B disconnect A mailbox','blocked'); end;
  begin insert into t_out(k,v) select 'B reads email conversations', count(*)::text from email_chats;
  exception when others then insert into t_out(k,v) values ('B reads email conversations (server only)','blocked'); end;
  begin insert into email_log (company_id, direction, subject) values (ca, 'in', 'planted by B'); insert into t_out(k,v) values ('B plant an email in A log','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B plant an email in A log','blocked'); end;
  begin perform new_email_key(ca); insert into t_out(k,v) values ('B change A email address','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A email address','blocked'); end;
  begin update companies set email_key = 'stolen123' where id = cb; insert into t_out(k,v) values ('B pick own email code','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick own email code','blocked'); end;
  insert into t_out(k,v) select 'B sees A email code', count(*)::text from companies where email_key = ekey;
  insert into t_out(k,v) select 'B sees drivers (own only)', string_agg(name, ',') from drivers;
  insert into t_out(k,v) select 'B sees accounts', count(*)::text from accounts;
  insert into t_out(k,v) select 'B sees A private', count(*)::text from account_private;
  insert into t_out(k,v) select 'B sees bookings', count(*)::text from bookings;
  insert into t_out(k,v) select 'B matches on A cab', count(*)::text from cab_matches(cab);
  begin perform allocate_cab(cab, db); insert into t_out(k,v) values ('B allocate A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B allocate A cab','blocked: '||sqlerrm); end;
  begin insert into drivers (company_id,name,phone) values (ca,'Spy','447700900999'); insert into t_out(k,v) values ('B insert into A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B insert into A','blocked'); end;
  update drivers set rating = 1 where id = da; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B update A driver rows', k::text);
  begin update drivers set company_id = ca where id = db; insert into t_out(k,v) values ('B move own driver to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B move own driver to A','blocked'); end;
  begin perform set_whatsapp_line(ca,'1234567','x','tok'); insert into t_out(k,v) values ('B set A line','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B set A line','blocked'); end;
  begin perform line_for('1'); insert into t_out(k,v) values ('B read tokens','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read tokens','blocked'); end;
  begin perform cancel_booking(bk, 0, 'x'); insert into t_out(k,v) values ('B cancel A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B cancel A job','blocked'); end;
  begin perform add_return(bk, now()+interval '3 days', 100); insert into t_out(k,v) values ('B add return to A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add return to A job','blocked'); end;
  begin perform add_extra(cab, 'parking', 500); insert into t_out(k,v) values ('B add extra to A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add extra to A cab','blocked'); end;
  begin perform add_extra(cab, 'airport_fee', 700); insert into t_out(k,v) values ('B add airport fee to A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add airport fee to A cab','blocked'); end;
  begin perform remove_extra(cab, 0); insert into t_out(k,v) values ('B remove A extra','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B remove A extra','blocked'); end;
  begin perform mark_no_show(cab); insert into t_out(k,v) values ('B no-show A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B no-show A cab','blocked'); end;
  begin perform driver_step(gen_random_uuid(), 'done'); insert into t_out(k,v) values ('B driver steps (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B driver steps (server only)','blocked'); end;
  begin perform customer_update_info(ca, cab); insert into t_out(k,v) values ('B read A customer phone','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A customer phone','blocked'); end;
  select count(*) into k from bookings where return_of is not null;
  insert into t_out(k,v) values ('B sees A returns', k::text);
  insert into t_out(k,v) select 'B sees A stops', count(*)::text from bookings where cardinality(vias) > 0;
  update bookings set vias = '{"Spy St SW1A 1AA"}' where id = bk; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B change A stops', k::text);
  begin insert into bookings (company_id,alias,pickup,dropoff,pickup_at,enquiry_id) values (cb,'X','a','b',now()+interval '1 day',e);
    insert into t_out(k,v) select 'B copy A stops into own job', 'ALLOWED! ' || count(*) from bookings where cardinality(vias) > 0;
  exception when others then insert into t_out(k,v) values ('B copy A stops into own job','blocked: '||sqlerrm); end;
  begin insert into bookings (company_id,alias,pickup,dropoff,pickup_at,return_of) values (cb,'X','a','b',now()+interval '1 day',bk);
    insert into t_out(k,v) select 'B copy A stops as a return', 'ALLOWED! ' || count(*) from bookings where cardinality(vias) > 0;
  exception when others then insert into t_out(k,v) values ('B copy A stops as a return','blocked: '||sqlerrm); end;
  insert into t_out(k,v) select 'B sees A rota', count(*)::text from driver_rota;
  insert into t_out(k,v) select 'B sees A rota page', count(*)::text from rota_period(ca, now(), now()+interval '7 days');
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,da,'other',now(),now()+interval '1 hour'); insert into t_out(k,v) values ('B add to A rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add to A rota','blocked'); end;
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (cb,da,'other',now(),now()+interval '1 hour'); insert into t_out(k,v) values ('B put A driver on own rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B put A driver on own rota','blocked'); end;
  -- driver app
  insert into t_out(k,v) select 'B sees A app links', count(*)::text from driver_app_keys;
  begin perform make_driver_app_link(da); insert into t_out(k,v) values ('B make link for A driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make link for A driver','blocked'); end;
  begin perform stop_driver_app(da); insert into t_out(k,v) values ('B turn off A driver app','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B turn off A driver app','blocked'); end;
  begin perform key_hash from driver_app_keys; insert into t_out(k,v) values ('B read link hashes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read link hashes','blocked'); end;
  begin insert into driver_app_keys (company_id,driver_id,key_hash) values (ca,da,'x'); insert into t_out(k,v) values ('B add link to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add link to A','blocked'); end;
  begin perform count(*) from driver_push; insert into t_out(k,v) values ('B read phone alerts','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read phone alerts','blocked'); end;
  begin perform driver_by_key(akey); insert into t_out(k,v) values ('B sign in with A key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B sign in with A key (server only)','blocked'); end;
  -- WhatsApp desktop backup
  insert into t_out(k,v) select 'B sees A desktop backup', count(*)::text from wa_relays;
  insert into t_out(k,v) select 'B sees A outbox', count(*)::text from wa_outbox;
  begin perform make_wa_relay_key(ca); insert into t_out(k,v) values ('B make backup key for A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make backup key for A','blocked'); end;
  begin perform stop_wa_relay(ca); insert into t_out(k,v) values ('B disconnect A backup','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B disconnect A backup','blocked'); end;
  begin perform set_wa_group(ca, '120363000000000009@g.us', 'B group'); insert into t_out(k,v) values ('B choose A group chat','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B choose A group chat','blocked'); end;
  begin perform key_hash from wa_relays; insert into t_out(k,v) values ('B read backup key hashes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read backup key hashes','blocked'); end;
  begin insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900009', 'spam', 'x'); insert into t_out(k,v) values ('B queue message on A backup','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B queue message on A backup','blocked'); end;
  begin perform wa_relay_by_key(rkey); insert into t_out(k,v) values ('B sign in with A backup key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B sign in with A backup key (server only)','blocked'); end;
  begin perform wa_outbox_take(ca, 10); insert into t_out(k,v) values ('B take A outbox (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B take A outbox (server only)','blocked'); end;
  begin perform driver_home(ca, da); insert into t_out(k,v) values ('B read A driver app (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A driver app (server only)','blocked'); end;
  begin perform driver_cab_step(ca, da, cab, 'done'); insert into t_out(k,v) values ('B app step on A cab (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B app step on A cab (server only)','blocked'); end;

  -- the boss picks first (034)
  insert into t_out(k,v) select 'B sees A boss driver', count(*)::text from drivers where sees_new_jobs;
  update drivers set sees_new_jobs = false where id = da; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B untick A boss', k::text);
  begin perform boss_jobs(ca, da); insert into t_out(k,v) values ('B read A boss list (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A boss list (server only)','blocked'); end;
  begin perform boss_allocate(ca, da, cab, db); insert into t_out(k,v) values ('B give A job as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A job as boss (server only)','blocked'); end;
  begin perform boss_give_offer(ca, da, gen_random_uuid()); insert into t_out(k,v) values ('B give A offer as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A offer as boss (server only)','blocked'); end;
  begin perform boss_matches(ca, da, cab); insert into t_out(k,v) values ('B A matches as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B A matches as boss (server only)','blocked'); end;
  begin perform boss_ask(ca, da, e2, 5000); insert into t_out(k,v) values ('B ask A drivers as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask A drivers as boss (server only)','blocked'); end;
  begin perform boss_pick_prices(ca, da, e2, array[eb]); insert into t_out(k,v) values ('B pick A price as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick A price as boss (server only)','blocked'); end;

  -- drivers pricing enquiries
  insert into t_out(k,v) select 'B sees A driver prices', count(*)::text from enquiry_bids;
  begin perform ask_drivers(e2, array[db], 100, 30); insert into t_out(k,v) values ('B ask drivers on A enquiry','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask drivers on A enquiry','blocked'); end;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (cb,'X','Y',now()+interval '2 days',1,1,'Z') returning id into bb;
  insert into t_out(k,v) values ('B ask A drivers on own enquiry (0)', ask_drivers(bb, array[da], 100, 30)::text);
  begin perform pick_bid(eb, true); insert into t_out(k,v) values ('B pick A driver price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick A driver price','blocked'); end;
  begin insert into enquiry_bids (company_id,enquiry_id,driver_id,offer_pence,expires_at) values (ca,e2,da,1,now()); insert into t_out(k,v) values ('B add price to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add price to A','blocked'); end;
  begin update enquiry_bids set bid_pence = 1 where id = eb; insert into t_out(k,v) values ('B change A price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A price','blocked'); end;
  begin perform driver_bid(ca, da, eb, 'accept'); insert into t_out(k,v) values ('B answer for A driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer for A driver (server only)','blocked'); end;
  begin perform give_job(gen_random_uuid()); insert into t_out(k,v) values ('B give a job that isn''t theirs','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give a job that isn''t theirs','blocked'); end;
  begin perform give_offer(ca, gen_random_uuid()); insert into t_out(k,v) values ('B give A job (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A job (server only)','blocked'); end;
  begin perform offer_counter_as_server(ca, gen_random_uuid(), '447700900001', 100); insert into t_out(k,v) values ('B counter for A driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B counter for A driver (server only)','blocked'); end;
  begin perform driver_bids(ca, da); insert into t_out(k,v) values ('B read A driver requests (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A driver requests (server only)','blocked'); end;

  -- the platform admin's map of every firm's drivers (035): firm staff can't use it, and still see only their own pins
  reset role;   -- A's driver is ON and sharing location
  update drivers set live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da;
  perform set_config('role','authenticated',true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('B see every firm''s drivers on admin map','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B see every firm''s drivers on admin map','blocked'); end;
  insert into t_out(k,v) select 'B sees A driver locations', count(*)::text from drivers where live_lat is not null and company_id = ca;

  -- TaxiCode (037): the register is server only, and each firm sees only its own requests
  begin select count(*) into k from taxicodes; insert into t_out(k,v) values ('B read TaxiCode register','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode register','blocked'); end;
  select count(*) into k from taxicode_requests;
  insert into t_out(k,v) values ('B sees A TaxiCode requests', k::text);
  begin perform taxicode_cancel(tcr); insert into t_out(k,v) values ('B cancel A TaxiCode request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B cancel A TaxiCode request','blocked'); end;
  begin perform taxicode_ask(ca, tcj->>'code'); insert into t_out(k,v) values ('B ask TaxiCode as A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask TaxiCode as A','blocked'); end;
  begin perform taxicode_answer(tcj->>'key', tcr, true); insert into t_out(k,v) values ('B answer for the driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer for the driver (server only)','blocked'); end;
  begin update taxicode_requests set status = 'yes' where id = tcr; insert into t_out(k,v) values ('B update A TaxiCode request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B update A TaxiCode request','blocked'); end;
  -- TaxiCode badge photos (049): private bucket, server only, platform admin only
  select count(*) into k from storage.objects where bucket_id = 'taxicode-badges';
  insert into t_out(k,v) values ('B sees TaxiCode badge photos', k::text);
  begin perform admin_taxicodes(); insert into t_out(k,v) values ('B (owner) list TaxiCodes and badges','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) list TaxiCodes and badges','blocked'); end;
  begin perform admin_taxicode_badge(tcj->>'code', true); insert into t_out(k,v) values ('B (owner) mark a badge checked','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) mark a badge checked','blocked'); end;
  begin perform taxicode_set_badge(tcj->>'code', (tcj->>'code') || '/00000000-0000-0000-0000-000000000000.jpg'); insert into t_out(k,v) values ('B set a badge photo (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B set a badge photo (server only)','blocked'); end;
  begin perform taxicode_welcome_sent(tcj->>'code'); insert into t_out(k,v) values ('B mark a welcome email sent (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B mark a welcome email sent (server only)','blocked'); end;
  begin perform admin_taxicode_rekey(tcj->>'code'); insert into t_out(k,v) values ('B (owner) make a new TaxiCode link (052)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) make a new TaxiCode link (052)','blocked'); end;
  begin select count(*) into k from taxicode_answer_links; insert into t_out(k,v) values ('B read TaxiCode answer links','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode answer links','blocked'); end;
  begin perform taxicode_answer_token(tcr); insert into t_out(k,v) values ('B make an answer link for A request (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make an answer link for A request (server only)','blocked'); end;
  begin perform taxicode_link_answer(tcr, 'x', true); insert into t_out(k,v) values ('B answer A request by link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer A request by link (server only)','blocked'); end;
  -- one driver app (064): TaxiCode sign-in is the server's only
  begin select count(*) into k from taxicode_app_keys; insert into t_out(k,v) values ('B read TaxiCode app keys','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode app keys','blocked'); end;
  begin select count(*) into k from taxicode_pins; insert into t_out(k,v) values ('B read TaxiCode sign-in codes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode sign-in codes','blocked'); end;
  begin perform driver_by_taxicode(tcj->>'key'); insert into t_out(k,v) values ('B open the driver app as a TaxiCode driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B open the driver app as a TaxiCode driver (server only)','blocked'); end;
  begin perform taxicode_pin_start(tcj->>'code'); insert into t_out(k,v) values ('B ask for a TaxiCode sign-in code (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask for a TaxiCode sign-in code (server only)','blocked'); end;
  begin perform taxicode_pin_finish(tcj->>'code', '000000'); insert into t_out(k,v) values ('B finish a TaxiCode sign-in (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B finish a TaxiCode sign-in (server only)','blocked'); end;
  begin perform taxicode_app_answer(tcj->>'key', tcr, false); insert into t_out(k,v) values ('B answer A request from the driver app (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer A request from the driver app (server only)','blocked'); end;
  begin perform taxicode_code_of(tcj->>'key'); insert into t_out(k,v) values ('B look up a TaxiCode key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B look up a TaxiCode key (server only)','blocked'); end;

  -- saved customers with their own booking link (039)
  insert into t_out(k,v) select 'B sees A saved customers', count(*)::text from saved_customers;
  insert into t_out(k,v) select 'B sees A link requests', count(*)::text from enquiries where customer_id is not null;
  update saved_customers set name = 'Spy', usual_pickup = 'Spy St' where id = sca; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B change A saved customer', k::text);
  delete from saved_customers where id = sca; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B remove A saved customer', k::text);
  begin insert into saved_customers (company_id,name,phone) values (ca,'Spy','447700900999'); insert into t_out(k,v) values ('B add customer to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add customer to A','blocked'); end;
  begin perform new_customer_link(sca); insert into t_out(k,v) values ('B make new link for A customer','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make new link for A customer','blocked'); end;
  begin perform public_customer_link(stok); insert into t_out(k,v) values ('B read A customer link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A customer link (server only)','blocked'); end;
  begin perform public_customer_enquiry(stok, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('B book on A customer link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B book on A customer link (server only)','blocked'); end;
  begin insert into enquiries (company_id,pickup,dropoff,pickup_at,customer_id) values (cb,'X','Y',now()+interval '1 day',sca); insert into t_out(k,v) values ('B put A customer on own request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B put A customer on own request','blocked'); end;
  -- boarding cards and live flight status (040): each firm reads only its own, and only the server writes
  select count(*) into k from flight_status;
  insert into t_out(k,v) values ('B sees A flight status', k::text);
  insert into t_out(k,v) select 'B sees A boarding cards', count(*)::text from enquiries where flight_info is not null;
  begin insert into flight_status (company_id, flight, flight_date) values (ca, 'XX1', current_date); insert into t_out(k,v) values ('B add flight status to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add flight status to A','blocked'); end;
  begin insert into flight_status (company_id, flight, flight_date) values (cb, 'XX1', current_date); insert into t_out(k,v) values ('B write own flight status (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own flight status (server only)','blocked'); end;
  begin update flight_status set info = '{"status":"Canceled"}'; insert into t_out(k,v) values ('B change A flight status','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight status','blocked'); end;
  begin perform public_flight_info('acme-cabs', qref, '{"flight":"XX1"}'); insert into t_out(k,v) values ('B write A boarding card (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write A boarding card (server only)','blocked'); end;
  -- flight delays (042): each firm reads only its own, only the server writes, and the 10-minute key stays secret
  insert into t_out(k,v) select 'B sees A flight watch', count(*)::text from flight_watch;
  insert into t_out(k,v) select 'B sees A flight suggestions', count(*)::text from flight_suggestions;
  insert into t_out(k,v) select 'B sees A driver SOS', count(*)::text from driver_alerts;
  insert into t_out(k,v) select 'B sees A card payments', count(*)::text from card_payments;
  insert into t_out(k,v) select 'B sees A price changes', count(*)::text from cab_price_changes;
  begin perform change_cab_price(cab, 1, 1, 'B was here'); insert into t_out(k,v) values ('B change A cab price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A cab price','blocked'); end;
  begin with u as (update cab_price_changes set reason = 'B was here' returning 1) insert into t_out(k,v) select 'B change A price history', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A price history','blocked'); end;
  begin insert into cab_price_changes (company_id, cab_id, old_price_pence, new_price_pence, old_pay_pence, new_pay_pence, cab_status, reason)
    values (cb, (select id from booking_cabs limit 1), 1, 1, 1, 1, 'open', 'x'); insert into t_out(k,v) values ('B write price history by hand','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write price history by hand','blocked'); end;
  begin insert into t_out(k,v) select 'B reads A driver SumUp key', count(*)::text from driver_sumup;
  exception when others then insert into t_out(k,v) values ('B reads A driver SumUp key','blocked'); end;
  begin with u as (update card_payments set status = 'failed' returning 1) insert into t_out(k,v) select 'B change A card payment', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A card payment','blocked'); end;
  begin insert into card_payments (company_id, driver_id, amount_pence, status) values (cb, db, 500, 'paid'); insert into t_out(k,v) values ('B write own card payment (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own card payment (server only)','blocked'); end;
  begin perform clear_driver_alert(sos); insert into t_out(k,v) values ('B clear A driver SOS','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B clear A driver SOS','blocked'); end;
  begin with u as (update driver_alerts set cleared_at = now() returning 1) insert into t_out(k,v) select 'B change A driver SOS', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A driver SOS','blocked'); end;
  begin insert into driver_alerts (company_id, driver_id) values (cb, db); insert into t_out(k,v) values ('B write own driver SOS (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own driver SOS (server only)','blocked'); end;
  begin update flight_suggestions set followed_up_at = now(); insert into t_out(k,v) values ('B change A flight suggestions','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight suggestions','blocked'); end;
  begin insert into flight_suggestions (company_id, wa_id, code) values (cb, '447700900001', 'isotestcode2'); insert into t_out(k,v) values ('B write own flight suggestion (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own flight suggestion (server only)','blocked'); end;
  begin update flight_watch set moved_min = 0; insert into t_out(k,v) values ('B change A flight watch','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight watch','blocked'); end;
  begin insert into flight_watch (booking_id, company_id, flight, first_pickup, our_pickup) values (bk, cb, 'XX1', now(), now()); insert into t_out(k,v) values ('B watch A job (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B watch A job (server only)','blocked'); end;
  begin perform flight_watch_key_ok('x'); insert into t_out(k,v) values ('B try the flight check key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B try the flight check key (server only)','blocked'); end;

  -- demo mode
  insert into t_out(k,v) select 'B sees A test drivers', count(*)::text from drivers where is_test;
  insert into t_out(k,v) select 'B sees A demo enquiries/jobs', (select count(*) from enquiries where is_test) + (select count(*) from bookings where is_test);
  begin perform demo_step(ca, 'enquiry'); insert into t_out(k,v) values ('B run demo in A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B run demo in A','blocked'); end;
  begin perform demo_step(cb, 'sam_prices', de); insert into t_out(k,v) values ('B demo step on A enquiry','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B demo step on A enquiry','blocked'); end;
  begin perform demo_step(cb, 'offer', dj); insert into t_out(k,v) values ('B demo step on A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B demo step on A job','blocked'); end;
  begin perform demo_clear(ca, true); insert into t_out(k,v) values ('B clear A demo','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B clear A demo','blocked'); end;
  begin perform demo_drivers(ca); insert into t_out(k,v) values ('B make test drivers in A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make test drivers in A','blocked'); end;
  perform demo_step(cb, 'enquiry');
  insert into t_out(k,v) select 'B clears own demo only (1 enquiry, 5 drivers)', demo_clear(cb, true)::text;

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'A demo untouched (5 test drivers, 1 enquiry, 1 job, 4 asked)',
    (select count(*) from drivers where is_test)||' test drivers, '||(select count(*) from enquiries where is_test)||' enquiry, '
    ||(select count(*) from bookings where is_test)||' job, '||(select count(*) from enquiry_bids where enquiry_id = de)||' asked';
  insert into t_out(k,v) select 'A price request untouched (sent)', status from enquiry_bids where id = eb;
  insert into t_out(k,v) select 'A stops untouched (Claridge''s W1K 4HR)', array_to_string(vias, ', ') from bookings where id = bk;
  insert into t_out(k,v) select 'A link still works after B tried (1)', count(*)::text from driver_app_keys;
  insert into t_out(k,v) select 'A boss still ticked after B tried (1)', count(*)::text from drivers where sees_new_jobs;
  insert into t_out(k,v) select 'A saved customer untouched (Sarah Saved, same link)', name || case when link_token = stok then ', same link' else ', LINK CHANGED' end from saved_customers where id = sca;
  insert into t_out(k,v) select 'A TaxiCode request untouched (waiting)', status from taxicode_requests where id = tcr;
  insert into t_out(k,v) select 'A flight watch untouched (40)', moved_min::text from flight_watch where booking_id = bk;
  insert into t_out(k,v) select 'A card payment untouched (paid)', status from card_payments where id = cpay;
  insert into t_out(k,v) select 'A price and history untouched (12345, Isolation test)', bc.price_pence || ', ' || (select string_agg(reason, ',') from cab_price_changes where cab_id = cab) from booking_cabs bc where bc.id = cab;
  insert into t_out(k,v) select 'A driver SOS still open after B tried (open)', case when cleared_at is null then 'open' else 'CLEARED' end from driver_alerts where id = sos;
  insert into t_out(k,v) select 'A flight suggestion untouched (Italy, not followed up)', to_name || case when followed_up_at is null then ', not followed up' else ', CHANGED' end from flight_suggestions where code = 'isotestcode1';
  insert into t_out(k,v) select 'A flight status and card untouched (Landed, BA553)',
    (select info->>'status' from flight_status where flight = 'BA553')||', '||(select flight_info->>'flight' from enquiries where ref = qref);
  insert into t_out(k,v) select 'A backup untouched after B tried (1 key, 1 queued)', (select count(*) from wa_relays)||' key, '||(select count(*) from wa_outbox where status = 'queued')||' queued';
  insert into t_out(k,v) select 'A email address unchanged after B tried (same)', case when email_key = ekey then 'same' else 'CHANGED' end from companies where id = ca;
  insert into t_out(k,v) select 'A booking emails untouched after B tried (1)', count(*)::text from email_log;
  insert into t_out(k,v) select 'A mailbox still connected after B tried (bookings@acme.example)', email from mail_accounts where company_id = ca;
  reset role;
  insert into t_out(k,v) select 'A email page shows only that request (' || eref || ')', public_track(etok)->>'ref';
  insert into t_out(k,v) select 'A page code shows only that request (' || qref || ')', public_track(qa)->>'ref';
  insert into t_out(k,v) select 'A page code from B''s form name (0)', count(public_track_token('royal-cars', qref))::text;
  insert into t_out(k,v) select 'A customer link shows only A (Acme Cabs, Sarah)', (public_customer_link(stok)->>'company')||', '||(public_customer_link(stok)->>'name');
  insert into t_out(k,v) select 'Made-up page code shows nothing (0)', count(public_track(gen_random_uuid()))::text;
  -- 066: an hour before a job, its own firm's driver is reminded, once; a job just given to them is not
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (ca,'Rem A','Savoy','Heathrow',now()+interval '45 minutes') returning id into rba;
  insert into booking_cabs (company_id,booking_id,driver_id,status,allocated_at) values (ca,rba,da,'allocated',now()-interval '3 hours');
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (cb,'Rem B','Ritz','Gatwick',now()+interval '40 minutes') returning id into rbb;
  insert into booking_cabs (company_id,booking_id,driver_id,status,allocated_at) values (cb,rbb,db,'allocated',now()-interval '5 minutes');
  create temp table t_rem on commit drop as select * from job_reminders_due() r where r.company_id in (ca, cb);
  insert into t_out(k,v) select 'Reminder goes to A''s own driver only (Rem A: Acme Cabs, Alan A)',
    string_agg(b.alias || ': ' || r.firm || ', ' || d.name, '; ') from t_rem r join bookings b on b.id = (select booking_id from booking_cabs where id = r.cab_id)
    join drivers d on d.id = r.driver_id and d.company_id = r.company_id;
  insert into t_out(k,v) select 'Reminder sent once (0 the second time)', count(*)::text from job_reminders_due() r where r.company_id in (ca, cb);
  -- 065: the driver app shows A's request waiting; then the driver says yes to A only, and the app lists A and never B
  insert into t_out(k,v) select 'Driver app shows only requests to this TaxiCode (Acme Cabs)',
    (select string_agg(f->>'firm', ', ') from jsonb_array_elements(driver_by_taxicode(tcj->>'key')->'asks') f);
  perform taxicode_app_answer(tcj->>'key', tcr, true);
  insert into t_out(k,v) select 'TaxiCode driver app lists only firms they said yes to (Acme Cabs)',
    (select string_agg(f->>'firm', ', ') from jsonb_array_elements(driver_by_taxicode(tcj->>'key')->'firms') f);
  insert into t_out(k,v) select 'Made-up TaxiCode key opens nothing (null)', coalesce(driver_by_taxicode(repeat('a', 64))::text, 'null');
  -- 070: reminder times, the driver's own bookings and the cab sticker. Reminders say which one went (Rem A: 60)
  insert into t_out(k,v) select 'Reminder says which time the driver chose (60)', coalesce(string_agg(mins::text, ','), 'none') from t_rem;
  update drivers set remind_mins = '{120,30}' where id = da;   -- Alan wants 2 hours and 30 minutes before
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (ca,'Rem A2','Savoy','Heathrow',now()+interval '100 minutes') returning id into rba;
  insert into booking_cabs (company_id,booking_id,driver_id,status,allocated_at) values (ca,rba,da,'allocated',now()-interval '1 day');
  insert into t_out(k,v) select 'Driver''s own reminder time is used (Rem A2: 120)', coalesce(string_agg(b.alias || ': ' || r.mins, ', '), 'none')
    from job_reminders_due() r join booking_cabs bc on bc.id = r.cab_id join bookings b on b.id = bc.booking_id where r.company_id in (ca, cb);
  insert into taxicode_diary (code, pickup_at, pickup, created_at) values (tcj->>'code', now()+interval '50 minutes', 'Own job', now()-interval '1 day') returning id into own;
  insert into t_out(k,v) select 'Own booking reminded once (1 then 0)', (select count(*) from taxicode_reminders_due() r where r.id = own)::text
    || ' then ' || (select count(*) from taxicode_reminders_due() r where r.id = own)::text;
  insert into t_out(k,v) select 'Every TaxiCode has its own sticker, not its code (yes)', case when sticker ~ '^[A-Z2-9]{8}$' and sticker <> code then 'yes' else 'no' end
    from taxicodes where code = tcj->>'code';
  insert into taxicode_ratings (code, device, stars, comment) values (tcj->>'code', repeat('a', 32), 5, 'Lovely ride');
  insert into taxicode_fans (code, device, name, phone) values (tcj->>'code', repeat('a', 32), 'Pat Passenger', '447700900555');
  insert into taxicode_log (code, day, fares_pence) values (tcj->>'code', current_date, 5000);
  insert into taxicode_push (endpoint, code, p256dh, auth) values ('https://push.example/tess', tcj->>'code', 'x', 'y');
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees its TaxiCode driver''s passenger rating (5.00 from 1)',
    coalesce((select stars || ' from ' || ratings from firm_taxicode_ratings(ca)), 'none');
  begin select count(*) into k from taxicode_diary; insert into t_out(k,v) values ('A office reads drivers'' own bookings','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' own bookings','blocked'); end;
  begin select count(*) into k from taxicode_fans; insert into t_out(k,v) values ('A office reads drivers'' favourite passengers','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' favourite passengers','blocked'); end;
  begin select count(*) into k from taxicode_ratings; insert into t_out(k,v) values ('A office reads who rated drivers','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads who rated drivers','blocked'); end;
  begin select count(*) into k from taxicode_log; insert into t_out(k,v) values ('A office reads drivers'' earnings log','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' earnings log','blocked'); end;
  begin select count(*) into k from taxicode_push; insert into t_out(k,v) values ('A office reads drivers'' TaxiCode alert addresses','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' TaxiCode alert addresses','blocked'); end;
  begin select count(*) into k from taxicode_doc_sent; insert into t_out(k,v) values ('A office reads document alerts sent','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads document alerts sent','blocked'); end;
  begin perform taxicode_reminders_due(); insert into t_out(k,v) values ('A office runs own-booking reminders (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office runs own-booking reminders (server only)','blocked'); end;
  begin perform taxicode_docs_due(); insert into t_out(k,v) values ('A office runs document alerts (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office runs document alerts (server only)','blocked'); end;
  begin perform taxicode_push_targets(tcj->>'code'); insert into t_out(k,v) values ('A office reads a TaxiCode''s phones (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads a TaxiCode''s phones (server only)','blocked'); end;
  -- 071: mates, receipts, invoices, invite numbers and free months are the server's (and the platform admin's) only
  begin select count(*) into k from taxicode_mates; insert into t_out(k,v) values ('A office reads which drivers share work','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads which drivers share work','blocked'); end;
  begin select count(*) into k from taxicode_receipts; insert into t_out(k,v) values ('A office reads drivers'' receipts','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' receipts','blocked'); end;
  begin select count(*) into k from taxicode_invoices; insert into t_out(k,v) values ('A office reads drivers'' invoices','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' invoices','blocked'); end;
  begin perform taxicode_next_no(tcj->>'code', 'receipt'); insert into t_out(k,v) values ('A office takes a driver''s receipt number (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office takes a driver''s receipt number (server only)','blocked'); end;
  begin perform admin_taxicode_months(tcj->>'code', 5); insert into t_out(k,v) values ('A (owner) gives a driver free months','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A (owner) gives a driver free months','blocked'); end;
  begin select count(*) into k from storage.objects where bucket_id = 'taxicode-faces'; insert into t_out(k,v) values ('A office sees driver profile photos (0)', k::text);
  exception when others then insert into t_out(k,v) values ('A office sees driver profile photos (0)','blocked'); end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'B sees A''s TaxiCode driver ratings (0)', count(*)::text from firm_taxicode_ratings(ca);
  insert into t_out(k,v) select 'B sees no ratings of its own (0)', count(*)::text from firm_taxicode_ratings(cb);
  begin update drivers set remind_mins = '{30}' where id = da; get diagnostics k = row_count; insert into t_out(k,v) values ('B changes A driver''s reminder times (0)', k::text);
  exception when others then insert into t_out(k,v) values ('B changes A driver''s reminder times (0)','blocked'); end;
  reset role;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  update taxicodes set email = 'tess@test.example' where code = tcj->>'code';
  pj := taxicode_pin_start(tcj->>'code');
  insert into t_out(k,v) select 'Wrong sign-in code refused (refused)', case when taxicode_pin_finish(tcj->>'code', case when pj->>'pin' = '000000' then '111111' else '000000' end) ? 'error' then 'refused' else 'ALLOWED!' end;
  insert into t_out(k,v) select 'Emailed code gives an app key for A only (Acme Cabs)',
    (select string_agg(f->>'firm', ', ') from jsonb_array_elements(driver_by_taxicode(taxicode_pin_finish(tcj->>'code', pj->>'pin')->>'key')->'firms') f);
  perform set_config('role','authenticated',true);
  begin perform make_wa_relay_key(cb); insert into t_out(k,v) values ('A make backup key for B','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A make backup key for B','blocked'); end;
  begin perform make_driver_app_link(db); insert into t_out(k,v) values ('A make link for B driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A make link for B driver','blocked'); end;
  begin perform allocate_cab(cab, db); insert into t_out(k,v) values ('A allocate B driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A allocate B driver','blocked'); end;
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('A (owner) see every firm''s drivers on admin map','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A (owner) see every firm''s drivers on admin map','blocked'); end;
  -- 066: reminders are the server's only
  begin perform job_reminders_due(); insert into t_out(k,v) values ('A office runs job reminders (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office runs job reminders (server only)','blocked'); end;
  begin perform job_reminders_key_ok('x'); insert into t_out(k,v) values ('A office checks the reminder key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office checks the reminder key (server only)','blocked'); end;
  -- 068: advert views: each office sees its own; only the server counts them
  reset role; perform count_ad_views(ca, array['a1','a1']); perform count_ad_views(cb, array['b1']);
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own advert views (a1: 2)', coalesce(string_agg(ad_id || ': ' || views, ', '), 'none') from ad_views;
  begin perform count_ad_views(ca, array['a1']); insert into t_out(k,v) values ('A office counts advert views (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office counts advert views (server only)','blocked'); end;
  begin insert into ad_views (company_id, ad_id, views) values (cb, 'x', 99); insert into t_out(k,v) values ('A writes B advert views','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A writes B advert views','blocked'); end;
  -- 072: the passenger's phone conversation is the server's only
  reset role; insert into pax_links (company_id, driver_id, token) values (cb, db, 'iso-test-token-b-0000000000');
  insert into pax_msgs (company_id, link_id, who, text) select cb, id, 'pax', 'hello' from pax_links where token = 'iso-test-token-b-0000000000';
  perform set_config('role','authenticated',true);
  begin perform count(*) from pax_links; insert into t_out(k,v) values ('A office reads passenger phone links (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads passenger phone links (server only)','blocked'); end;
  begin perform count(*) from pax_msgs; insert into t_out(k,v) values ('A office reads passenger conversations (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads passenger conversations (server only)','blocked'); end;
  begin insert into pax_links (company_id, driver_id, token) values (ca, da, 'iso-test-token-a-0000000000'); insert into t_out(k,v) values ('A office makes a passenger phone link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office makes a passenger phone link (server only)','blocked'); end;
  -- 053: the map data is the server's only
  begin perform count(*) from map_roads; insert into t_out(k,v) values ('A office reads map data (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads map data (server only)','blocked'); end;
  begin perform map_check_street('Derby Road','Birmingham'); insert into t_out(k,v) values ('A office runs the street check (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office runs the street check (server only)','blocked'); end;
  -- 074: TaxiCode member perks are kept by the platform admin; firms can't read or change them, only the server lists them
  begin perform count(*) from taxicode_perks; insert into t_out(k,v) values ('A office reads TaxiCode perks table (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads TaxiCode perks table (server only)','blocked'); end;
  begin perform admin_perks(); insert into t_out(k,v) values ('A office lists perks as admin','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office lists perks as admin','blocked'); end;
  begin perform admin_perk_save('{"category":"fuel","partner":"Spy","title":"Spy"}'); insert into t_out(k,v) values ('A office adds a perk','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office adds a perk','blocked'); end;
  begin perform admin_perk_remove(gen_random_uuid()); insert into t_out(k,v) values ('A office removes a perk','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office removes a perk','blocked'); end;
  begin perform taxicode_perks_live(); insert into t_out(k,v) values ('A office reads the drivers'' perk list (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads the drivers'' perk list (server only)','blocked'); end;
  begin perform taxicode_perk_tap(gen_random_uuid()); insert into t_out(k,v) values ('A office counts a perk tap (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office counts a perk tap (server only)','blocked'); end;
  -- 076: rank reports: only the server reads or writes them, and no driver or firm comes out with them
  reset role; perform rank_report_save(cb, db, null, 'TR1', 'slow');
  insert into t_out(k,v) select 'Rank reports give only state and time (at, s)', (select string_agg(x, ', ' order by x) from jsonb_object_keys(rank_reports_live()->'TR1') x);
  begin perform rank_report_save(ca, db, null, 'TR2', 'slow'); insert into t_out(k,v) values ('A firm sends a report as B driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A firm sends a report as B driver','blocked'); end;
  perform set_config('role','authenticated',true);
  begin perform count(*) from rank_reports; insert into t_out(k,v) values ('A office reads rank reports table (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads rank reports table (server only)','blocked'); end;
  begin perform rank_reports_live(); insert into t_out(k,v) values ('A office lists rank reports (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office lists rank reports (server only)','blocked'); end;
  begin perform rank_report_save(ca, da, null, 'TR1', 'slow'); insert into t_out(k,v) values ('A office sends a rank report (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office sends a rank report (server only)','blocked'); end;
  -- 077: callacab: a driver agrees only in their own app; customers' links and lists are the server's only
  reset role; perform callacab_agree(cb, db, true);
  update companies set settings = coalesce(settings, '{}') || '{"callacab": true}' where id = cb; perform callacab_link(cb, '447700200009');
  begin perform callacab_agree(ca, db, true); insert into t_out(k,v) values ('A lists B driver on callacab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A lists B driver on callacab','blocked'); end;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees B drivers who agreed to callacab (0)', count(*)::text from driver_callacab where company_id = cb;
  begin insert into driver_callacab (company_id, driver_id) values (ca, da); insert into t_out(k,v) values ('A office agrees to callacab for a driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office agrees to callacab for a driver','blocked'); end;
  begin perform count(*) from callacab_links; insert into t_out(k,v) values ('A office reads callacab links (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads callacab links (server only)','blocked'); end;
  begin perform callacab_near(gen_random_uuid(), 51.5, -0.1); insert into t_out(k,v) values ('A office lists callacab drivers (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office lists callacab drivers (server only)','blocked'); end;
  -- 078: calls in the app: no office reads or makes them, and one firm's driver can't be rung or answer through another
  begin perform count(*) from callacab_calls; insert into t_out(k,v) values ('A office reads app calls (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads app calls (server only)','blocked'); end;
  begin insert into callacab_calls (company_id, driver_id, link) values (ca, da, gen_random_uuid()); insert into t_out(k,v) values ('A office makes an app call (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office makes an app call (server only)','blocked'); end;
  begin perform callacab_ring(gen_random_uuid(), da, null, null); insert into t_out(k,v) values ('A office rings a driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office rings a driver (server only)','blocked'); end;
  begin perform callacab_reply(ca, da, gen_random_uuid(), 'answer'); insert into t_out(k,v) values ('A office answers a call (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office answers a call (server only)','blocked'); end;
  -- 080: a driver's languages change on their TaxiCode, through the server only
  begin perform taxicode_set_langs('ABCD', '{Polish}'); insert into t_out(k,v) values ('A office sets a TaxiCode''s languages (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office sets a TaxiCode''s languages (server only)','blocked'); end;
  -- 081: calls from a linked system: the lines are the server's only, and no office switches them on for a driver
  begin perform count(*) from partner_call_lines; insert into t_out(k,v) values ('A office reads call lines (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads call lines (server only)','blocked'); end;
  begin perform partner_call_line(cb, db); insert into t_out(k,v) values ('A office gets B driver''s line (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office gets B driver''s line (server only)','blocked'); end;
  begin insert into partner_call_drivers (company_id, driver_id) values (ca, da); insert into t_out(k,v) values ('A office switches these calls on for a driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office switches these calls on for a driver','blocked'); end;
  begin perform partner_trip(cb, db, 51.5, -0.1, 600); insert into t_out(k,v) values ('A office says B driver has a passenger on board (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office says B driver has a passenger on board (server only)','blocked'); end;
  -- 089: job offers from a linked system: the lines are the server's only
  begin perform count(*) from partner_offers; insert into t_out(k,v) values ('A office reads job offer lines (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads job offer lines (server only)','blocked'); end;
  begin perform partner_offer_open(cb, db); insert into t_out(k,v) values ('A office gets B driver''s job offers (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office gets B driver''s job offers (server only)','blocked'); end;
  -- 098: job inboxes: the driver's app only, through the server
  begin perform driver_inbox(cb, db); insert into t_out(k,v) values ('A office reads B driver''s job inbox (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads B driver''s job inbox (server only)','blocked'); end;
  begin perform driver_inbox_take(cb, db, gen_random_uuid()); insert into t_out(k,v) values ('A office takes a job for B driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office takes a job for B driver (server only)','blocked'); end;
  begin perform partner_offer_home(cb, db, true); insert into t_out(k,v) values ('A office gets the line of B driver''s inbox (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office gets the line of B driver''s inbox (server only)','blocked'); end;
  -- 090: a driver's earnings are theirs, and the server's only
  begin perform count(*) from taxicode_takings; insert into t_out(k,v) values ('A office reads drivers'' takings (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads drivers'' takings (server only)','blocked'); end;
  begin perform taxicode_earnings('ABCD', current_date, current_date); insert into t_out(k,v) values ('A office reads a driver''s earnings (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads a driver''s earnings (server only)','blocked'); end;
  begin perform taxicode_earnings_found('ABCD', current_date, current_date); insert into t_out(k,v) values ('A office reads what TaxiCode is sent for them (server only, 095)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads what TaxiCode is sent for them (server only, 095)','blocked'); end;
  -- 079: the alert keys are the server's only
  begin perform push_keys(); insert into t_out(k,v) values ('A office reads the alert keys (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads the alert keys (server only)','blocked'); end;
  begin perform push_keys_keep(repeat('A',87), repeat('A',43)); insert into t_out(k,v) values ('A office sets the alert keys (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office sets the alert keys (server only)','blocked'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
