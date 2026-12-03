-- Fixed prices for one client: a list of { "a": place or zone, "b": place or zone, "pence": price } on the client's
-- own row. The company is already on every accounts row, and the existing accounts rules (only that firm's staff,
-- and the client's own login for reading) cover the new column. No new table.
-- Zones themselves live in companies.settings.tariff.zones, next to the firm's other prices.
alter table accounts add column if not exists fixed_prices jsonb not null default '[]'::jsonb;
alter table accounts drop constraint if exists accounts_fixed_prices_list;
alter table accounts add constraint accounts_fixed_prices_list
  check (jsonb_typeof(fixed_prices) = 'array' and jsonb_array_length(fixed_prices) <= 200);
