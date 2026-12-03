-- Drivers for an enquiry, before it is booked: every driver of the enquiry's company, with the reason they can't do
-- it (cab, checks, documents, "off today", or the rota at that time), or null when they fit. The office screen then
-- checks each fitting driver's other jobs that day for overlaps, using travel times it works out from the postcodes.
-- Nothing new is stored: this only reads, with the caller's own rights (only owners and dispatchers of that firm
-- get rows), so firms stay separate exactly as before.

create or replace function enquiry_drivers(p_enquiry uuid, p_minutes int default null)
returns table (driver_id uuid, name text, ref text, phone text, model text, rating numeric, status text, reason text)
language plpgsql stable set search_path = public as $$
declare e enquiries; a accounts; cr jsonb; b bookings; d drivers; why text; mins int; k text; day date; per int;
begin
  select * into e from enquiries x where x.id = p_enquiry and has_role(x.company_id, '{owner,dispatcher}');
  if e.id is null then return; end if;
  select * into a from accounts x where x.id = e.account_id and x.company_id = e.company_id;
  per := ceil(e.pax::numeric / greatest(e.cabs_needed, 1))::int;
  cr := '{"models":[],"colour":"","plain":false,"zec":false,"privacy":false,"wifi":false,"child":false,"swivel":false,"card":false,
          "maxAge":15,"minRating":4.0,"minYears":0,"allLondon":false,"lang":"","nda":false,"vip":false,"dbs":true,"suit":false,
          "female":false,"airport":false,"avail":true,"maxKm":40}'::jsonb
        || coalesce((select p.crit from driver_profiles p where p.company_id = e.company_id and p.id = coalesce(e.profile_id, a.profile_id)), '{}'::jsonb)
        || coalesce(a.prefs, '{}'::jsonb)
        || jsonb_build_object('minSeats', least(per, 6), 'minBags', least(ceil(e.bags::numeric / greatest(e.cabs_needed, 1))::int, 5))
        || enquiry_crit(e.vehicle_type, e.wants);
  -- driver_fail without a time: everything except the rota and job clashes, which are checked below and on screen
  b.company_id := e.company_id;
  mins := least(720, greatest(15, coalesce(p_minutes, (select (settings->>'job_minutes')::int from companies where id = e.company_id), 60)));
  day := (e.pickup_at at time zone 'Europe/London')::date;
  for d in select * from drivers x where x.company_id = e.company_id order by x.name loop
    why := driver_fail(d, cr, b, a);
    if why is null then
      select x.kind into k from rota_blocks(d.id, e.pickup_at, e.pickup_at + make_interval(mins => mins)) x where x.kind <> 'shift' order by x.s limit 1;
      if k is not null then
        why := 'Away: ' || case k when 'holiday' then 'holiday' when 'school_run' then 'school run' else 'other commitment' end;
      elsif exists (select 1 from driver_rota r where r.driver_id = d.id and r.kind = 'shift' and r.weekdays is not null
                      and (r.starts_on is null or r.starts_on <= day) and (r.ends_on is null or r.ends_on >= day))
            and not exists (select 1 from rota_blocks(d.id, e.pickup_at, e.pickup_at + interval '1 second') x where x.kind = 'shift') then
        why := 'Not on shift then';
      end if;
    end if;
    driver_id := d.id; name := d.name; ref := d.ref; phone := d.phone; model := d.model; rating := d.rating; status := d.status; reason := why;
    return next;
  end loop;
end $$;
revoke all on function enquiry_drivers(uuid, int) from public, anon;
grant execute on function enquiry_drivers(uuid, int) to authenticated;
