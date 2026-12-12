-- 065: the driver app's Circuits tab. Signed in with a TaxiCode (064), the driver also sees the firms asking to add
-- them (waiting, under 14 days old) and answers Yes or No there, as on their TaxiCode page or the email link.
-- Only their own requests: the key decides the TaxiCode, and taxicode_decide (038) checks the request is for that code.
-- Server (service role) only, as in 064.

-- The TaxiCode a key opens: their private page key, or an app key from the emailed 6-digit code. null if neither.
create or replace function taxicode_code_of(p_key text) returns text
language plpgsql security definer set search_path = public as $$
declare h text; c text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return null; end if;
  h := taxicode_hash(p_key);
  select code into c from taxicodes where key_hash = h;
  if c is null then
    update taxicode_app_keys set last_seen_at = now()
    where key_hash = h and (last_seen_at is null or last_seen_at < now() - interval '5 minutes') returning code into c;
    if c is null then select code into c from taxicode_app_keys where key_hash = h; end if;
  end if;
  return c;
end $$;

-- As in 064, plus asks: the firms waiting for a Yes or No.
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
      where r.code = t.code and r.status = 'waiting' and r.created_at > now() - interval '14 days' and not company_blocked(r.company_id)), '[]'))
    from taxicodes t where t.code = c);
end $$;

-- Yes or No to one firm from the driver app.
create or replace function taxicode_app_answer(p_key text, p_request uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select * into t from taxicodes where code = taxicode_code_of(p_key);
  if t.code is null then raise exception 'Please sign in again with your TaxiCode.'; end if;
  return taxicode_decide(t, p_request, p_yes);
end $$;

revoke all on function taxicode_code_of(text), driver_by_taxicode(text), taxicode_app_answer(text, uuid, boolean) from public, anon, authenticated;
grant execute on function taxicode_code_of(text), driver_by_taxicode(text), taxicode_app_answer(text, uuid, boolean) to service_role;
