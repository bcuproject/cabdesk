-- 110: "Request payment": the driver sends a passenger a link to pay a price they've agreed, on SumUp's own page (_shared/sumup.ts).
-- The money goes to the driver's own SumUp account, as with the Solo (045). TaxiDesk never holds it, and never sees a card number.
-- The same table as the Solo's payments, so a job's payments stay together. via says which it was. Safe to run more than once.

alter table card_payments add column if not exists via text not null default 'solo';
alter table card_payments drop constraint if exists card_payments_via_check;
alter table card_payments add constraint card_payments_via_check check (via in ('solo', 'link'));
alter table card_payments add column if not exists checkout_id text;     -- SumUp's id for the page they pay on
alter table card_payments add column if not exists link_url text;        -- where the passenger pays
create unique index if not exists card_payments_checkout on card_payments (checkout_id) where checkout_id is not null;
