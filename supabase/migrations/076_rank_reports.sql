-- 076: how busy a rank is, told by the drivers on it. In the driver app's Ranks tab a driver who is at a rank taps
-- "Cabs moving", "Slow" or "Passengers waiting", and every driver sees the newest one with its age for 30 minutes.
-- Each row keeps the company of the driver who sent it (a TaxiCode driver no firm has added yet has only their code).
-- The row says who sent it so one driver has one report per rank, but that never leaves the database: drivers of every
-- firm get only the rank, the state and the time, from rank_reports_live(). Nobody reads or writes the table directly.
-- Rows are kept for a day at most. Safe to run more than once.

create table if not exists rank_reports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  driver_id uuid references drivers(id) on delete cascade,
  taxicode text,
  reporter text not null,                                       -- the TaxiCode, or the driver's id without one
  rank text not null check (rank ~ '^TR[0-9]{1,6}$'),           -- the TfL rank code, as in web/london-ranks.js
  state text not null check (state in ('moving', 'slow', 'waiting')),
  at timestamptz not null default now(),
  check (company_id is not null or taxicode is not null),
  unique (reporter, rank)
);
create index if not exists rank_reports_at on rank_reports (at);
alter table rank_reports enable row level security;             -- no policies: the driver server function only
revoke all on rank_reports from anon, authenticated;

-- A driver's report. A new one for the same rank replaces their last.
create or replace function rank_report_save(p_company uuid, p_driver uuid, p_code text, p_rank text, p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare who text := coalesce(nullif(p_code, ''), p_driver::text);
begin
  if p_driver is not null and not exists (select 1 from drivers where id = p_driver and company_id = p_company and active) then
    raise exception 'Driver not found';
  end if;
  delete from rank_reports where at < now() - interval '1 day';
  if (select count(*) from rank_reports where reporter = who and rank <> p_rank and at > now() - interval '1 hour') >= 10 then
    raise exception 'That is a lot of ranks in an hour. Try again later.';
  end if;
  insert into rank_reports (company_id, driver_id, taxicode, reporter, rank, state)
  values (p_company, p_driver, nullif(p_code, ''), who, p_rank, p_state)
  on conflict (reporter, rank) do update set company_id = excluded.company_id, driver_id = excluded.driver_id,
    taxicode = excluded.taxicode, state = excluded.state, at = now();
end $$;

-- What every driver sees: the newest report for each rank from the last 30 minutes. {"TR3207": {"s": "slow", "at": "..."}}
create or replace function rank_reports_live() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(rank, jsonb_build_object('s', state, 'at', at)), '{}')
  from (select distinct on (rank) rank, state, at from rank_reports where at > now() - interval '30 minutes' order by rank, at desc) x;
$$;

revoke all on function rank_report_save(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function rank_reports_live() from public, anon, authenticated;
grant execute on function rank_report_save(uuid, uuid, text, text, text) to service_role;
grant execute on function rank_reports_live() to service_role;
