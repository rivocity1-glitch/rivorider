-- Rollback for 20261229020000_rider_collection_integrity.sql
-- Removes only objects introduced by that migration; preserves existing collection data.

drop trigger if exists trg_guard_rider_collection_verification on public.rider_collections;
drop function if exists private.guard_rider_collection_verification();
drop index if exists public.rider_collections_upi_txn_ref_idx;
drop index if exists public.rider_collections_order_id_unique_idx;
alter table public.rider_collections
  drop constraint if exists rider_collections_amount_non_negative_chk,
  drop column if exists collected_at,
  drop column if exists upi_txn_ref,
  drop column if exists verification_status;
