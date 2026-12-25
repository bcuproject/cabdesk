-- 082: a driver joins a firm by themselves, from the driver app, with the TaxiCode they are signed in with.
-- Until now a firm had to type the driver's code first. A firm that runs its own system through a TaxiCode key (069), such
-- as General Dispatcher, can now let drivers in from the app: the owner ticks it beside the key in Settings > Connections.
--   * Off to begin with. Until an owner ticks it, the app shows nothing new.
--   * Being signed in to the app is the proof the TaxiCode is theirs (064). A code typed anywhere is never enough.
--   * Joining is a request the driver makes and says yes to in one tap, so it goes the same way as any other yes: the
--     details go to that firm only, and the firm's system hears of it through partner_requests, marked "joined".
--   * Checking the badge stays with the firm: its system decides when the driver can be rung.
--   * If the firm's system rings drivers (081), the same tap switches those calls on.
-- Safe to run more than once.

alter table taxicode_partners add column if not exists drivers_join boolean not null default false;
grant select (drivers_join) on taxicode_partners to authenticated;   -- owners only, by the policy in 069
alter table taxicode_requests add column if not exists joined boolean not null default false;   -- the driver asked, not the firm

-- ---------- the owner ----------
create or replace function set_taxicode_partner_join(c uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can change this'; end if;
  update taxicode_partners set drivers_join = coalesce(p_on, false) where company_id = c;
  if not found then raise exception 'Make a TaxiCode key first'; end if;
  perform audit(c, 'taxicode.drivers_join', jsonb_build_object('on', coalesce(p_on, false)));
end $$;

-- ---------- the driver app (server only) ----------
-- Firms this driver could join now. Not one that already has them on its list, working or switched off by its office,
-- and not one that has asked them (they answer that instead).
create or replace function taxicode_can_join(t taxicodes) returns table (company_id uuid, firm text)
language sql stable security definer set search_path = public as $$
  select co.id, co.name from taxicode_partners p join companies co on co.id = p.company_id
  where p.drivers_join and not company_blocked(co.id)
    and not exists (select 1 from drivers d where d.company_id = co.id and (d.phone = t.phone or d.taxicode = t.code))
    and not exists (select 1 from taxicode_requests r where r.company_id = co.id and r.code = t.code and r.status = 'waiting'
      and r.created_at > now() - interval '14 days')
$$;

-- As in 065, plus joins: the firms they could join.
create or replace function driver_by_taxicode(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_code_of(p_key);
begin
  if c is null then return null; end if;
  return (select jsonb_build_object('code', t.code, 'name', t.name,
    'firms', coalesce((
      select jsonb_agg(jsonb_build_object('company_id', d.company_id, 'driver_id', d.id, 'phone', d.phone, 'name', d.name, 'firm', co.name)
                       order by co.name)
      from taxicode_rows(t.code) x join drivers d on d.id = x.driver_id and d.company_id = x.company_id
      join companies co on co.id = d.company_id), '[]'),
    'asks', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'firm', co.name, 'created_at', r.created_at) order by r.created_at desc)
      from taxicode_requests r join companies co on co.id = r.company_id
      where r.code = t.code and r.status = 'waiting' and r.created_at > now() - interval '14 days' and not company_blocked(r.company_id)), '[]'),
    'joins', coalesce((select jsonb_agg(jsonb_build_object('company_id', j.company_id, 'firm', j.firm) order by j.firm) from taxicode_can_join(t) j), '[]'))
    from taxicodes t where t.code = c);
end $$;

-- One tap: the request, the yes, and passengers' calls switched on (when the firm's system rings drivers).
-- Tapping twice joins once. Returns {firm, status, calls}.
create or replace function taxicode_app_join(p_key text, p_company uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; rid uuid; did uuid; r jsonb; v_calls boolean; v_name text;
begin
  select * into t from taxicodes where code = taxicode_code_of(p_key) for update;   -- a second tap waits here
  if t.code is null then raise exception 'Please sign in again with your TaxiCode.'; end if;
  select name into v_name from companies where id = p_company;
  if exists (select 1 from taxicode_rows(t.code) x where x.company_id = p_company) then
    return jsonb_build_object('firm', v_name, 'status', 'yes', 'already', true);
  end if;
  if not exists (select 1 from taxicode_can_join(t) j where j.company_id = p_company) then
    raise exception 'You can''t join from here. Please speak to the firm.';
  end if;
  update taxicode_requests set status = 'cancelled' where company_id = p_company and code = t.code and status = 'waiting';   -- one that ran out
  insert into taxicode_requests (company_id, code, joined) values (p_company, t.code, true) returning id into rid;
  r := taxicode_decide(t, rid, true);
  select driver_id into did from taxicode_requests where id = rid;
  -- A yes puts them ON (038). If they are OFF at all their other firms, they stay OFF here too.
  if exists (select 1 from taxicode_rows(t.code) x where x.company_id <> p_company)
     and not exists (select 1 from taxicode_rows(t.code) x join drivers d on d.id = x.driver_id and d.company_id = x.company_id
       where x.company_id <> p_company and d.status <> 'off today') then
    update drivers set status = 'off today' where id = did and company_id = p_company;
  end if;
  v_calls := partner_call_agree(p_company, did, true);
  return jsonb_build_object('firm', r->>'firm', 'status', r->>'status', 'calls', v_calls);
end $$;

-- ---------- the firm's own system ----------
-- As in 080, plus joined: the driver asked to join, nobody there typed their code.
create or replace function taxicode_partner_requests(p_key text, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'code', r.code, 'status', case when r.status = 'waiting' and r.created_at < now() - interval '14 days' then 'expired' else r.status end,
      'joined', r.joined, 'created_at', r.created_at, 'answered_at', r.answered_at,
      'driver', case when r.status = 'yes' and d.id is not null then jsonb_build_object(
        'name', d.name, 'phone', d.phone, 'ref', d.ref, 'area', d.area, 'model', d.model, 'year', d.year, 'colour', d.colour,
        'plate', d.plate, 'fuel', d.fuel, 'seats', d.seats, 'bags', d.bags, 'badge', d.badge, 'badge_years', d.badge_years,
        'langs', d.langs, 'lang_codes', lang_codes(d.langs), 'badge_expiry', d.badge_expiry, 'licence_expiry', d.licence_expiry,
        'vehicle_licence_expiry', d.vehicle_licence_expiry, 'insurance_expiry', d.insurance_expiry, 'mot_expiry', d.mot_expiry,
        'taxicode', d.taxicode) end
    ) order by r.created_at desc)
    from taxicode_requests r
    left join drivers d on d.company_id = r.company_id and d.id = r.driver_id
    where r.company_id = c and r.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
  ), '[]'::jsonb);
end $$;

revoke all on function set_taxicode_partner_join(uuid, boolean), taxicode_can_join(taxicodes), driver_by_taxicode(text),
  taxicode_app_join(text, uuid), taxicode_partner_requests(text, int) from public, anon, authenticated;
grant execute on function set_taxicode_partner_join(uuid, boolean) to authenticated;
grant execute on function driver_by_taxicode(text), taxicode_app_join(text, uuid), taxicode_partner_requests(text, int) to service_role;
