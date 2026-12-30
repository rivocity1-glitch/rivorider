-- Narrowly scoped RPCs allowing authenticated riders to read display metadata
-- ONLY for vendors assigned to them (via rider_vendor_assignments) or linked to
-- orders explicitly assigned to them (orders.rider_id = current_rider_id()).
--
-- Keeps RLS on public.vendors and public.vendor_profiles completely intact:
-- riders never gain access to vendor auth_user_id, email, KYC, or bank fields.
--
-- Matches existing repository convention (rls_private.get_rider_vendor_locations).

CREATE SCHEMA IF NOT EXISTS rls_private;

CREATE OR REPLACE FUNCTION rls_private.get_rider_assigned_vendors()
RETURNS TABLE (
  vendor_id uuid,
  shop_name text,
  store_name text,
  store_status text,
  city text,
  address_line1 text,
  address_line2 text,
  phone text,
  latitude numeric,
  longitude numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT
    v.id AS vendor_id,
    v.shop_name,
    vp.store_name,
    vp.store_status,
    vp.city,
    vp.address_line1,
    vp.address_line2,
    v.phone,
    vp.latitude,
    vp.longitude
  FROM public.rider_vendor_assignments rva
  JOIN public.vendors v ON v.id = rva.vendor_id
  LEFT JOIN public.vendor_profiles vp ON vp.vendor_id = v.id
  WHERE rva.rider_id = public.current_rider_id()
  ORDER BY COALESCE(vp.store_name, v.shop_name) ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_rider_assigned_vendors()
RETURNS TABLE (
  vendor_id uuid,
  shop_name text,
  store_name text,
  store_status text,
  city text,
  address_line1 text,
  address_line2 text,
  phone text,
  latitude numeric,
  longitude numeric
)
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public', 'rls_private', 'auth', 'pg_temp'
AS $$
  SELECT * FROM rls_private.get_rider_assigned_vendors();
$$;

REVOKE ALL ON FUNCTION rls_private.get_rider_assigned_vendors() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_rider_assigned_vendors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rls_private.get_rider_assigned_vendors() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_rider_assigned_vendors() TO authenticated;

CREATE OR REPLACE FUNCTION rls_private.get_rider_order_vendors(p_vendor_ids uuid[])
RETURNS TABLE (
  vendor_id uuid,
  shop_name text,
  store_name text,
  phone text,
  store_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT
    v.id AS vendor_id,
    v.shop_name,
    vp.store_name,
    v.phone,
    vp.store_status
  FROM public.vendors v
  LEFT JOIN public.vendor_profiles vp ON vp.vendor_id = v.id
  WHERE v.id = ANY(COALESCE(p_vendor_ids, ARRAY[]::uuid[]))
    AND (
      EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.vendor_id = v.id
          AND o.rider_id = public.current_rider_id()
      )
      OR EXISTS (
        SELECT 1
        FROM public.rider_vendor_assignments rva
        WHERE rva.vendor_id = v.id
          AND rva.rider_id = public.current_rider_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.get_rider_order_vendors(p_vendor_ids uuid[])
RETURNS TABLE (
  vendor_id uuid,
  shop_name text,
  store_name text,
  phone text,
  store_status text
)
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'public', 'rls_private', 'auth', 'pg_temp'
AS $$
  SELECT * FROM rls_private.get_rider_order_vendors(p_vendor_ids);
$$;

REVOKE ALL ON FUNCTION rls_private.get_rider_order_vendors(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_rider_order_vendors(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rls_private.get_rider_order_vendors(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_rider_order_vendors(uuid[]) TO authenticated;
