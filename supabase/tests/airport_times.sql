-- Checks migration 042 (flight delays on airport pickups). Read-only: changes nothing. Every line should say "ok".
select 'flight_watch table, read-only for staff' as what,
  case when exists (select 1 from pg_tables where tablename = 'flight_watch' and rowsecurity)
        and exists (select 1 from pg_policies where tablename = 'flight_watch' and policyname = 'fw_read' and cmd = 'SELECT')
        and not has_table_privilege('authenticated', 'flight_watch', 'INSERT')
        and not has_table_privilege('anon', 'flight_watch', 'SELECT') then 'ok' else 'MISSING' end as result
union all
select 'a job''s firm is checked on every row', case when exists (select 1 from pg_trigger where tgname = 'flight_watch_firm') then 'ok' else 'MISSING' end
union all
select 'the 10-minute schedule is on', coalesce((select case when active and schedule = '*/10 * * * *' then 'ok' else 'NOT ACTIVE' end from cron.job where jobname = 'cabdesk-flight-watch'), 'MISSING')
union all
select 'its key is in the vault (not shown)', case when exists (select 1 from vault.secrets where name = 'cabdesk_flight_watch') then 'ok' else 'MISSING' end
union all
select 'only the server can check the key', case when not has_function_privilege('anon', 'flight_watch_key_ok(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'flight_watch_key_ok(text)', 'EXECUTE') then 'ok' else 'OPEN!' end
union all
select 'boarding cards keep long-haul', case when pg_get_functiondef('public_flight_info(text,text,jsonb)'::regprocedure) like '%long_haul%' then 'ok' else 'OLD VERSION' end
union all
select 'last calls of the flights function (needs a minute after applying)',
  coalesce((select string_agg(coalesce(status_code::text, 'no answer') || ' at ' || to_char(created at time zone 'Europe/London', 'HH24:MI'), ', ')
            from (select status_code, created from net._http_response order by created desc limit 3) r), 'none yet');
