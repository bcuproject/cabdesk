-- 083: typing a TaxiCode in a firm's own system (069) fills in the driver's details, before the driver has said yes.
-- A driver with a TaxiCode has registered here already, so the dispatcher can see who they are and decide.
--   * Only for a firm the platform has switched on (taxicode_partners.lookup). Off for every firm until then: a key alone
--     isn't enough, and owners can't switch it on themselves.
--   * It gives the details a dispatcher decides on: name, phone, cab, registration, badge number and type, languages.
--     Never the email address, documents, badge photo or where the driver is.
--   * A driver who has said no to the firm: no details, even if asked again, until they say yes. They're told it can't see them.
--   * The driver's yes is still what shares their location, puts them on the firm's list and lets their app ring.
--   * 20 different codes an hour and 60 a day for each firm, right or wrong, and every one is kept in taxicode_lookups.
--   * It also works for a driver who said yes to the firm before, whom partner_ask refuses as already on the list.
-- Drivers are told on their TaxiCode page, when they sign up, in the welcome email and in the driver app.
-- Stopping a firm's key takes the switch away with it. Safe to run more than once.

alter table taxicode_partners add column if not exists lookup boolean not null default false;   -- not readable or writable by owners

create table if not exists taxicode_lookups (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies on delete cascade,
  code text not null,
  found boolean not null,
  at timestamptz not null default now()
);
create index if not exists taxicode_lookups_company on taxicode_lookups (company_id, at);
alter table taxicode_lookups enable row level security;   -- no policies: server only
revoke all on taxicode_lookups from anon, authenticated;

-- {allowed: false} when the firm isn't switched on. Otherwise {allowed, code, driver, said} or {error}: said is the driver's
-- answer to this firm (yes, waiting, no) or null (driver is null when their last answer was no), and "listed" when its office typed the driver in without their TaxiCode.
-- Refusals come back as {error} instead of failing, so the try is still counted.
create or replace function taxicode_partner_lookup(p_key text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); t taxicodes; v_said text;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  perform 1 from taxicode_partners where company_id = c and lookup for update;   -- tries at the same moment take turns
  if not found then return '{"allowed": false}'; end if;
  if cd !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then
    return jsonb_build_object('allowed', true, 'error', 'A TaxiCode is 4 letters and numbers (never 0, O, 1, I or L). Check it with the driver.');
  end if;
  select * into t from taxicodes where code = cd;
  if not exists (select 1 from taxicode_lookups where company_id = c and code = cd and at > now() - interval '10 minutes') then
    if (select count(*) from taxicode_lookups where company_id = c and at > now() - interval '1 hour') >= 20
       or (select count(*) from taxicode_lookups where company_id = c and at > now() - interval '1 day') >= 60 then
      return jsonb_build_object('allowed', true, 'error', 'Too many TaxiCodes looked up. Please wait an hour and try again.');
    end if;
    insert into taxicode_lookups (company_id, code, found) values (c, cd, t.code is not null);
  end if;
  if t.code is null then return jsonb_build_object('allowed', true, 'error', format('No driver has TaxiCode %s. Check it with the driver.', cd)); end if;
  if exists (select 1 from taxicode_rows(cd) x where x.company_id = c) then v_said := 'yes';
  elsif exists (select 1 from drivers where company_id = c and phone = t.phone) then v_said := 'listed';
  else select status into v_said from taxicode_requests where company_id = c and code = cd and status in ('waiting', 'no')
    and (status = 'no' or created_at > now() - interval '14 days') order by status = 'waiting' desc, created_at desc limit 1; end if;
  if v_said is distinct from 'yes' and (select status from taxicode_requests where company_id = c and code = cd and status in ('yes', 'no')
    order by answered_at desc nulls last limit 1) = 'no' then
    return jsonb_build_object('allowed', true, 'code', cd, 'said', v_said, 'driver', null);
  end if;
  return jsonb_build_object('allowed', true, 'code', cd, 'said', v_said, 'driver', jsonb_build_object('taxicode', cd, 'name', t.name, 'phone', t.phone,
    'colour', t.colour, 'model', t.model, 'plate', t.plate, 'ref', t.ref, 'badge', t.badge, 'lang_codes', lang_codes(t.langs)));
end $$;
revoke all on function taxicode_partner_lookup(text, text) from public, anon, authenticated;
grant execute on function taxicode_partner_lookup(text, text) to service_role;
