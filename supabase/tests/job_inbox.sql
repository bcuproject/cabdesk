-- Run after migration 098 (the job inbox): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.refs(c uuid, d uuid) returns text language sql as $$ select coalesce(string_agg((x->>'cab') || ' ' || coalesce(x->>'pickup', 'VIP'), ', ' order by x->>'pickup_at', x->>'cab'), '') from jsonb_array_elements(driver_inbox(c, d)) x $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; ann uuid; ben uuid; cat uuid; zed uuid; e uuid; b1 uuid; b2 uuid; c1 uuid; c1b uuid; c2 uuid; r text; j jsonb; pk text; tc text; dk text; da uuid; pb text;
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid();
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng) values (cb,'Zed','447700900009',4.9,12,true,51.51,-0.15) returning id into zed;
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng) values (ca,'Ann','447700900001',4.9,12,true,51.51,-0.15) returning id into ann;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng) values (ca,'Ben','447700900002',4.9,12,true,51.51,-0.15) returning id into ben;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng) values (ca,'Cat','447700900003',4.9,12,false,51.51,-0.15) returning id into cat;
  -- one for now with two cabs, and one for next week
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name) values (ca,'The Savoy','Kings Cross',now()+interval '20 minutes',2,2,6000,'Secret Client') returning id into e;
  b1 := book_enquiry(e);
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name) values (ca,'Heathrow','Soho',now()+interval '7 days',1,1,8000,'Secret Client') returning id into e;
  b2 := book_enquiry(e);
  select id into c1 from booking_cabs where booking_id = b1 and n = 1; select id into c1b from booking_cabs where booking_id = b1 and n = 2; select id into c2 from booking_cabs where booking_id = b2;
  reset role;
  update drivers set status = 'off today' where id = ann; update drivers set status = 'available', busy = true where id = ben;

  -- when a job is in it
  perform pg_temp.t('not before it''s out to drivers', driver_inbox(ca, ann) = '[]');
  perform set_config('role','authenticated',true);
  perform pg_temp.t('the office asks first: nobody has it yet', cab_inbox(c1) = '{"at": null, "drivers": 0}');
  j := cab_inbox(c1, true);
  perform pg_temp.t('put there: two of the three drivers fit it', j->>'at' is not null and (j->>'drivers')::int = 2);
  perform set_config('request.jwt.claims',ub,true);
  begin perform cab_inbox(c2, true); perform pg_temp.t('another firm can''t', false); exception when others then perform pg_temp.t('another firm can''t', sqlerrm = 'Job not found'); end;
  begin perform driver_inbox(ca, ann); perform pg_temp.t('nor read one, nor any office', false); exception when insufficient_privilege then perform pg_temp.t('nor read one, nor any office', true); end;
  reset role;
  perform pg_temp.t('OFF: it''s there', pg_temp.refs(ca, ann) = '1 The Savoy');
  perform pg_temp.t('Busy: it''s there too', pg_temp.refs(ca, ben) = '1 The Savoy');
  perform pg_temp.t('not for a driver who doesn''t fit the job', driver_inbox(ca, cat) = '[]');
  perform pg_temp.t('nor for another firm''s', driver_inbox(cb, zed) = '[]' and driver_inbox(ca, zed) = '[]');
  perform pg_temp.t('nothing about the passenger', driver_inbox(ca, ann)::text not like '%Secret%');
  update companies set settings = settings || '{"auto_offer": true}' where id = ca;
  perform pg_temp.t('new jobs go out by themselves: all of them, bookings for later as well', pg_temp.refs(ca, ann) = '1 The Savoy, 2 The Savoy, 1 Heathrow');
  perform set_config('request.jwt.claims',ua,true); update drivers set sees_new_jobs = true where id = cat;
  perform pg_temp.t('unless the boss sees them first', pg_temp.refs(ca, ann) = '1 The Savoy' and driver_inbox(ca, cat) = '[]');
  update drivers set sees_new_jobs = false where id = cat; update companies set settings = settings - 'auto_offer' where id = ca; update booking_cabs set inbox_at = now() where id = c2;
  update bookings set vip = true where id = b2;
  perform pg_temp.t('VIP: not where', pg_temp.refs(ca, ann) = '1 The Savoy, 1 VIP' and driver_inbox(ca, ann)->1->'pickup_lat' = 'null');
  update bookings set vip = false, status = 'cancelled' where id = b2;
  perform pg_temp.t('cancelled: gone', pg_temp.refs(ca, ann) = '1 The Savoy');
  update bookings set status = 'booked' where id = b2;

  -- a driver who is ON
  update drivers set busy = false where id = ben;
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,c1,cat,'sent',now()+interval '15 minutes');
  perform pg_temp.t('ON: not while somebody else has it on offer', pg_temp.refs(ca, ben) = '1 Heathrow' and pg_temp.refs(ca, ann) = '1 The Savoy, 1 Heathrow');
  update offers set expires_at = now() - interval '1 minute' where cab_id = c1;
  perform pg_temp.t('nobody took it: there it is', pg_temp.refs(ca, ben) = '1 The Savoy, 1 Heathrow');
  update offers set driver_id = ben, expires_at = now() + interval '15 minutes' where cab_id = c1;
  perform pg_temp.t('their own offer isn''t shown twice', pg_temp.refs(ca, ben) = '1 Heathrow');
  update offers set expires_at = now() - interval '1 minute' where cab_id = c1;

  -- not for me
  perform driver_inbox_no(ca, ann, c1);
  perform pg_temp.t('no: it''s gone for her only', pg_temp.refs(ca, ann) = '1 Heathrow' and pg_temp.refs(ca, ben) = '1 The Savoy, 1 Heathrow');
  update booking_cabs set driver_pay_pence = driver_pay_pence + 500 where id = c1;
  perform pg_temp.t('back for more pay', pg_temp.refs(ca, ann) = '1 The Savoy, 1 Heathrow');

  -- taking one: the office picks
  r := driver_inbox_take(ca, ann, c1) || driver_inbox_take(ca, ann, c1);
  perform pg_temp.t('taken: the office picks', r = 'interestedinterested' and (select status = 'offered' and driver_id is null from booking_cabs where id = c1) and (select bid_pence = (select driver_pay_pence from booking_cabs where id = c1) from offers where cab_id = c1 and driver_id = ann));
  perform pg_temp.t('it moves to her answers', pg_temp.refs(ca, ann) = '1 Heathrow' and driver_home(ca, ann)->'offers'->0->>'status' = 'interested');
  -- taking one: the first gets it
  update companies set settings = settings || '{"first_accept": true}' where id = ca;
  r := driver_inbox_take(ca, ben, c2) || driver_inbox_take(ca, ben, c2);
  perform pg_temp.t('first to accept: it''s his at once', r = 'acceptedaccepted' and (select driver_id = ben and status = 'allocated' from booking_cabs where id = c2));
  perform pg_temp.t('and it leaves everybody''s inbox', pg_temp.refs(ca, ann) = '' and pg_temp.refs(ca, ben) = '1 The Savoy');
  perform pg_temp.t('too late', driver_inbox_take(ca, ann, c2) = 'gone');
  perform pg_temp.t('nor one that isn''t in the inbox, or is another firm''s', driver_inbox_take(ca, ann, c1b) = 'gone' and driver_inbox_take(cb, zed, c1) = 'gone' and driver_inbox_take(ca, zed, c1) = 'gone');
  perform driver_inbox_no(ca, ann, c1b);
  perform pg_temp.t('a no to one that isn''t there changes nothing', not exists (select 1 from offers where cab_id = c1b));
  update bookings set pickup_at = now() - interval '40 minutes' where id = b1;
  perform pg_temp.t('half an hour after the pickup it goes', driver_inbox(ca, ben) = '[]');

  -- a linked system's inbox
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  perform pg_temp.t('no line for a driver who hasn''t said yes', not taxicode_partner_inbox(pk, tc, l1));
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  perform taxicode_partner_offers_ready(pk);
  perform pg_temp.t('kept, and it doesn''t say the app is open', taxicode_partner_inbox(pk, tc, l1) and partner_offer_why(ca, da, true) in ('app_closed', 'off'));
  update drivers set status = 'off today' where id = da;
  j := partner_offer_home(ca, da, true);
  perform pg_temp.t('the app gets it, and may take jobs while OFF', j->>'inbox' = l1::text and j->'inbox_why' = 'null' and partner_offer_home(ca, da, null)->>'inbox' = l1::text);
  perform taxicode_partner_inbox(pk, tc, l2);
  perform pg_temp.t('a newer one replaces it', partner_offer_home(ca, da, true)->>'inbox' = l2::text);
  begin perform taxicode_partner_inbox(repeat('0', 64), tc, l1); perform pg_temp.t('a wrong key is refused', false); exception when others then perform pg_temp.t('a wrong key is refused', sqlerrm like '%key isn''t valid%'); end;
  perform pg_temp.t('and a firm they don''t work for', not taxicode_partner_inbox(pb, tc, l1));
  perform pg_temp.t('OFF: no offers, and no job given', taxicode_partner_offer(pk, tc, l3, 60) @> '{"sent": false, "why": "off"}' and taxicode_partner_offer(pk, tc, l3, 60, true) @> '{"sent": false, "why": "off"}');
  update drivers set badge_expiry = current_date - 1 where id = da;
  perform pg_temp.t('a document out of date stops them taking one', taxicode_partner_offer(pk, tc, l3, 60, true, true) @> '{"sent": false, "why": "documents"}' and partner_offer_home(ca, da, true)->>'inbox_why' = 'documents');
  update drivers set badge_expiry = '2099-01-01' where id = da;
  j := taxicode_partner_offer(pk, tc, l3, 60, true, true);
  perform pg_temp.t('a job they took reaches them while OFF', (j->>'sent')::boolean and partner_offer_open(ca, da)->0->>'line' = l3::text);
end $$;
select k, v from t_out order by i;
rollback;
