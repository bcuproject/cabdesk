-- Run after migration 076 (rank reports). Rolled back at the end. Each line says what it should be in brackets.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
do $$
declare i int;
begin
  delete from rank_reports;
  perform rank_report_save(null, null, 'T1', 'TR1', 'slow');
  update rank_reports set at = now() - interval '5 minutes' where rank = 'TR1';
  perform rank_report_save(null, null, 'T2', 'TR1', 'waiting');
  insert into t_out(k,v) select 'The newest report wins (waiting)', rank_reports_live()->'TR1'->>'s';
  perform rank_report_save(null, null, 'T2', 'TR1', 'moving');
  insert into t_out(k,v) select 'A driver''s new report replaces their last (2 rows, moving)', count(*) || ' rows, ' || (rank_reports_live()->'TR1'->>'s') from rank_reports;
  update rank_reports set at = now() - interval '31 minutes';
  insert into t_out(k,v) select 'Nothing shows after 30 minutes ({})', rank_reports_live()::text;
  update rank_reports set at = now() - interval '25 hours';
  perform rank_report_save(null, null, 'T1', 'TR5', 'slow');
  insert into t_out(k,v) select 'Rows over a day old go (1)', count(*)::text from rank_reports;
  begin perform rank_report_save(null, null, null, 'TR1', 'slow'); insert into t_out(k,v) values ('Nobody''s report (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Nobody''s report (refused)', 'refused'); end;
  begin perform rank_report_save(null, null, 'T1', 'TR1', 'great'); insert into t_out(k,v) values ('An unknown state (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('An unknown state (refused)', 'refused'); end;
  begin for i in 10..25 loop perform rank_report_save(null, null, 'T3', 'TR' || i, 'slow'); end loop; insert into t_out(k,v) values ('Sixteen ranks in an hour (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Sixteen ranks in an hour (refused)', 'refused'); end;
end $$;
select k, v from t_out order by i;
rollback;
