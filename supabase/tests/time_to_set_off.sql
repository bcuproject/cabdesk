-- Run after migration 113 (time to set off). Rolled back at the end. Every line should end in ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(p_k text, p_ok boolean) returns void language sql as $$ insert into t_out (k, v) values (p_k, case when p_ok then 'ok' else 'WRONG' end) $$;
do $$
declare c uuid; d uuid; b uuid; v_cab uuid; l uuid := gen_random_uuid(); ln uuid := gen_random_uuid(); p timestamptz := now() + interval '100 minutes'; x record; tc text; f text;
begin
  insert into companies (name, slug) values ('Set Off Test', 'set-off-test') returning id into c;
  tc := taxicode_register('{"name":"Terry Taxi","phone":"07700 900655","ref":"12345","plate":"lx21 abd","badge_expiry":"2099-01-01"}')->>'code';
  insert into drivers (company_id, name, phone, taxicode, status, live_lat, live_lng, live_at) values (c, 'Terry Taxi', '447700900655', tc, 'available', 51.5, -0.12, now()) returning id into d;
  insert into bookings (company_id, pickup, dropoff, pickup_at, pickup_lat, pickup_lng) values (c, '1 High Street', 'Station', p, 51.6, -0.2) returning id into b;
  insert into booking_cabs (company_id, booking_id, n, status, driver_id, allocated_at) values (c, b, 1, 'allocated', d, now() - interval '1 day') returning id into v_cab;
  insert into partner_call_lines (id, line, company_id, driver_id, rings_until, answered_at, waits, due_at) values (l, ln, c, d, now(), now() - interval '1 day', true, now() + interval '60 minutes');

  select * into x from leave_due() where id = v_cab;
  perform pg_temp.t('a firm''s job, with both places', x.kind = 'firm' and x.pickup_at = p and x.lat = 51.5 and x.pickup_lat = 51.6 and x.line is null);
  select * into x from leave_due() where id = l;
  perform pg_temp.t('a linked system''s job: its line, 45 minutes after it''s due', x.kind = 'line' and x.line = ln and x.pickup_at = now() + interval '105 minutes' and x.code = tc);
  perform pg_temp.t('nothing in the app before it''s looked at', leave_home(c, d) = '[]');
  update drivers set live_at = now() - interval '31 minutes' where id = d;
  perform pg_temp.t('an old position isn''t used', (select lat is null and lng is null from leave_due() where id = v_cab));
  update drivers set remind_mins = '{}' where id = d;
  perform pg_temp.t('not with every reminder off', not exists (select 1 from leave_due() where driver_id = d));
  update drivers set remind_mins = '{60,30}', live_at = now() where id = d;
  update booking_cabs set allocated_at = now() - interval '5 minutes' where id = v_cab;
  perform pg_temp.t('not one they''ve just taken', not exists (select 1 from leave_due() where id = v_cab));
  update booking_cabs set allocated_at = now() - interval '1 day' where id = v_cab;

  perform pg_temp.t('looked at: not told', not leave_set('firm', v_cab, c, d, p, 12, now() + interval '30 minutes', false));
  perform pg_temp.t('so it isn''t looked at again yet', not exists (select 1 from leave_due() where id = v_cab));
  perform pg_temp.t('the app has the drive', leave_home(c, d)->0 @> jsonb_build_object('id', v_cab, 'drive', 12, 'told', null));
  perform pg_temp.t('another driver''s, or another firm''s, can''t be set', not leave_set('firm', v_cab, c, gen_random_uuid(), p, 1, now(), true) and not leave_set('firm', v_cab, gen_random_uuid(), d, p, 1, now(), true));
  p := now() + interval '32 minutes'; update bookings set pickup_at = p where id = b;
  perform pg_temp.t('moved nearer: looked at again', exists (select 1 from leave_due() where id = v_cab));
  perform pg_temp.t('told, once', leave_set('firm', v_cab, c, d, p, 12, now(), true) and not leave_set('firm', v_cab, c, d, p, 12, now(), true));
  perform pg_temp.t('and not looked at again', not exists (select 1 from leave_due() where id = v_cab));
  perform pg_temp.t('and the chosen 30 minutes isn''t sent as well', not exists (select 1 from job_reminders_due() q where q.cab_id = v_cab));
  p := now() + interval '55 minutes'; update bookings set pickup_at = p where id = b;
  perform pg_temp.t('moved: told again', exists (select 1 from leave_due() where id = v_cab) and leave_set('firm', v_cab, c, d, p, 50, now(), true));
  perform pg_temp.t('the chosen 1 hour is that one', not exists (select 1 from job_reminders_due() q where q.cab_id = v_cab));
  p := now() + interval '100 minutes'; update bookings set pickup_at = p where id = b; perform leave_set('firm', v_cab, c, d, p, 90, now(), true);
  p := now() + interval '100 minutes'; update booking_cabs set reminded_for = null, reminded_mins = '{}' where id = v_cab; update drivers set remind_mins = '{120}' where id = d;
  perform pg_temp.t('told well before: a chosen time that isn''t close still comes', exists (select 1 from job_reminders_due() q where q.cab_id = v_cab));
  update booking_cabs set leave_told = null, on_way_at = now() where id = v_cab;
  perform pg_temp.t('not once they''re on the way', not exists (select 1 from leave_due() where id = v_cab) and not leave_set('firm', v_cab, c, d, p, 12, now(), true));

  perform pg_temp.t('the line: told for its real time, once', leave_set('line', l, c, d, now() + interval '105 minutes', 96, now(), true));
  perform pg_temp.t('and not looked at again', not exists (select 1 from leave_due() where id = l));
  update partner_call_lines set due_at = now() - interval '1 second', leave_told = now() + interval '45 minutes' where id = l;
  perform pg_temp.t('then not told that it''s coming up', not exists (select 1 from partner_call_reminders() q where q.code = tc));
  perform pg_temp.t('but Busy', (select busy from drivers where id = d));
  update partner_call_lines set due_told_at = null, leave_told = null where id = l;
  perform pg_temp.t('one who wasn''t told still hears that it''s coming up', exists (select 1 from partner_call_reminders() q where q.code = tc));
  update partner_call_lines set over_at = now() where id = l;
  perform pg_temp.t('over: nothing', not exists (select 1 from leave_due() where id = l) and not leave_set('line', l, c, d, now(), 1, now(), true));

  foreach f in array array['leave_due()', 'leave_set(text, uuid, uuid, uuid, timestamptz, int, timestamptz, boolean)', 'leave_home(uuid, uuid)', 'partner_call_reminders()'] loop
    perform pg_temp.t('server only: ' || f, not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute') and has_function_privilege('service_role', f, 'execute'));
  end loop;
end $$;
select k, v from t_out order by i;
rollback;
