-- 039: saved customers with their own booking link.
-- The firm adds a customer once (name, mobile, email, usual pickup and drop-off) in Settings. Each customer gets a
-- private link (book.html?k=<code>). Booking through that link fills in who they are, so the passenger only types
-- the trip. The request is an ordinary booking-form request (its own page, price, Book it, driver updates, as in 032)
-- with the customer on it, so the office can see who it was and every trip they've made.
-- The company is on every saved customer row, and a request can only point at a customer of the same firm.
-- The link code is a random UUID, only made by the database; staff can't choose it. Making a new code stops the
-- old link working. Turning a customer off stops their link too.

create table if not exists saved_customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  phone text not null check (phone ~ '^[0-9]{10,15}$'),
  email text check (email is null or length(email) <= 120),
  usual_pickup text check (usual_pickup is null or length(usual_pickup) <= 200),
  usual_dropoff text check (usual_dropoff is null or length(usual_dropoff) <= 200),
  notes text check (notes is null or length(notes) <= 1000),          -- office only: never shown on the link
  link_token uuid not null default gen_random_uuid(),
  active boolean not null default true,
  last_used_at timestamptz,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (link_token)
);
create index if not exists saved_customers_company on saved_customers (company_id, name);

alter table saved_customers enable row level security;
drop policy if exists sc_read on saved_customers;
drop policy if exists sc_write on saved_customers;
create policy sc_read on saved_customers for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
create policy sc_write on saved_customers for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));
drop trigger if exists keep_company on saved_customers;
create trigger keep_company before update on saved_customers for each row execute function keep_company();
-- Staff can read and change everything except the link code, which only the database makes (new_customer_link).
revoke all on saved_customers from public, anon, authenticated;
grant select, delete on saved_customers to authenticated;
grant insert (company_id, name, phone, email, usual_pickup, usual_dropoff, notes, active, created_by) on saved_customers to authenticated;
grant update (name, phone, email, usual_pickup, usual_dropoff, notes, active) on saved_customers to authenticated;
grant all on saved_customers to service_role;

-- Which saved customer a request came from. Same firm only; removing the customer keeps the request.
alter table enquiries add column if not exists customer_id uuid;
alter table enquiries drop constraint if exists enquiries_customer_id_fkey;
alter table enquiries add constraint enquiries_customer_id_fkey
  foreign key (company_id, customer_id) references saved_customers (company_id, id) on delete set null (customer_id);
create index if not exists enquiries_customer on enquiries (customer_id) where customer_id is not null;

-- A new link for one customer (the old one stops working). Owners and dispatchers of that firm only.
create or replace function new_customer_link(p_customer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; t uuid := gen_random_uuid();
begin
  select company_id into c from saved_customers where id = p_customer;
  if c is null or not has_role(c, '{owner,dispatcher}') then raise exception 'Customer not found'; end if;
  update saved_customers set link_token = t where id = p_customer and company_id = c;
  perform audit(c, 'customer.new_link', jsonb_build_object('customer', p_customer));
  return t;
end $$;
revoke all on function new_customer_link(uuid) from public, anon;
grant execute on function new_customer_link(uuid) to authenticated;

-- What the link page shows: the firm, the customer's first name, the last 3 digits of their mobile and their usual
-- places. Not their full number, email or the office notes, in case the link is passed on. Server only.
create or replace function public_customer_link(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', c.name, 'slug', c.slug, 'whatsapp', c.wa_display_number,
    'name', split_part(trim(s.name), ' ', 1), 'phone_end', right(s.phone, 3), 'has_email', s.email is not null,
    'usual_pickup', s.usual_pickup, 'usual_dropoff', s.usual_dropoff)
  from saved_customers s join companies c on c.id = s.company_id
  where p_token is not null and s.link_token = p_token and s.active and not company_blocked(c.id)
$$;

-- A request from the link: the trip from the page, who they are from the saved customer. The same checks and limits
-- as the public booking form (it goes through public_enquiry), then the customer is put on the request.
-- Answers the request ref and the code for its own page. Server only.
create or replace function public_customer_enquiry(p_token uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s saved_customers; slug text; r text; q uuid;
begin
  select * into s from saved_customers where p_token is not null and link_token = p_token and active;
  if s.id is null then raise exception 'This booking link isn''t working any more. Please contact the cab company.'; end if;
  select c.slug into slug from companies c where c.id = s.company_id and not company_blocked(c.id);
  if slug is null then raise exception 'This booking link isn''t working any more. Please contact the cab company.'; end if;
  r := public_enquiry(slug, coalesce(p, '{}'::jsonb) - 'contact_name' - 'contact_phone' - 'contact_email'
        || jsonb_build_object('contact_name', s.name, 'contact_phone', s.phone, 'contact_email', s.email));
  update enquiries set customer_id = s.id where company_id = s.company_id and ref = r returning track_token into q;
  update saved_customers set last_used_at = now() where id = s.id;
  return jsonb_build_object('ref', r, 'q', q);
end $$;

revoke all on function public_customer_link(uuid), public_customer_enquiry(uuid, jsonb) from public, anon, authenticated;
grant execute on function public_customer_link(uuid), public_customer_enquiry(uuid, jsonb) to service_role;
