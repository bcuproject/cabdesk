-- 097: TaxiCode keeps hearing about a firm it has been told about.
-- A firm can now be in TaxiCode's list of firms offering work without ever having asked a driver or made a key. Before, a change of its name, or its
-- account being switched off, would not have reached TaxiCode for such a firm, and drivers could still have joined it.
-- Nothing here changes until TaxiCode is followed (088). Safe to run more than once.
create or replace function taxicode_server_firms_due(p_company uuid default null) returns table (firm uuid, body jsonb) language sql stable security definer set search_path = public as $$
  select c.id, b.body from companies c left join taxicode_partners k on k.company_id = c.id left join taxicode_server_firms s on s.company_id = c.id
    cross join lateral (select jsonb_build_object('name', c.name, 'active', not company_blocked(c.id), 'join', coalesce(k.drivers_join, false), 'key_hash', coalesce(k.key_hash, '')) as body) b
  where (p_company is null or c.id = p_company) and s.sent is distinct from b.body
    and (c.id = p_company or k.company_id is not null or s.company_id is not null or exists (select 1 from taxicode_requests r where r.company_id = c.id)) $$;
