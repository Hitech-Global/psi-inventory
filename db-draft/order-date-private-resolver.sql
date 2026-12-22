-- REVIEW DRAFT: never run automatically. Requires approved production migration
-- and real PostgreSQL role/permission integration testing first.
BEGIN;
CREATE ROLE psi_order_date_resolver NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- PostgreSQL 17 creator administration is explicit and not inherited.
GRANT psi_order_date_resolver TO postgres WITH INHERIT FALSE, SET TRUE;
CREATE SCHEMA psi_private;
REVOKE ALL ON SCHEMA psi_private FROM PUBLIC, anon, authenticated;
GRANT USAGE, CREATE ON SCHEMA psi_private TO psi_order_date_resolver;
GRANT USAGE ON SCHEMA public TO psi_order_date_resolver;
GRANT SELECT (order_no, sku_code, brand, country, platform, platform_store, order_date)
  ON public.sales_records TO psi_order_date_resolver;
-- Existing sales_records RLS stays enabled. This policy is only for the
-- non-login function owner; no changes to the existing gateway role/policy.
CREATE POLICY psi_order_date_resolver_select ON public.sales_records
  FOR SELECT TO psi_order_date_resolver USING (true);

CREATE FUNCTION psi_private.lookup_original_order_date(
  p_order_no text, p_sku text, p_brand text, p_country text,
  p_platform text, p_store text
) RETURNS TABLE(status text, order_date text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN count(*) = 0 THEN 'missing'
    WHEN count(s.order_date) = count(*) AND count(DISTINCT s.order_date) = 1
      AND min(s.order_date) ~ '^\d{4}-\d{2}-\d{2}$' THEN 'matched'
    ELSE 'ambiguous'
  END,
  CASE WHEN count(*) > 0 AND count(s.order_date) = count(*)
    AND count(DISTINCT s.order_date) = 1
    AND min(s.order_date) ~ '^\d{4}-\d{2}-\d{2}$' THEN min(s.order_date)
    ELSE NULL END
  FROM public.sales_records s
  WHERE s.order_no = p_order_no AND s.sku_code = p_sku
    AND lower(btrim(s.brand)) = p_brand AND s.country = p_country
    AND lower(btrim(s.platform)) = lower(p_platform) AND s.platform_store = p_store
    AND length(p_order_no) BETWEEN 1 AND 150
    AND length(p_sku) BETWEEN 1 AND 150
    AND length(p_brand) BETWEEN 1 AND 100
    AND length(p_country) BETWEEN 1 AND 150
    AND length(p_platform) BETWEEN 1 AND 150
    AND length(p_store) BETWEEN 1 AND 150
    AND p_order_no = btrim(p_order_no) AND p_sku = btrim(p_sku)
    AND p_brand = btrim(p_brand) AND p_country = btrim(p_country)
    AND p_platform = btrim(p_platform) AND p_store = btrim(p_store)
    AND '*' NOT IN (p_order_no,p_sku,p_brand,p_country,p_platform,p_store)
$function$;
-- Transferring ownership requires an executing migration role with SET ROLE
-- permission for the new role. Verify in staging before production.
-- Set function ACL while the migration actor still owns it. After ownership
-- transfer the actor intentionally does not inherit the resolver role.
REVOKE ALL ON FUNCTION psi_private.lookup_original_order_date(text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA psi_private TO psi_mcp_reader;
GRANT EXECUTE ON FUNCTION psi_private.lookup_original_order_date(text,text,text,text,text,text) TO psi_mcp_reader;
ALTER FUNCTION psi_private.lookup_original_order_date(text,text,text,text,text,text) OWNER TO psi_order_date_resolver;
REVOKE CREATE ON SCHEMA psi_private FROM psi_order_date_resolver;
-- Guard: existing gateway must not gain SELECT of raw order number.
DO $guard$ BEGIN
 IF has_column_privilege('psi_mcp_reader','public.sales_records','order_no','SELECT') THEN
  RAISE EXCEPTION 'Gateway raw order number access must remain prohibited';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
   WHERE r.rolname='psi_order_date_resolver' AND m.member=(SELECT oid FROM pg_roles WHERE rolname='psi_mcp_reader')) THEN
  RAISE EXCEPTION 'Gateway must not be a member of resolver role';
 END IF;
END $guard$;
COMMIT;
