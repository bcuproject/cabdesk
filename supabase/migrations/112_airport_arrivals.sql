-- Arrivals at an airport, and how one flight stands, for drivers without a job for it (_shared/flight_board.ts).
-- One saved list for every driver. The flight service is paid for by the look-up, and booked pickups need it more, so these have their own
-- allowance: each look-up is taken from it here before it's made, by the day and by the month.
create table if not exists flight_boards (key text primary key, info jsonb, checked_at timestamptz, asked_at timestamptz);   -- key: an airport (BHX), or a flight and its day (BA117 2027-01-01)
create table if not exists flight_board_use (day date primary key, units int not null default 0);
alter table flight_boards enable row level security;          -- no policies: the server functions only
alter table flight_board_use enable row level security;
revoke all on flight_boards, flight_board_use from anon, authenticated;
grant select, insert, update, delete on flight_boards, flight_board_use to service_role;

-- What is saved, and go: true when the caller should look it up now (2 units, already counted). spent: it's old or missing, and today's or this month's allowance has gone.
create or replace function flight_board_take(p_key text, p_fresh_min int, p_day int, p_month int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b flight_boards; v_day date := (now() at time zone 'Europe/London')::date; v_old boolean; v_spent boolean := false; v_go boolean := false;
begin
  perform pg_advisory_xact_lock(hashtext('flight_board'));
  delete from flight_boards where greatest(checked_at, asked_at) < now() - interval '2 days';
  select * into b from flight_boards where key = p_key;
  v_old := b.checked_at is null or b.checked_at < now() - make_interval(mins => p_fresh_min);
  if v_old and (b.asked_at is null or b.asked_at < now() - interval '2 minutes') then      -- not while another driver's look-up is on its way, or has just failed
    v_spent := coalesce((select units from flight_board_use where day = v_day), 0) + 2 > p_day
      or coalesce((select sum(units) from flight_board_use where day >= date_trunc('month', v_day)::date), 0) + 2 > p_month;
    if not v_spent then
      v_go := true;
      insert into flight_board_use (day, units) values (v_day, 2) on conflict (day) do update set units = flight_board_use.units + 2;
      insert into flight_boards (key, asked_at) values (p_key, now()) on conflict (key) do update set asked_at = now();
    end if;
  end if;
  return jsonb_build_object('info', b.info, 'checked_at', b.checked_at, 'go', v_go, 'spent', v_spent);
end $$;
revoke all on function flight_board_take(text, int, int, int) from public, anon, authenticated;
grant execute on function flight_board_take(text, int, int, int) to service_role;
