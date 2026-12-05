-- Vias: extra stops between pickup and drop-off (more pickups, or drops on the way), in order.
-- They are a list on the enquiry or job row itself, so they carry the company like everything else on that row
-- and need no new table or access rules. Up to 5 stops, each up to 200 characters.
-- Old enquiries and jobs get an empty list, so nothing changes for them.

alter table enquiries add column if not exists vias text[] not null default '{}';
alter table bookings  add column if not exists vias text[] not null default '{}';
alter table enquiries drop constraint if exists enquiries_vias_max;
alter table enquiries add constraint enquiries_vias_max check (cardinality(vias) <= 5);
alter table bookings drop constraint if exists bookings_vias_max;
alter table bookings add constraint bookings_vias_max check (cardinality(vias) <= 5);

-- Stops from a form (a JSON list of addresses): trimmed, blanks dropped, at most 5 of up to 200 characters.
create or replace function clean_vias(p jsonb) returns text[]
language sql immutable set search_path = public as $$
  select coalesce((select array_agg(v order by i) from (
    select left(trim(x), 200) v, i from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end)
      with ordinality t(x, i) where trim(x) <> '' order by i limit 5) s), '{}')
$$;

-- A new job made from an enquiry takes the enquiry's stops; a return trip takes the outward stops in reverse.
-- This covers booking from the office, a customer saying YES on WhatsApp, and returns added later,
-- without changing those functions. A job saved with its own stops keeps them.
create or replace function bookings_vias() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if cardinality(new.vias) > 0 then return new; end if;
  if new.return_of is not null then
    new.vias := coalesce((select array(select v from unnest(b.vias) with ordinality u(v, i) order by i desc)
                          from bookings b where b.id = new.return_of and b.company_id = new.company_id), '{}');
  elsif new.enquiry_id is not null then
    new.vias := coalesce((select e.vias from enquiries e where e.id = new.enquiry_id and e.company_id = new.company_id), '{}');
  end if;
  return new;
end $$;
revoke all on function bookings_vias() from public, anon, authenticated;
drop trigger if exists bookings_vias on bookings;
create trigger bookings_vias before insert on bookings for each row execute function bookings_vias();

-- ---------- the booking form and the client portal keep the stops (as in 009, plus vias) ----------
create or replace function public_enquiry(p_slug text, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text; ph text; recent int; vt text;
begin
  select id into c from companies where slug = lower(p_slug);
  if c is null then raise exception 'Company not found'; end if;
  ph := nullif(regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g'), '');
  if ph like '0%' then ph := '44' || substr(ph, 2); end if;
  if ph is null or length(ph) < 10 then raise exception 'Please give a mobile number we can WhatsApp'; end if;
  if coalesce(trim(p->>'pickup'), '') = '' or coalesce(trim(p->>'dropoff'), '') = '' then raise exception 'Please give pickup and drop-off'; end if;
  if (p->>'pickup_at')::timestamptz < now() - interval '1 hour' then raise exception 'That time has passed'; end if;
  select count(*) into recent from enquiries where company_id = c and contact_phone = ph and created_at > now() - interval '1 hour';
  if recent >= 5 then raise exception 'Too many requests from this number, please call us'; end if;
  vt := nullif(p->>'vehicle_type', ''); if vt not in ('TX','TX4','VITO','DYN') then vt := null; end if;
  insert into enquiries (company_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at, return_at,
                         pax, bags, cabs_needed, flight, notes, vehicle_type, wants, vias)
  values (c, 'form', left(trim(p->>'contact_name'), 80), ph, left(nullif(trim(p->>'contact_email'), ''), 120),
          left(trim(p->>'pickup'), 200), left(trim(p->>'dropoff'), 200), (p->>'pickup_at')::timestamptz,
          nullif(p->>'return_at', '')::timestamptz, greatest(1, least(200, coalesce((p->>'pax')::int, 1))),
          greatest(0, least(400, coalesce((p->>'bags')::int, 0))), greatest(1, least(40, coalesce((p->>'cabs_needed')::int, 1))),
          left(p->>'flight', 40), left(p->>'notes', 1000), vt,
          wanted_features(coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'wants') = 'array' then p->'wants' else '[]' end) x), '{}')),
          clean_vias(p->'vias'))
  returning ref into r;
  return r;
end $$;

create or replace function request_trip(p_account uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text; vt text;
begin
  select company_id into c from customer_users where user_id = auth.uid() and account_id = p_account;
  if c is null then raise exception 'Account not found'; end if;
  vt := nullif(p->>'vehicle_type', ''); if vt not in ('TX','TX4','VITO','DYN') then vt := null; end if;
  insert into enquiries (company_id, account_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at,
                         return_at, pax, bags, cabs_needed, flight, notes, profile_id, created_by, vehicle_type, wants, vias)
  values (c, p_account, 'portal', left(p->>'contact_name', 80), nullif(regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g'), ''),
          (select email from auth.users where id = auth.uid()),
          left(p->>'pickup', 200), left(p->>'dropoff', 200), (p->>'pickup_at')::timestamptz, nullif(p->>'return_at', '')::timestamptz,
          coalesce((p->>'pax')::int, 1), coalesce((p->>'bags')::int, 0), coalesce((p->>'cabs_needed')::int, 1),
          left(p->>'flight', 40), left(p->>'notes', 1000), (select profile_id from accounts where id = p_account), auth.uid(), vt,
          wanted_features(coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'wants') = 'array' then p->'wants' else '[]' end) x), '{}')),
          clean_vias(p->'vias'))
  returning ref into r;
  return r;
end $$;

revoke all on function public_enquiry(text, jsonb) from public, anon, authenticated;
grant execute on function public_enquiry(text, jsonb) to service_role;
revoke all on function request_trip(uuid, jsonb) from public, anon;
grant execute on function request_trip(uuid, jsonb) to authenticated;

-- ---------- drivers see the stops (as in 010, 022 and 025, plus vias; hidden for VIPs until it's theirs) ----------
create or replace function driver_job(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', c.name, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs x where x.booking_id = b.id),
    'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'vias', to_jsonb(b.vias), 'pickup_at', b.pickup_at,
    'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
    'status', bc.status, 'office', c.wa_display_number, 'on_way_at', bc.on_way_at, 'arrived_at', bc.arrived_at,
    'pob_at', bc.pob_at, 'done_at', bc.done_at, 'outcome', bc.outcome)
  from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
  join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
  join companies c on c.id = o.company_id
  where o.token = p_token and o.status = 'accepted' and bc.driver_id = o.driver_id and b.status <> 'cancelled'
$$;

create or replace function driver_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', d.name, 'status', d.status, 'first_accept', coalesce((c.settings->>'first_accept')::boolean, false), 'company', c.name, 'office', c.wa_display_number,
    'offers', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', o.id, 'status', o.status, 'bid_pence', o.bid_pence, 'note', o.note, 'expires_at', o.expires_at, 'ref', b.ref, 'pickup_at', b.pickup_at, 'vip', b.vip,
        'pickup', case when b.vip then null else b.pickup end, 'dropoff', case when b.vip then null else b.dropoff end,
        'vias', case when b.vip then '[]'::jsonb else to_jsonb(b.vias) end,
        'flight', case when b.vip then null else b.flight end,
        'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'cab', bc.n,
        'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id)) x
      from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
      join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
      where o.company_id = p_company and o.driver_id = p_driver and (o.status = 'interested' or (o.status in ('sent','sending') and o.expires_at > now()))
        and bc.status in ('open','offered') and b.status <> 'cancelled') q), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', bc.id, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id),
        'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'vias', to_jsonb(b.vias), 'pickup_at', b.pickup_at,
        'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
        'status', bc.status, 'on_way_at', bc.on_way_at, 'arrived_at', bc.arrived_at, 'pob_at', bc.pob_at,
        'done_at', bc.done_at, 'outcome', bc.outcome, 'pickup_lat', b.pickup_lat, 'pickup_lng', b.pickup_lng) x
      from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
      where bc.company_id = p_company and bc.driver_id = p_driver and b.status <> 'cancelled'
        and (bc.status = 'allocated' or (bc.status = 'done' and bc.done_at > now() - interval '12 hours'))
        and b.pickup_at < now() + interval '60 days') q), '[]'::jsonb),
    'rota', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 's', r.s, 'e', r.e,
        'mine', dr.by_driver, 'note', case when dr.by_driver then r.note end) order by r.s)
      from rota_blocks(p_driver, date_trunc('day', now()), now() + interval '28 days') r
      join driver_rota dr on dr.id = r.id and dr.company_id = p_company), '[]'::jsonb),
    'has_hours', exists (select 1 from driver_rota r where r.company_id = p_company and r.driver_id = p_driver
                           and r.kind = 'shift' and r.weekdays is not null and (r.ends_on is null or r.ends_on >= current_date)))
  from drivers d join companies c on c.id = d.company_id
  where d.id = p_driver and d.company_id = p_company
$$;

create or replace function driver_bids(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'status', b.status, 'picked', b.picked, 'outcome', b.outcome,
      'expires_at', b.expires_at, 'offer_pence', b.offer_pence, 'bid_pence', b.bid_pence, 'note', b.note,
      'ref', e.ref, 'pickup_at', e.pickup_at, 'return_at', e.return_at, 'vip', coalesce(a.kind = 'VIP', false),
      'pickup', case when a.kind = 'VIP' then null else e.pickup end, 'dropoff', case when a.kind = 'VIP' then null else e.dropoff end,
      'vias', case when a.kind = 'VIP' then '[]'::jsonb else to_jsonb(e.vias) end,
      'flight', case when a.kind = 'VIP' then null else e.flight end,
      'pax', ceil(e.pax::numeric / e.cabs_needed)::int, 'bags', ceil(e.bags::numeric / e.cabs_needed)::int,
      'cabs', e.cabs_needed, 'vehicle', e.vehicle_type) order by e.pickup_at), '[]'::jsonb)
  from enquiry_bids b join enquiries e on e.id = b.enquiry_id and e.company_id = b.company_id
  left join accounts a on a.id = e.account_id and a.company_id = e.company_id
  where b.company_id = p_company and b.driver_id = p_driver and e.pickup_at > now() - interval '1 hour'
    and ((b.outcome is null and (b.status in ('accepted','countered') or (b.status = 'sent' and b.expires_at > now())))
         or (b.outcome = 'off' and b.updated_at > now() - interval '1 day'))
$$;

revoke all on function driver_job(uuid) from public, anon, authenticated;
grant execute on function driver_job(uuid) to service_role;
revoke all on function driver_home(uuid, uuid), driver_bids(uuid, uuid) from public, anon, authenticated;
grant execute on function driver_home(uuid, uuid), driver_bids(uuid, uuid) to service_role;
