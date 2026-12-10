-- 052: the platform admin can email a TaxiCode driver their code and a new private link (Admin > TaxiCodes).
-- Only a hash of each driver's private key is kept, so the old link can't be sent again: this makes a new key, which
-- replaces the old one (the old link stops working). The taxicode server function calls it with the admin's own login
-- and emails the link straight away. admin_check() refuses anyone who isn't the platform admin.

create or replace function admin_taxicode_rekey(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; k text := taxicode_new_key();
begin
  perform admin_check();
  update taxicodes set key_hash = taxicode_hash(k), updated_at = now() where code = upper(btrim(p_code)) returning * into t;
  if t.code is null then raise exception 'No driver has that TaxiCode'; end if;
  return jsonb_build_object('code', t.code, 'key', k, 'email', t.email, 'name', t.name);
end $$;

revoke all on function admin_taxicode_rekey(text) from public, anon, authenticated;
grant execute on function admin_taxicode_rekey(text) to authenticated;
