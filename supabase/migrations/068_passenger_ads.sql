-- 068: adverts on the passenger screen (the tablet facing the back seat: driver app's passenger screen and the
-- TaxiDesk Translator app). The firm's adverts and their on/off switch live in companies.settings.passenger_ads
-- ({on, ads: [{id, text, sub, image, until}]}), set by the owner in Settings > Passenger screen. Off until switched on.
--  * ad_views: how many times each advert was shown, per day. Carries its company; the office can read its own only.
--    Nothing about the passenger is kept.
--  * count_ad_views(): server only (the driver function, when a tablet reports what it showed).
-- Safe to run more than once.

create table if not exists ad_views (
  company_id uuid not null references companies(id) on delete cascade,
  ad_id text not null check (length(ad_id) between 1 and 40),
  day date not null default current_date,
  views int not null default 0,
  primary key (company_id, ad_id, day)
);
alter table ad_views enable row level security;
drop policy if exists ad_views_read on ad_views;
create policy ad_views_read on ad_views for select to authenticated using (is_member(company_id));
revoke all on ad_views from anon;
revoke insert, update, delete on ad_views from authenticated;

create or replace function count_ad_views(c uuid, ids text[]) returns void
language sql security definer set search_path = public as $$
  insert into ad_views (company_id, ad_id, day, views)
  select c, x, current_date, count(*) from unnest(ids[1:50]) x where length(x) between 1 and 40 group by x
  on conflict (company_id, ad_id, day) do update set views = ad_views.views + excluded.views
$$;
revoke all on function count_ad_views(uuid, text[]) from public, anon, authenticated;
grant execute on function count_ad_views(uuid, text[]) to service_role;
