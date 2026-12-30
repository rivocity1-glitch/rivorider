-- Rollback for 20261230150000_rider_assigned_vendors_rpc.sql

DROP FUNCTION IF EXISTS public.get_rider_order_vendors(uuid[]);
DROP FUNCTION IF EXISTS rls_private.get_rider_order_vendors(uuid[]);
DROP FUNCTION IF EXISTS public.get_rider_assigned_vendors();
DROP FUNCTION IF EXISTS rls_private.get_rider_assigned_vendors();
