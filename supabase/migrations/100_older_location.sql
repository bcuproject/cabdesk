-- Dispatcher calls: a driver who is ON is still rung when their phone hasn't sent its location for a while (a tablet asleep, the app in the
-- background), as long as the app can be reached. It was 10 minutes, so on 27 December a driver who was ON and last placed 21 minutes
-- before wasn't rung in the app at all. As 099 otherwise. To go back, run 099's partner_call_can again.
create or replace function partner_call_can(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partner_call_drivers a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available'
      and exists (select 1 from taxicode_rows(d.taxicode) x where x.company_id = d.company_id and x.driver_id = d.id)
      -- where they are: from the last 30 minutes, or 2 hours with the app open now. General Dispatcher's own driver page goes by the same
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - case when a.open_at > now() - interval '70 seconds' then interval '2 hours' else interval '30 minutes' end
      and driver_expired(d) is null
      and (a.away_at is null or a.away_at < now() - interval '45 seconds')
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))
      -- lines still going, at any of their firms: none, or one from here with nothing left but the job. A rank trip is the one.
      and (select count(*) = 0 or (count(*) = 1 and not partner_trip_on(p_company, p_driver) and bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null))
        from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
        where partner_call_live(l) and not partner_call_aside(l))
      and not exists (
        select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
        where (o.busy and not o.call_busy) or o.status = 'on a job'
          -- Busy from a call whose line has gone: not a follow-on, so as before
          or (o.busy and not partner_trip_on(p_company, p_driver) and not exists (select 1 from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and partner_call_live(l)))
          or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
            and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
          or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))))
$$;
