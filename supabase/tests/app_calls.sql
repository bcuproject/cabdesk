-- Run after migration 078 (calls in the app): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; nina uuid; fred uuid; shy uuid; bob uuid; t uuid; t2 uuid; tb uuid; j jsonb; c uuid; r text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Bravo Cars','bravo-cars');
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (cb,'Bob Bravo','447700100009',51.51,-0.12,now(),'available') returning id into bob;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Nina Near','447700100001',51.511,-0.121,now(),'available') returning id into nina;
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Fred Far','447700100002',51.492,-0.223,now(),'available') returning id into fred;
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Shy Shaun','447700100003',51.510,-0.120,now(),'available') returning id into shy;
  reset role;
  update companies set settings = coalesce(settings,'{}') || '{"callacab": true}' where id in (ca, cb);
  perform callacab_agree(ca, nina, true); perform callacab_agree(ca, fred, true); perform callacab_agree(cb, bob, true);
  t := callacab_link(ca,'447700200001'); t2 := callacab_link(ca,'447700200002'); tb := callacab_link(cb,'447700200001');

  insert into t_out(k,v) values ('a made-up link can''t ring', case when callacab_ring(gen_random_uuid(), nina, null, null)->>'no' = 'gone' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('a driver who hasn''t agreed can''t be rung', case when callacab_ring(t, shy, null, null)->>'no' = 'off' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('another firm''s driver can''t be rung', case when callacab_ring(t, bob, null, null)->>'no' = 'off' then 'ok' else 'BAD' end);
  update drivers set busy = true where id = nina;
  insert into t_out(k,v) values ('a Busy driver can''t be rung', case when callacab_ring(t, nina, null, null)->>'no' = 'off' then 'ok' else 'BAD' end);
  update drivers set busy = false where id = nina;

  insert into t_out(k,v) values ('nobody ringing yet', case when callacab_ringing(ca, nina) is null then 'ok' else 'BAD' end);
  j := callacab_ring(t, nina, 51.51, -0.12); c := (j->>'call')::uuid;
  insert into t_out(k,v) values ('it rings, with a channel and the distance', case when c is not null and j->>'topic' is not null and (j->>'miles')::numeric < 0.3 then 'ok' else 'BAD '||j::text end);
  j := callacab_ringing(ca, nina);
  insert into t_out(k,v) values ('the driver sees it', case when (j->>'id')::uuid = c and j->>'firm' = 'Acme Cabs' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('but not the customer''s number', case when j::text not like '%447700200001%' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('no other driver sees it', case when callacab_ringing(ca, fred) is null and callacab_ringing(cb, bob) is null then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('a second customer hears engaged', case when callacab_ring(t2, nina, null, null)->>'no' = 'engaged' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('another customer can''t follow or end it', case when callacab_call(t2, c, true) is null then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('another driver can''t answer it', case when callacab_reply(ca, fred, c, 'answer') is null and callacab_reply(cb, bob, c, 'answer') is null then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('still ringing', case when callacab_call(t, c, false)->>'status' = 'ringing' then 'ok' else 'BAD' end);
  r := callacab_reply(ca, nina, c, 'answer');
  insert into t_out(k,v) values ('answered', case when r = 'answered' and callacab_call(t, c, false)->>'status' = 'answered' then 'ok' else 'BAD '||r end);
  insert into t_out(k,v) values ('their other device is told it''s taken', case when callacab_reply(ca, nina, c, 'answer') = 'taken' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('engaged while they talk', case when callacab_ring(t2, nina, null, null)->>'no' = 'engaged' then 'ok' else 'BAD' end);
  insert into t_out(k,v) values ('the driver hangs up', case when callacab_reply(ca, nina, c, 'end') = 'ended' and callacab_call(t, c, false)->>'status' = 'ended' then 'ok' else 'BAD' end);

  c := (callacab_ring(t2, nina, null, null)->>'call')::uuid;
  insert into t_out(k,v) values ('declined', case when callacab_reply(ca, nina, c, 'decline') = 'declined' and callacab_call(t2, c, false)->>'status' = 'declined' then 'ok' else 'BAD' end);
  c := (callacab_ring(t2, nina, null, null)->>'call')::uuid;
  perform callacab_call(t2, c, true);
  insert into t_out(k,v) values ('they rang off: too late to answer', case when callacab_reply(ca, nina, c, 'answer') = 'ended' and callacab_ringing(ca, nina) is null then 'ok' else 'BAD' end);
  c := (callacab_ring(t2, nina, null, null)->>'call')::uuid;
  update callacab_calls set created_at = now() - interval '46 seconds' where id = c;
  insert into t_out(k,v) values ('45 seconds: missed', case when callacab_ringing(ca, nina) is null and callacab_reply(ca, nina, c, 'answer') = 'missed' and callacab_call(t2, c, false)->>'status' = 'missed' then 'ok' else 'BAD' end);
  c := (callacab_ring(t2, nina, null, null)->>'call')::uuid;
  perform callacab_ring(t2, fred, null, null);
  insert into t_out(k,v) values ('ringing someone else stops the first', case when callacab_ringing(ca, nina) is null and callacab_ringing(ca, fred) is not null then 'ok' else 'BAD' end);
  insert into callacab_calls (company_id, driver_id, link, status) select ca, nina, t2, 'ended' from generate_series(1, 12);
  insert into t_out(k,v) values ('12 calls a link', case when callacab_ring(t2, nina, null, null)->>'no' = 'many' then 'ok' else 'BAD' end);
  update callacab_links set expires_at = now() - interval '1 minute' where token = t;
  insert into t_out(k,v) values ('an ended link can''t ring', case when callacab_ring(t, nina, null, null)->>'no' = 'gone' then 'ok' else 'BAD' end);
  update companies set settings = settings || '{"callacab": false}' where id = cb;
  insert into t_out(k,v) values ('switched off: can''t ring', case when callacab_ring(tb, bob, null, null)->>'no' = 'gone' then 'ok' else 'BAD' end);

  perform set_config('role','authenticated',true);
  begin perform count(*) from callacab_calls; insert into t_out(k,v) values ('no office reads the calls','BAD');
  exception when others then insert into t_out(k,v) values ('no office reads the calls','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
