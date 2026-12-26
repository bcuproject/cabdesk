-- 090: earnings that fill themselves in, by day, week, month and tax year, for drivers signed in with their TaxiCode.
-- Until now a driver typed each day into taxicode_log, and what the Pay screen took stayed on that device. Now one function,
-- taxicode_earnings, puts together:
--  * firm jobs they finished (booking_cabs: the driver's pay, at every firm they said Yes to, also one they've since left);
--  * jobs from a linked system such as General Dispatcher (taxicode_takings, kind 'job'). The driver app sends only when it was done and
--    a fixed fare. Never the passenger or the addresses, and no firm can read it;
--  * what the Pay screen took, card or cash (kind 'pay'), and card payments from before this (card_payments);
--  * their own bookings marked done, at the price they put;
--  * what they still type themselves (taxicode_log): tips, costs, miles, other fares.
-- Nothing counts twice: a payment for a job is part of that job, and an own booking paid on the Pay screen the same day for the same amount
-- counts once. A day typed in before this (on_top false) has its fares as typed, and what the app found for that day isn't added.
-- The driver can leave anything out or change its amount (taxicode_earn_fix). That changes only their own report, never a firm's figures.
-- Everything belongs to one TaxiCode and is reached only through the server functions. Safe to run more than once.

alter table taxicode_log add column if not exists on_top boolean not null default false;   -- added on top of what the app found

create table if not exists taxicode_takings (
  code text not null references taxicodes on delete cascade on update cascade,
  id uuid not null,                              -- made by the app, so sending it twice changes nothing
  kind text not null check (kind in ('pay','job')),
  at timestamptz not null,
  pence int check (pence between 0 and 10000000),   -- a job on the meter has none until it's paid or typed in
  tip_pence int not null default 0 check (tip_pence between 0 and 1000000),   -- on top of pence
  how text check (how in ('card','cash')),
  fare uuid,                                     -- one fare, however many passengers paid it
  cab uuid,                                      -- it paid for this firm job (booking_cabs)
  line uuid,                                     -- it paid for this linked system's job (its row's id is the same)
  card uuid,                                     -- the card_payments row it came from
  created_at timestamptz not null default now(),
  primary key (code, id),
  check (kind = 'job' or (pence is not null and how is not null))
);
create index if not exists taxicode_takings_at on taxicode_takings (code, at);
create table if not exists taxicode_earn_fix (
  code text not null references taxicodes on delete cascade on update cascade,
  item text not null check (item ~ '^(job|gd|own|take):[0-9a-f-]{36}$'),
  off boolean not null default false,
  pence int check (pence between 0 and 10000000),
  primary key (code, item)
);
do $$ declare t text; begin
  foreach t in array '{taxicode_takings,taxicode_earn_fix}'::text[] loop
    execute format('alter table %I enable row level security', t);          -- no policies: the server functions only
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
-- A tip taken with a card payment, on top of amount_pence, which stays the fare (091 takes them). Here so the report can count them whichever goes first.
alter table card_payments add column if not exists tip_pence int not null default 0;
create index if not exists card_payments_driver on card_payments (company_id, driver_id) where status = 'paid';

-- p_items: each job and payment too, not only the days. Days are London days.
create or replace function taxicode_earnings(p_code text, p_from date, p_to date, p_items boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (   -- their row at each firm they said Yes to (a firm they left keeps it on the request)
    select distinct d.company_id, d.id from taxicode_requests r join drivers d on d.id = r.driver_id and d.company_id = r.company_id
    where r.code = p_code and r.status in ('yes','cancelled') and d.taxicode = p_code),
  paid as (
    select t.id, coalesce(t.fare, t.id) as fare, t.at, t.pence, t.tip_pence as tip, t.how, t.cab, t.line from taxicode_takings t where t.code = p_code and t.kind = 'pay'
    union all
    select c.id, c.id, c.created_at, c.amount_pence, c.tip_pence, 'card', c.cab_id, null from card_payments c join mine m on m.id = c.driver_id and m.company_id = c.company_id
    where c.status = 'paid' and not exists (select 1 from taxicode_takings t where t.code = p_code and t.card = c.id)),
  cabs as (
    select bc.id, coalesce(bc.done_at, b.pickup_at) as at, nullif(bc.driver_pay_pence, 0) as pence, co.name, b.ref, bc.outcome
    from mine m join booking_cabs bc on bc.driver_id = m.id and bc.company_id = m.company_id join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    join companies co on co.id = bc.company_id where bc.status = 'done' and not b.is_test),
  gd as (select t.id, t.at, t.pence from taxicode_takings t where t.code = p_code and t.kind = 'job'),
  found as (
    select 'job:' || c.id as item, 'firm' as kind, c.at, coalesce(c.pence, p.pence) as pence, c.name, c.ref, c.outcome, p.how, coalesce(p.tip, 0) as tip
      from cabs c left join lateral (select sum(pence) as pence, sum(tip) as tip, string_agg(distinct how, ' and ' order by how) as how from paid where paid.cab = c.id) p on true
    union all   -- a fixed fare, or what was taken if that's more
    select 'gd:' || g.id, 'gd', g.at, greatest(g.pence, p.pence), null, null, null, p.how, coalesce(p.tip, 0)
      from gd g left join lateral (select sum(pence) as pence, sum(tip) as tip, string_agg(distinct how, ' and ' order by how) as how from paid where paid.line = g.id) p on true
    union all   -- everything else that was taken: a street job, however many passengers split it
    select 'take:' || p.fare, 'street', min(p.at), sum(p.pence), null, null, null, string_agg(distinct p.how, ' and ' order by p.how), sum(p.tip)
      from paid p where not exists (select 1 from cabs where cabs.id = p.cab) and not exists (select 1 from gd where gd.id = p.line) group by p.fare),
  own as (
    select 'own:' || o.id as item, 'own' as kind, o.pickup_at as at, o.price_pence as pence,
      row_number() over (partition by (o.pickup_at at time zone 'Europe/London')::date, o.price_pence order by o.pickup_at) as n
    from taxicode_diary o where o.code = p_code and o.status = 'done'),
  every as (
    select f.item, f.kind, f.at, f.pence, f.name, f.ref, f.outcome, f.how, f.tip from found f
    union all   -- one that was taken on the Pay screen is already there as a street job
    select o.item, o.kind, o.at, o.pence, null, null, null, null, 0 from own o
    where o.pence is null or o.n > (select count(*) from found f left join taxicode_earn_fix x on x.code = p_code and x.item = f.item where f.kind = 'street' and f.pence = o.pence
      and not coalesce(x.off, false) and (f.at at time zone 'Europe/London')::date = (o.at at time zone 'Europe/London')::date)),
  log as (select * from taxicode_log where code = p_code and day between p_from and p_to),
  typed as (select distinct day from log where not on_top and fares_pence > 0),
  items as (
    select e.item, e.kind, e.at, (e.at at time zone 'Europe/London')::date as day, coalesce(x.pence, e.pence)::bigint as pence, e.name, e.ref, e.outcome, e.how, nullif(e.tip, 0)::bigint as tip,
      x.pence is not null as changed, coalesce(x.off, false) as off, t.day is not null as typed
    from every e left join taxicode_earn_fix x on x.code = p_code and x.item = e.item left join typed t on t.day = (e.at at time zone 'Europe/London')::date
    where (e.at at time zone 'Europe/London')::date between p_from and p_to),
  took as (
    select (p.at at time zone 'Europe/London')::date as day, sum(p.pence + p.tip) filter (where p.how = 'card') as card, sum(p.pence + p.tip) filter (where p.how = 'cash') as cash
    from paid p left join taxicode_earn_fix x on x.code = p_code and x.item = 'take:' || p.fare
    where (p.at at time zone 'Europe/London')::date between p_from and p_to and not coalesce(x.off, false) group by 1),
  auto as (
    select day, count(*) as jobs, coalesce(sum(pence), 0) as fares, coalesce(sum(tip), 0) as tips, coalesce(sum(pence) filter (where kind = 'firm'), 0) as firm, coalesce(sum(pence) filter (where kind = 'gd'), 0) as gd,
      coalesce(sum(pence) filter (where kind = 'street'), 0) as street, coalesce(sum(pence) filter (where kind = 'own'), 0) as own, count(*) filter (where pence is null) as no_fare
    from items where not off and not typed group by day),
  hand as (
    select day, sum(jobs) as jobs, sum(fares_pence) as fares, sum(tips_pence) as tips, sum(costs_pence) as costs, sum(miles) as miles, string_agg(note, '; ' order by created_at) as note
    from log group by day),
  days as (
    select day, coalesce(a.jobs, 0) + coalesce(h.jobs, 0) as jobs, coalesce(a.fares, 0) + coalesce(h.fares, 0) as fares, coalesce(a.tips, 0) + coalesce(h.tips, 0) as tips, coalesce(h.costs, 0) as costs,
      coalesce(h.miles, 0) as miles, coalesce(a.firm, 0) as firm, coalesce(a.gd, 0) as gd, coalesce(a.street, 0) as street, coalesce(a.own, 0) as own, coalesce(h.fares, 0) as hand,
      coalesce(t.card, 0) as card, coalesce(t.cash, 0) as cash, coalesce(a.no_fare, 0) as no_fare, exists (select 1 from typed y where y.day = d.day) as typed, h.note
    from (select day from auto union select day from hand union select day from took) d left join auto a using (day) left join hand h using (day) left join took t using (day))
  select jsonb_build_object('days', coalesce((select jsonb_agg(to_jsonb(d) order by d.day) from days d), '[]'))
    || case when p_items then jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(i)) order by i.at desc, i.item) from items i), '[]'),
      'logs', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'day', l.day, 'fares', l.fares_pence, 'tips', l.tips_pence, 'costs', l.costs_pence, 'miles', l.miles, 'jobs', l.jobs, 'note', l.note)
        order by l.day desc, l.created_at desc) from log l), '[]')) else '{}' end
$$;
revoke all on function taxicode_earnings(text, date, date, boolean) from public, anon, authenticated;
grant execute on function taxicode_earnings(text, date, date, boolean) to service_role;
