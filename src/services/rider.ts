import { supabase } from '../lib/supabase';

export interface AssignedVendor {
  id: string;
  shop_name: string;
  store_name?: string | null;
  store_status?: string | null;
  city?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  phone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface RiderOrderVendor {
  vendor_id: string;
  shop_name: string;
  store_name?: string | null;
  phone?: string | null;
  store_status?: string | null;
}

export async function getCurrentRiderProfile() {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data, error } = await supabase
    .from('riders')
    .select('*')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

/**
 * Fetches vendors assigned to the authenticated rider via the narrowly scoped
 * SECURITY DEFINER RPC `get_rider_assigned_vendors()` so RLS on `public.vendors`
 * remains strict while riders can still view their assigned store details.
 */
export async function getAssignedVendors(): Promise<AssignedVendor[]> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  const { data, error } = await supabase.rpc('get_rider_assigned_vendors');

  if (error) {
    // Throw so callers can show an accurate error state instead of a false
    // "No stores assigned" message.
    console.error('[Rider] Failed to fetch assigned vendors:', error);
    throw error;
  }

  return ((data || []) as any[]).map((row) => ({
    id: row.vendor_id ?? row.id,
    shop_name: row.store_name || row.shop_name || 'Store',
    store_name: row.store_name ?? null,
    store_status: row.store_status ?? null,
    city: row.city ?? null,
    address_line1: row.address_line1 ?? null,
    address_line2: row.address_line2 ?? null,
    phone: row.phone ?? null,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
  }));
}

/**
 * Fetches minimal store display metadata (name, phone, open/closed status)
 * for vendors connected to orders assigned to the authenticated rider.
 */
export async function getRiderOrderVendors(
  vendorIds: string[]
): Promise<Record<string, RiderOrderVendor>> {
  const uniqueIds = Array.from(new Set((vendorIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const { data, error } = await supabase.rpc('get_rider_order_vendors', {
    p_vendor_ids: uniqueIds,
  });

  if (error) {
    console.warn('[Rider] Vendor summary lookup warning:', error.message);
    return {};
  }

  const map: Record<string, RiderOrderVendor> = {};
  ((data || []) as any[]).forEach((row) => {
    if (!row?.vendor_id) return;
    map[row.vendor_id] = {
      vendor_id: row.vendor_id,
      shop_name: row.store_name || row.shop_name || 'Rivo Store',
      store_name: row.store_name ?? null,
      phone: row.phone ?? null,
      store_status: row.store_status ?? null,
    };
  });
  return map;
}

export async function updateAvailabilityStatus(status: string) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data, error } = await supabase
    .from('riders')
    .update({ availability_status: status })
    .eq('auth_user_id', user.id)
    .select()
    .maybeSingle();

  if (error) throw error;

  return data;
}

/**
 * Calculates live daily & total metrics directly from delivered orders.
 * Delivery completion time (delivered_at) is the authoritative date for
 * earnings windows so dashboard and settlement views stay aligned.
 */
export async function getRiderOrderStats(riderId: string) {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const { data: todayOrders, error: todayErr } = await supabase
    .from('orders')
    .select('rider_earning')
    .eq('rider_id', riderId)
    .ilike('order_status', 'delivered')
    .gte('delivered_at', startOfDay.toISOString());

  if (todayErr) console.error('Error fetching today stats:', todayErr);

  const earningsToday = (todayOrders || []).reduce(
    (sum, order) => sum + (Number(order.rider_earning) || 0),
    0
  );
  const ordersCompletedToday = todayOrders?.length || 0;

  const { data: totalOrders, error: totalErr } = await supabase
    .from('orders')
    .select('rider_earning')
    .eq('rider_id', riderId)
    .ilike('order_status', 'delivered');

  if (totalErr) console.error('Error fetching lifetime stats:', totalErr);

  const totalEarnings = (totalOrders || []).reduce(
    (sum, order) => sum + (Number(order.rider_earning) || 0),
    0
  );

  return {
    earningsToday,
    ordersCompletedToday,
    totalEarnings,
  };
}
