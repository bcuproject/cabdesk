-- Run after migration 112 (arrivals at an airport): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
do $$
declare r jsonb;
begin
  delete from flight_boards; delete from flight_board_use;
  r := flight_board_take('BHX', 60, 4, 100); perform pg_temp.t('the first driver looks it up', (r->>'go')::boolean and r->'info' = 'null');
  r := flight_board_take('BHX', 60, 4, 100); perform pg_temp.t('the next waits for that one', not (r->>'go')::boolean and not (r->>'spent')::boolean);
  update flight_boards set info = '[1]', checked_at = now() where key = 'BHX';
  r := flight_board_take('BHX', 60, 4, 100); perform pg_temp.t('then everyone has the saved list', not (r->>'go')::boolean and r->'info' = '[1]');
  update flight_boards set checked_at = now() - interval '61 minutes', asked_at = now() - interval '61 minutes' where key = 'BHX';
  r := flight_board_take('BHX', 60, 4, 100); perform pg_temp.t('an old list is looked up again, and still given', (r->>'go')::boolean and r->'info' = '[1]');
  r := flight_board_take('LHR', 60, 4, 100); perform pg_temp.t('not past the day''s allowance', not (r->>'go')::boolean and (r->>'spent')::boolean);
  update flight_board_use set day = day - 1;
  perform pg_temp.t('nor the month''s', (flight_board_take('LHR', 60, 4, case when extract(day from now() at time zone 'Europe/London') = 1 then 0 else 4 end)->>'spent')::boolean);
  perform pg_temp.t('a new day has its own', (flight_board_take('LHR', 60, 4, 100)->>'go')::boolean);
  perform pg_temp.t('only the server can', not has_function_privilege('authenticated', 'flight_board_take(text,int,int,int)', 'execute') and not has_table_privilege('anon', 'flight_boards', 'select'));
end $$;
select k, v from t_out order by i;
rollback;
