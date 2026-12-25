-- 077: callacab. A customer texts CALLACAB to the firm's WhatsApp and gets a private link (web/callacab.html). It asks
-- where they are and lists the firm's nearest free drivers, each with a number to ring. The call goes straight to the
-- driver's own phone or tablet and they agree the ride between them: nothing is booked in TaxiDesk.
--   * Off for every firm until the office switches it on (settings.callacab, Settings > Messages).
--   * A driver is listed only after they agree in their own app (driver_callacab). The office can see who has agreed but
--     can't agree for them: only the driver server function writes that table.
--   * Only drivers of the firm the customer texted, ON, not Busy, not on a job, with a position under 10 minutes old.
--   * The link is made for one WhatsApp number, works for an hour and for 60 looks, so numbers can't be collected.
-- The customer's position is used for the distances and never kept. Safe to run more than once.

create table if not exists driver_callacab (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null,
  agreed_at timestamptz not null default now(),
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
alter table driver_callacab enable row level security;
revoke all on driver_callacab from anon, authenticated;
drop policy if exists callacab_read on driver_callacab;
create policy callacab_read on driver_callacab for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on driver_callacab to authenticated;
grant select, insert, update, delete on driver_callacab to service_role;

create table if not exists callacab_links (
  token uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  wa_id text not null,
  looks int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour'
);
create index if not exists callacab_links_wa on callacab_links (company_id, wa_id, expires_at);
alter table callacab_links enable row level security;          -- no policies: the server functions only
revoke all on callacab_links from anon, authenticated;
grant select, insert, update, delete on callacab_links to service_role;

create or replace function callacab_on(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select c.settings->'callacab' = 'true'::jsonb from companies c where c.id = p_company), false) and not company_blocked(p_company)
$$;

-- The driver says yes (or stops). Answers whether they're listed now.
create or replace function callacab_agree(p_company uuid, p_driver uuid, p_yes boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from drivers where id = p_driver and company_id = p_company and active) then raise exception 'Driver not found'; end if;
  if coalesce(p_yes, false) then
    insert into driver_callacab (company_id, driver_id) values (p_company, p_driver) on conflict do nothing;
  else
    delete from driver_callacab where company_id = p_company and driver_id = p_driver;
  end if;
  return coalesce(p_yes, false);
end $$;

-- The link for a customer who texted CALLACAB: the one they have if it still has 30 minutes, else a new one. Null when off.
create or replace function callacab_link(p_company uuid, p_wa text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if not callacab_on(p_company) or coalesce(p_wa, '') !~ '^[0-9]{8,15}$' then return null; end if;
  delete from callacab_links where expires_at < now() - interval '1 day';
  select token into t from callacab_links where company_id = p_company and wa_id = p_wa and expires_at > now() + interval '30 minutes'
  order by expires_at desc limit 1;
  if t is null then insert into callacab_links (company_id, wa_id) values (p_company, p_wa) returning token into t; end if;
  return t;
end $$;

-- What the customer's page shows. Null when the link has ended (or the firm switched callacab off).
create or replace function callacab_near(p_token uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l callacab_links; firm text; list jsonb;
begin
  select * into l from callacab_links where token = p_token and expires_at > now();
  if l.token is null or not callacab_on(l.company_id) then return null; end if;
  select name into firm from companies where id = l.company_id;
  if p_lat is null or p_lng is null then return jsonb_build_object('firm', firm); end if;
  if p_lat not between 49 and 61 or p_lng not between -9 and 3 then return jsonb_build_object('firm', firm, 'drivers', '[]'::jsonb); end if;
  update callacab_links set looks = looks + 1 where token = l.token and looks < 60;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', x.first, 'cab', x.cab, 'phone', x.phone, 'miles', x.miles) order by x.km, x.id), '[]') into list
  from (
    select d.id, split_part(btrim(d.name), ' ', 1) as first, nullif(btrim(concat_ws(' ', nullif(d.colour, ''), d.model)), '') as cab, d.phone,
      km_between(p_lat, p_lng, d.live_lat, d.live_lng) as km,
      round((km_between(p_lat, p_lng, d.live_lat, d.live_lng) / 1.609344)::numeric, 1) as miles
    from driver_callacab a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = l.company_id and d.active and d.status = 'available' and not d.busy and not d.is_test
      and d.phone ~ '^[0-9]{10,15}$' and d.phone <> l.wa_id
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and not exists (select 1 from booking_cabs bc where bc.company_id = d.company_id and bc.driver_id = d.id and bc.status = 'allocated'
        and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
      and km_between(p_lat, p_lng, d.live_lat, d.live_lng) <= 25
    order by km, d.id limit 10) x;
  return jsonb_build_object('firm', firm, 'drivers', list);
end $$;

revoke all on function callacab_on(uuid), callacab_agree(uuid, uuid, boolean), callacab_link(uuid, text),
  callacab_near(uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function callacab_on(uuid), callacab_agree(uuid, uuid, boolean), callacab_link(uuid, text),
  callacab_near(uuid, double precision, double precision) to service_role;
