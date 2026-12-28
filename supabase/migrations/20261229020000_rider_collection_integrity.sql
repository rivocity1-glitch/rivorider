-- REVIEW-ONLY MIGRATION — DO NOT APPLY TO PRODUCTION WITHOUT APPROVAL.
-- Hardens public.rider_collections for idempotent, auditable Cash & Dynamic UPI QR collection.
-- Preserves all existing rider_collections records.

alter table public.rider_collections
  add column if not exists verification_status text not null default 'pending_verification'
    check (verification_status in ('pending_verification', 'verified', 'rejected')),
  add column if not exists upi_txn_ref text,
  add column if not exists collected_at timestamptz;

-- Ensure non-negative amounts (only adds check if not already present)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.rider_collections'::regclass
      and conname = 'rider_collections_amount_non_negative_chk'
  ) then
    alter table public.rider_collections
      add constraint rider_collections_amount_non_negative_chk
      check (
        (order_amount is null or order_amount >= 0)
        and (amount_received is null or amount_received >= 0)
        and (change_returned is null or change_returned >= 0)
      );
  end if;
end $$;

-- Prevent duplicate collection rows for the same order
create unique index if not exists rider_collections_order_id_unique_idx
  on public.rider_collections (order_id);

-- Fast lookup for UPI reference reconciliation
create index if not exists rider_collections_upi_txn_ref_idx
  on public.rider_collections (upi_txn_ref)
  where upi_txn_ref is not null;

-- Guard: non-admin riders cannot self-mark verification_status = 'verified'
create or replace function private.guard_rider_collection_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.is_admin() and coalesce(pg_catalog.current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.verification_status := 'pending_verification';
      new.verified_at := null;
    elsif tg_op = 'UPDATE' then
      new.verification_status := old.verification_status;
      new.verified_at := old.verified_at;
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_rider_collection_verification() from public, anon, authenticated;

drop trigger if exists trg_guard_rider_collection_verification on public.rider_collections;
create trigger trg_guard_rider_collection_verification
before insert or update on public.rider_collections
for each row
execute function private.guard_rider_collection_verification();
