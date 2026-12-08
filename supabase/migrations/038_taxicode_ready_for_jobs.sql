-- 038: a driver who says Yes to a firm through TaxiCode is added as available (037 added them as off today), so the
-- firm can offer them jobs straight away. And Enhanced DBS starts ticked, as it does for drivers a firm adds by hand:
-- firms' job criteria ask for it by default (every London taxi badge needs one), so without it a new TaxiCode driver
-- would be left out of matching. The driver can still untick it. Only taxicode_decide and taxicode_register change.

-- Yes or No to one firm. Yes copies the details into that firm's own drivers table (company on the row).
-- If the firm already has a driver on that number, nothing is overwritten: the request just points at that driver.
-- 038: a new driver is added as available, so the firm can offer them jobs straight away.
create or replace function taxicode_decide(t taxicodes, p_request uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r taxicode_requests; did uuid; firm text;
begin
  select * into r from taxicode_requests where id = p_request and code = t.code for update;
  if r.id is null then raise exception 'Request not found'; end if;
  select name into firm from companies where id = r.company_id;
  if r.status <> 'waiting' then return jsonb_build_object('firm', firm, 'status', r.status, 'already', true); end if;
  if r.created_at < now() - interval '14 days' then raise exception 'That request has expired. Ask the firm to send it again.'; end if;
  if company_blocked(r.company_id) then raise exception 'That firm can''t add drivers at the moment'; end if;
  if p_yes then
    insert into drivers (company_id, name, phone, ref, area, model, year, colour, plate, fuel, seats, bags, badge, badge_years, langs,
      plain, privacy, wifi, carpet, charger, child, swivel, card, female, dbs, suit, airport,
      badge_expiry, licence_expiry, vehicle_licence_expiry, insurance_expiry, mot_expiry, status, taxicode, notes)
    values (r.company_id, t.name, t.phone, t.ref, t.area, t.model, t.year, t.colour, t.plate, t.fuel, t.seats, t.bags, t.badge, t.badge_years, t.langs,
      'plain' = any (t.extras), 'privacy' = any (t.extras), 'wifi' = any (t.extras), 'carpet' = any (t.extras), 'charger' = any (t.extras),
      'child' = any (t.extras), 'swivel' = any (t.extras), 'card' = any (t.extras), 'female' = any (t.extras), 'dbs' = any (t.extras),
      'suit' = any (t.extras), 'airport' = any (t.extras),
      t.badge_expiry, t.licence_expiry, t.vehicle_licence_expiry, t.insurance_expiry, t.mot_expiry, 'available', t.code,
      'Added with TaxiCode ' || t.code || case when t.phone_checked then '' else ' (mobile number not checked on WhatsApp yet)' end)
    on conflict (company_id, phone) do nothing
    returning id into did;
    if did is null then select id into did from drivers where company_id = r.company_id and phone = t.phone; end if;
  end if;
  update taxicode_requests set status = case when p_yes then 'yes' else 'no' end, answered_at = now(), driver_id = did
  where id = r.id and company_id = r.company_id;
  insert into audit_log (company_id, action, details)
  values (r.company_id, case when p_yes then 'taxicode.yes' else 'taxicode.no' end, jsonb_build_object('code', t.code, 'driver', did));
  return jsonb_build_object('firm', firm, 'status', case when p_yes then 'yes' else 'no' end, 'company_id', r.company_id);
end $$;
revoke all on function taxicode_decide(taxicodes, uuid, boolean) from public, anon, authenticated;

-- New TaxiCode. With an invite (link from the platform WhatsApp number) the phone comes from the invite and is
-- marked checked; a checked number takes over from anyone who typed it on the web form without being able to prove it.
create or replace function taxicode_register(p jsonb, p_invite text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; inv taxicode_invites; k text := taxicode_new_key(); old taxicodes;
begin
  if p_invite is not null then
    select * into inv from taxicode_invites where token_hash = taxicode_hash(p_invite) and used_at is null and created_at > now() - interval '2 days';
    if inv.token_hash is null then raise exception 'This sign-up link has expired. Text TAXICODE again for a new one.'; end if;
    t.phone := inv.phone; t.phone_checked := true;
    select * into old from taxicodes where phone = inv.phone;
    if old.code is not null and old.phone_checked then raise exception 'You already have a TaxiCode. Text TAXICODE to get your link.'; end if;
    delete from taxicodes where code = old.code;       -- someone else typed this number on the web: it's yours now
    update taxicode_invites set used_at = now() where token_hash = inv.token_hash;
  else
    t.phone := taxicode_phone(p->>'phone'); t.phone_checked := false;
    if exists (select 1 from taxicodes where phone = t.phone) then
      raise exception 'This number already has a TaxiCode. Open your private TaxiCode link to see it.';
    end if;
  end if;
  t.model := 'TX'; t.year := 2022; t.colour := 'Black'; t.fuel := 'Electric (range extender)'; t.seats := 6; t.bags := 4;
  t.badge := 'All London'; t.badge_years := 0; t.langs := '{}'; t.extras := '{plain,card,dbs}'; t.share_location := true; t.created_at := now();
  t := taxicode_fill(t, p);
  t.code := taxicode_make_code(); t.key_hash := taxicode_hash(k);
  insert into taxicodes values (t.*);
  return jsonb_build_object('code', t.code, 'key', k);
end $$;
