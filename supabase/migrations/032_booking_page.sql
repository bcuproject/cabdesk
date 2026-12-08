-- 032: the booking form shows the replies on the web too.
-- A request sent from the public booking form gets a private link (book.html?q=<code>). That page shows the
-- price with Book it / No thanks, then the confirmation, then the driver updates. WhatsApp keeps working as before.
-- The code lives on the enquiry row, which already carries the company, and only the server functions can read it.
-- Also: a DEMO card payment after booking (no money moves, no card details are stored: only the time it was
-- "authorised"), and a live map of the cab while the driver is on the way (driver app location).

alter table enquiries add column if not exists track_token uuid;
alter table enquiries add column if not exists demo_paid_at timestamptz;   -- demo payment only: no card details anywhere
create unique index if not exists enquiries_track_token on enquiries (track_token) where track_token is not null;

-- Every new booking-form request gets a code (office, phone, WhatsApp and portal requests don't need one).
create or replace function enquiries_track_token() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.source = 'form' and new.track_token is null then new.track_token := gen_random_uuid(); end if;
  return new;
end $$;
revoke all on function enquiries_track_token() from public, anon, authenticated;
drop trigger if exists enquiries_track_token on enquiries;
create trigger enquiries_track_token before insert on enquiries for each row execute function enquiries_track_token();

-- The code for a request the form has just made, so the form can open its page. Server only.
create or replace function public_track_token(p_slug text, p_ref text) returns uuid
language sql stable security definer set search_path = public as $$
  select e.track_token from enquiries e join companies c on c.id = e.company_id
  where c.slug = lower(p_slug) and e.ref = p_ref and e.source = 'form' and e.created_at > now() - interval '10 minutes'
$$;

-- Everything the customer's page shows, for one request only. Nothing about the office, other customers or the
-- driver's phone. Driver details only when the firm has customer updates switched on (as on WhatsApp).
-- The link stops working two days after the pickup time. Server only.
create or replace function public_track(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', c.name, 'whatsapp', c.wa_display_number, 'ref', e.ref, 'status', e.status, 'name', split_part(coalesce(e.contact_name, ''), ' ', 1),
    'pickup', e.pickup, 'dropoff', e.dropoff, 'vias', to_jsonb(e.vias), 'pickup_at', e.pickup_at, 'return_at', e.return_at,
    'pax', e.pax, 'bags', e.bags, 'cabs_needed', e.cabs_needed,
    'quote_pence', case when e.status in ('quoted','accepted') then e.quote_pence end,
    'quote_note', case when e.status in ('quoted','accepted') then e.quote_note end,
    'booking', case when b.id is not null then jsonb_build_object('ref', b.ref, 'status', b.status, 'pickup_at', b.pickup_at,
      'pickup_lat', b.pickup_lat, 'pickup_lng', b.pickup_lng) end,
    'demo_paid_at', e.demo_paid_at,
    'cabs', case when b.id is not null and b.status <> 'cancelled' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'n', bc.n, 'status', bc.status,
        'driver', case when on_ and bc.status in ('allocated','done') then split_part(d.name, ' ', 1) end,
        'model', case when on_ and bc.status in ('allocated','done') then d.model end,
        'colour', case when on_ and bc.status in ('allocated','done') then d.colour end,
        'plate', case when on_ and bc.status in ('allocated','done') then d.plate end,
        'on_way', on_ and bc.on_way_at is not null, 'arrived', on_ and bc.arrived_at is not null,
        'pob', on_ and bc.pob_at is not null, 'done', bc.status = 'done',
        -- the cab on the map: only between On my way and Arrived, and only a fresh position (last 10 minutes)
        'live', case when on_ and bc.status = 'allocated' and bc.on_way_at is not null and bc.arrived_at is null
                      and d.live_at > now() - interval '10 minutes' and d.live_lat is not null
                     then jsonb_build_object('lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at) end) order by bc.n)
      from booking_cabs bc left join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
      where bc.booking_id = b.id and bc.company_id = e.company_id and bc.status <> 'cancelled'), '[]') end)
  from enquiries e
  join companies c on c.id = e.company_id
  cross join lateral (select coalesce((c.settings->>'notify_customers')::boolean, false) as on_) s
  left join bookings b on b.id = e.booking_id and b.company_id = e.company_id
  where p_token is not null and e.track_token = p_token and not company_blocked(c.id) and e.source = 'form' and coalesce(e.is_test, false) = false
    and e.pickup_at > now() - interval '2 days'
$$;

revoke all on function public_track_token(text, text), public_track(uuid) from public, anon, authenticated;
grant execute on function public_track_token(text, text), public_track(uuid) to service_role;

-- The customer taps Pay on the DEMO payment page for their own booked request. Only the time is kept. Server only.
create or replace function public_demo_pay(p_token uuid) returns boolean
language sql security definer set search_path = public as $$
  update enquiries e set demo_paid_at = coalesce(e.demo_paid_at, now())
  where p_token is not null and e.track_token = p_token and e.source = 'form' and e.status = 'accepted'
    and exists (select 1 from bookings b where b.id = e.booking_id and b.company_id = e.company_id and b.status <> 'cancelled')
  returning true
$$;
revoke all on function public_demo_pay(uuid) from public, anon, authenticated;
grant execute on function public_demo_pay(uuid) to service_role;
