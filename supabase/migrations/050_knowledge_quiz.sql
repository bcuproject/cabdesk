-- 050: the daily Knowledge quiz in the TaxiCode driver app, set up like the Knowledge Challenge in London Cabbie
-- Companion: 4-answer questions in categories (London knowledge, taxi regulations, road signs ...), each with a
-- one-line explanation and a checkable source. Five a day, the same for every driver, and a practice round of 10.
-- When there aren't enough questions here, the app makes more from TfL's rank list (so those answers are always right).
-- The platform admin adds and edits questions in Admin > Quiz and sets the sponsor line. 051 loads the London ones.
-- Both tables belong to the platform, not to any firm: no firm can read or change them. Drivers get today's
-- questions through the taxicode server function (service role); the admin changes them with the admin_* functions,
-- which check is_platform_admin() on every call.

create table if not exists quiz_questions (
  id uuid primary key default gen_random_uuid(),
  question text not null check (length(question) between 5 and 300),
  options text[] not null check (cardinality(options) between 2 and 5),
  answer int not null,                                   -- which option is right, counting from 0
  explain text check (length(explain) <= 400),           -- shown after the driver answers
  source text check (length(source) <= 300),              -- where the answer can be checked
  category text not null default 'london' check (category in ('local','london','landmarks','regulations','road_signs')),
  run_on date,                                           -- a set day (London date); null = used on a day picked for it
  active boolean not null default true,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  check (answer >= 0 and answer < cardinality(options))
);
alter table quiz_questions enable row level security;   -- no policies: server and admin functions only
revoke all on quiz_questions from anon, authenticated;

create table if not exists platform_settings (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table platform_settings enable row level security;
revoke all on platform_settings from anon, authenticated;
insert into platform_settings (key, value) values ('quiz_sponsor', '"Sponsored by Shaun Wallace"') on conflict (key) do nothing;

-- Today's questions (server only): any set for today, then others chosen for the day, 5 in all, the same for everyone.
-- p_practice: 10 at random instead, for "Practice round" (a different set each time).
create or replace function quiz_today(p_day date, p_practice boolean default false) returns jsonb
language sql volatile security definer set search_path = public as $$
  select jsonb_build_object(
    'sponsor', (select value #>> '{}' from platform_settings where key = 'quiz_sponsor'),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('q', q.question, 'options', q.options, 'answer', q.answer, 'explain', q.explain,
        'source', q.source, 'category', q.category) order by q.ord)
      from (
        select x.*, row_number() over (order by (x.run_on is not distinct from p_day and not p_practice) desc,
          case when p_practice then random()::text else md5(x.id::text || p_day::text) end) as ord
        from quiz_questions x
        where x.active and (p_practice or x.run_on is null or x.run_on = p_day)
      ) q where q.ord <= case when p_practice then 10 else 5 end), '[]'))
$$;

create or replace function admin_quiz() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return jsonb_build_object(
    'sponsor', (select value #>> '{}' from platform_settings where key = 'quiz_sponsor'),
    'questions', coalesce((select jsonb_agg(to_jsonb(q) - 'created_by' order by q.run_on nulls last, q.created_at desc) from quiz_questions q), '[]'));
end $$;

create or replace function admin_quiz_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare i uuid := nullif(p->>'id', '')::uuid; opts text[];
begin
  perform admin_check();
  opts := (select array_agg(btrim(x)) from jsonb_array_elements_text(p->'options') x where btrim(x) <> '');
  if i is null then
    insert into quiz_questions (question, options, answer, explain, source, category, run_on, active, created_by)
    values (btrim(p->>'question'), opts, (p->>'answer')::int, nullif(btrim(p->>'explain'), ''), nullif(btrim(p->>'source'), ''),
            coalesce(nullif(p->>'category', ''), 'london'), nullif(p->>'run_on', '')::date, coalesce((p->>'active')::boolean, true), auth.uid())
    returning id into i;
  else
    update quiz_questions set question = btrim(p->>'question'), options = opts, answer = (p->>'answer')::int,
      explain = nullif(btrim(p->>'explain'), ''), source = nullif(btrim(p->>'source'), ''),
      category = coalesce(nullif(p->>'category', ''), 'london'), run_on = nullif(p->>'run_on', '')::date, active = coalesce((p->>'active')::boolean, true)
    where id = i;
    if not found then raise exception 'Question not found'; end if;
  end if;
  return i;
exception when check_violation or not_null_violation or invalid_text_representation then
  raise exception 'Please check the question: 2 to 5 answers, and tick the right one';
end $$;

create or replace function admin_quiz_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  delete from quiz_questions where id = p_id;
end $$;

create or replace function admin_quiz_sponsor(p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  insert into platform_settings (key, value, updated_at) values ('quiz_sponsor', to_jsonb(left(coalesce(btrim(p_text), ''), 120)), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

revoke all on function quiz_today(date, boolean), admin_quiz(), admin_quiz_save(jsonb), admin_quiz_delete(uuid), admin_quiz_sponsor(text)
  from public, anon, authenticated;
grant execute on function quiz_today(date, boolean) to service_role;
grant execute on function admin_quiz(), admin_quiz_save(jsonb), admin_quiz_delete(uuid), admin_quiz_sponsor(text) to authenticated;
