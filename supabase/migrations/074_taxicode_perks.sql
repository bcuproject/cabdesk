-- 074: TaxiCode member perks. Partner deals for TaxiCode drivers (insurance, replacement cabs, tyres, servicing,
-- fuel…), shown in the driver app's Me tab and kept by the platform admin (admin.html > Perks).
-- Like the TaxiCode register itself (taxicodes), a perk belongs to TaxiCode, not to a firm: every TaxiCode driver sees
-- the same list whichever firms they work for, so there is no company on these rows. Nobody reads or writes the table
-- directly: drivers get the list through the driver server function (service role), the admin through the
-- admin_perk_* functions, which check is_platform_admin() on every call.
-- Until real deals are signed the list holds SAMPLE offers only (is_sample): the app labels them "Sample" and says
-- they can't be claimed. No real partner or discount is named. Safe to run more than once.

create table if not exists taxicode_perks (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('insurance', 'replacement', 'tyres', 'servicing', 'fuel', 'other')),
  partner text not null check (length(btrim(partner)) between 1 and 80),
  title text not null check (length(btrim(title)) between 1 and 90),
  detail text check (length(detail) <= 500),
  how text check (length(how) <= 300),                         -- how to claim: "Phone and say you're a TaxiCode member"
  promo text check (length(promo) <= 40),                       -- a discount code, if the partner gives one
  link text check (link is null or link ~ '^https://[^\s]{3,300}$'),
  phone text check (phone is null or phone ~ '^\+?[0-9 ]{6,20}$'),
  is_sample boolean not null default false,                     -- an example while deals are agreed: shown as Sample, can't be claimed
  active boolean not null default true,
  ends_on date,                                                 -- hidden from drivers after this day
  sort int not null default 100,
  taps int not null default 0,                                  -- drivers who opened the offer (for talking to partners)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table taxicode_perks enable row level security;           -- no policies: server and admin functions only
revoke all on taxicode_perks from anon, authenticated;

-- ---------- sample offers, clearly marked (only when the table is empty, so the admin's edits stay) ----------
insert into taxicode_perks (category, partner, title, detail, how, is_sample, sort)
select * from (values
  ('insurance', 'Sample partner', 'Sample: money off your cab insurance',
   'An example of a member deal. We are talking to taxi insurers about a TaxiCode discount.', 'Not a real offer yet.', true, 10),
  ('replacement', 'Sample partner', 'Sample: replacement cab while yours is off the road',
   'An example of a member deal. We are talking to replacement-cab firms about TaxiCode rates after an accident.', 'Not a real offer yet.', true, 20),
  ('tyres', 'Sample partner', 'Sample: discount on tyres',
   'An example of a member deal with a tyre fitter.', 'Not a real offer yet.', true, 30),
  ('servicing', 'Sample partner', 'Sample: cheaper servicing and MOT prep',
   'An example of a member deal with a taxi garage.', 'Not a real offer yet.', true, 40),
  ('fuel', 'Sample partner', 'Sample: money off fuel or charging',
   'An example of a member deal on fuel cards or rapid charging.', 'Not a real offer yet.', true, 50)
) v(category, partner, title, detail, how, is_sample, sort)
where not exists (select 1 from taxicode_perks);

-- ---------- what a driver sees (server only) ----------
create or replace function taxicode_perks_live() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'category', category, 'partner', partner, 'title', title, 'detail', detail,
    'how', how, 'promo', promo, 'link', link, 'phone', phone, 'sample', is_sample, 'ends_on', ends_on) order by sort, created_at), '[]')
  from taxicode_perks where active and (ends_on is null or ends_on >= (now() at time zone 'Europe/London')::date);
$$;
create or replace function taxicode_perk_tap(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update taxicode_perks set taps = taps + 1 where id = p_id and active;
$$;

-- ---------- the platform admin ----------
create or replace function admin_perks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(to_jsonb(p) order by p.sort, p.created_at) from taxicode_perks p), '[]');
end $$;

-- p: {id?, category, partner, title, detail, how, promo, link, phone, is_sample, active, ends_on, sort}. No id: a new perk.
create or replace function admin_perk_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid;
  t text := nullif(btrim(p->>'link'), '');
begin
  perform admin_check();
  if v_id is null then
    insert into taxicode_perks (category, partner, title, detail, how, promo, link, phone, is_sample, active, ends_on, sort)
    values (p->>'category', btrim(p->>'partner'), btrim(p->>'title'), nullif(btrim(p->>'detail'), ''), nullif(btrim(p->>'how'), ''),
      nullif(btrim(p->>'promo'), ''), t, nullif(btrim(p->>'phone'), ''), coalesce((p->>'is_sample')::boolean, false),
      coalesce((p->>'active')::boolean, true), nullif(p->>'ends_on', '')::date, coalesce(nullif(p->>'sort', '')::int, 100))
    returning id into v_id;
  else
    update taxicode_perks set category = p->>'category', partner = btrim(p->>'partner'), title = btrim(p->>'title'),
      detail = nullif(btrim(p->>'detail'), ''), how = nullif(btrim(p->>'how'), ''), promo = nullif(btrim(p->>'promo'), ''), link = t,
      phone = nullif(btrim(p->>'phone'), ''), is_sample = coalesce((p->>'is_sample')::boolean, false),
      active = coalesce((p->>'active')::boolean, true), ends_on = nullif(p->>'ends_on', '')::date,
      sort = coalesce(nullif(p->>'sort', '')::int, 100), updated_at = now()
    where id = v_id;
    if not found then raise exception 'That perk has gone.'; end if;
  end if;
  return v_id;
end $$;

create or replace function admin_perk_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  delete from taxicode_perks where id = p_id;
end $$;

revoke all on function taxicode_perks_live(), taxicode_perk_tap(uuid), admin_perks(), admin_perk_save(jsonb), admin_perk_remove(uuid)
  from public, anon, authenticated;
grant execute on function taxicode_perks_live(), taxicode_perk_tap(uuid) to service_role;
grant execute on function admin_perks(), admin_perk_save(jsonb), admin_perk_remove(uuid) to authenticated;
