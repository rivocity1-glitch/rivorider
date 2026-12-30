// src/app/(tabs)/deliveries.tsx
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import QRCode from 'react-native-qrcode-svg';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { COLORS, useTheme } from '../../context/ThemeContext';
import { supabase } from '../../lib/supabase';
import { getRiderOrderVendors } from '../../services/rider';
import { navigateToVendor, navigateToVendorFromCustomer, navigateFromRiderToCustomer, previewVendorToCustomer } from '../../lib/customerNavigation';
import {
  DEFAULT_RIVO_UPI_ID,
  RIVO_PAYEE_NAME,
  UPI_QR_EXPIRY_SECONDS,
  buildRiderUpiPaymentUri,
  formatUpiCountdown,
  generateRiderUpiTxnRef,
  type RiderUpiLifecycleState,
} from '../../lib/upiCollection';

const RUPEE = String.fromCharCode(0x20B9);

interface Order {
  id: string;
  order_number: string;
  total_amount: number;
  payment_method: string;
  order_status: string;
  payment_status?: string;
  created_at: string;
  delivered_at?: string | null;
  vendor_id: string;
  customer_id?: string;
  rider_id: string | null;
  rider_earning: number;
  collection_method?: string | null;
  cash_received?: number | null;
  change_returned?: number | null;
  customer_address_id?: string | null;
  vendor_location: { latitude: number | null; longitude: number | null } | null;
  customer: { customer_name: string; phone?: string | null } | null;
  vendor: { shop_name: string; phone?: string | null } | null;
  customer_addresses: {
    id?: string;
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    pin_code: string | null;
    landmark?: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  rider_collection?: {
    id: string;
    status: string;
    return_started_at?: string | null;
    estimated_return_minutes?: number | null;
    estimated_delivery_minutes?: number | null;
    vendor_arrival_at?: string | null;
    return_distance_km?: number | null;
    return_confirmed?: boolean | null;
    returned_at?: string | null;
  } | null;
}

export default function DeliveriesScreen() {
  const { isDarkMode, theme } = useTheme();

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeTab, setActiveTab] = useState<'active' | 'completed' | 'cancelled'>('active');
  const [currentRiderId, setCurrentRiderId] = useState<string | null>(null);

  const currentRiderIdRef = useRef<string | null>(null);
  const channelRef = useRef<any>(null);
  const notifiedOrderIdsRef = useRef<Set<string>>(new Set());

  const [modalVisible, setModalVisible] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi'>('cash');
  const [rivoUpiId, setRivoUpiId] = useState(DEFAULT_RIVO_UPI_ID);
  const [amountReceived, setAmountReceived] = useState('');
  const [upiTxnRef, setUpiTxnRef] = useState('');
  const [upiExpiresAtMs, setUpiExpiresAtMs] = useState(0);
  const [upiSecondsLeft, setUpiSecondsLeft] = useState(UPI_QR_EXPIRY_SECONDS);
  const [upiLifecycle, setUpiLifecycle] = useState<RiderUpiLifecycleState>('PENDING');
  const [upiCopied, setUpiCopied] = useState(false);
  const [upiConfirmedByRider, setUpiConfirmedByRider] = useState(false);
  const collectionLockRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [issueModalVisible, setIssueModalVisible] = useState(false);
  const [issueModalType, setIssueModalType] = useState<'delay' | 'return'>('delay');
  const [issueOrder, setIssueOrder] = useState<Order | null>(null);


  const [toastVisible, setToastVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const toastFadeAnim = useRef(new Animated.Value(0)).current;

  const [otpModalVisible, setOtpModalVisible] = useState(false);
  const [otpValues, setOtpValues] = useState<string[]>(['', '', '', '', '', '']);
  const [otpAttempts, setOtpAttempts] = useState(0);
  const [otpError, setOtpError] = useState('');
  const [otpSuccess, setOtpSuccess] = useState(false);
  const [fetchingOtp, setFetchingOtp] = useState(false);
  const [dbDeliveryCode, setDbDeliveryCode] = useState('');

  const otpInputsRef = useRef<TextInput[]>([]);

  const triggerNewOrderNotificationAlert = async (orderId?: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    try {
      let soundAsset: any = null;
      try {
        soundAsset = require('../../../assets/sounds/new-order.mp3');
      } catch (assetErr) {
        return;
      }

      let AudioModule: any = null;
      try {
        AudioModule = require('expo-audio');
      } catch (e) {}

      if (AudioModule?.createAudioPlayer && soundAsset) {
        const player = AudioModule.createAudioPlayer(soundAsset);
        player.play();
        return;
      }
    } catch (err) {
      console.error('[Audio] Error playing order assigned alert sound:', err);
    }
  };

  useEffect(() => {
    fetchRiderOrders();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadPlatformUpiId = async () => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('setting_value')
        .eq('setting_key', 'platform_config')
        .maybeSingle();

      if (error) {
        console.warn('[Payments] Could not load platform UPI configuration:', error.message);
        return;
      }

      const config = (data?.setting_value || {}) as Record<string, any>;
      const upiId = String(config?.paymentDetails?.upiId || '').trim();
      if (!cancelled) setRivoUpiId(upiId || DEFAULT_RIVO_UPI_ID);
    };

    loadPlatformUpiId().catch(error => {
      console.warn('[Payments] Could not load platform UPI configuration:', error);
    });

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!currentRiderId) return;

    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }

    const channel = supabase
      .channel(`public:orders:rider:${currentRiderId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `rider_id=eq.${currentRiderId}`,
        },
        (payload) => {
          try {
            const newRiderId = payload.new ? (payload.new as any).rider_id : null;
            const oldRiderId = payload.old ? (payload.old as any).rider_id : null;
            const orderId = payload.new ? (payload.new as any).id : (payload.old as any)?.id;
            const activeRiderId = currentRiderIdRef.current;

            const isNewlyAssignedToCurrentRider =
              newRiderId === activeRiderId && oldRiderId !== activeRiderId;

            if (isNewlyAssignedToCurrentRider && orderId) {
              if (!notifiedOrderIdsRef.current.has(orderId)) {
                notifiedOrderIdsRef.current.add(orderId);
                triggerNewOrderNotificationAlert(orderId);
              }
            }

            if (
              (newRiderId && newRiderId === activeRiderId) ||
              (oldRiderId && oldRiderId === activeRiderId)
            ) {
              fetchRiderOrders();
            }
          } catch (err) {
            console.error('[Realtime] Error processing realtime payload:', err);
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          fetchRiderOrders();
        }
      });

    channelRef.current = channel;

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [currentRiderId]);

  const showSuccessToast = (message: string) => {
    setToastMessage(message);
    setToastVisible(true);
    Animated.timing(toastFadeAnim, {
      toValue: 1,
      duration: 300,
      useNativeDriver: true,
    }).start(() => {
      setTimeout(() => {
        Animated.timing(toastFadeAnim, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }).start(() => {
          setToastVisible(false);
        });
      }, 2500);
    });
  };

  const formatOrderTimestamp = (dateString: string) => {
    if (!dateString) return { date: '', time: '' };
    try {
      const dateObj = new Date(dateString);
      const day = dateObj.getDate().toString().padStart(2, '0');
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const month = months[dateObj.getMonth()];
      const year = dateObj.getFullYear();
      let hours = dateObj.getHours();
      const minutes = dateObj.getMinutes().toString().padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      const hourStr = hours.toString().padStart(2, '0');

      return {
        date: `${day} ${month} ${year}`,
        time: `${hourStr}:${minutes} ${ampm}`,
      };
    } catch (e) {
      return { date: dateString, time: '' };
    }
  };

  const fetchRiderOrders = async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        setLoading(false);
        return;
      }

      const user = session.user;

      const { data: rider, error: riderError } = await supabase
        .from('riders')
        .select('id')
        .eq('auth_user_id', user.id)
        .maybeSingle();

      if (riderError) throw riderError;

      if (!rider) {
        setCurrentRiderId(null);
        currentRiderIdRef.current = null;
        setOrders([]);
        setLoading(false);
        return;
      }

      setCurrentRiderId(rider.id);
      currentRiderIdRef.current = rider.id;

      const { data: ordersData, error: ordersError } = await supabase
        .from('orders')
        .select(`
          id,
          order_number,
          total_amount,
          payment_method,
          payment_status,
          order_status,
          created_at,
          delivered_at,
          vendor_id,
          customer_id,
          rider_id,
          rider_earning,
          collection_method,
          cash_received,
          change_returned,
          customer_address_id,
          customer:customer_id ( customer_name, phone ),
          customer_addresses:customer_address_id (
            id,
            customer_id,
            address_line1,
            address_line2,
            city,
            state,
            pin_code,
            landmark,
            latitude,
            longitude
          )
        `)
        .eq('rider_id', rider.id)
        .order('created_at', { ascending: false });

      if (ordersError) throw ordersError;
const vendorIds = Array.from(
        new Set(
          (ordersData || [])
            .map((order: any) => order.vendor_id)
            .filter(Boolean)
        )
      );

      const vendorLocationsMap: Record<string, { latitude: number | null; longitude: number | null }> = {};
      let vendorMetaMap: Record<string, { shop_name: string; phone?: string | null }> = {};

      if (vendorIds.length > 0) {
        const [locationsResult, vendorsResult] = await Promise.all([
          supabase.rpc('get_rider_vendor_locations', { p_vendor_ids: vendorIds }),
          getRiderOrderVendors(vendorIds),
        ]);
        vendorMetaMap = vendorsResult;

        if (locationsResult.error) {
          console.warn('Vendor location lookup warning:', locationsResult.error);
        } else if (locationsResult.data) {
          locationsResult.data.forEach((profile: any) => {
            vendorLocationsMap[profile.vendor_id] = {
              latitude: profile.latitude ?? null,
              longitude: profile.longitude ?? null,
            };
          });
        }
      }

      const orderIds = (ordersData || []).map((o: any) => o.id);
      let collectionsMap: Record<string, any> = {};

      if (orderIds.length > 0) {
        const { data: collectionsData } = await supabase
          .from('rider_collections')
          .select('*')
          .in('order_id', orderIds);

        if (collectionsData) {
          collectionsData.forEach((col: any) => {
            collectionsMap[col.order_id] = col;
          });
        }
      }

      const missingAddressIds = Array.from(
        new Set(
          (ordersData || [])
            .filter((o: any) => !o.customer_addresses && o.customer_address_id)
            .map((o: any) => o.customer_address_id)
        )
      );

      let fallbackAddressMap: Record<string, any> = {};
      if (missingAddressIds.length > 0) {
        const { data: fetchedAddresses } = await supabase
          .from('customer_addresses')
          .select('id, customer_id, address_line1, address_line2, city, state, pin_code, landmark, latitude, longitude')
          .in('id', missingAddressIds);

        if (fetchedAddresses) {
          fetchedAddresses.forEach((addr: any) => {
            fallbackAddressMap[addr.id] = addr;
          });
        }
      }

      const parsedOrders = (ordersData || []).map((order: any) => {
        let rawAddress = order.customer_addresses;
        let resolvedAddress = null;

        if (Array.isArray(rawAddress)) {
          resolvedAddress = rawAddress.length > 0 ? rawAddress[0] : null;
        } else if (rawAddress && typeof rawAddress === 'object') {
          resolvedAddress = rawAddress;
        }

        if (!resolvedAddress && order.customer_address_id && fallbackAddressMap[order.customer_address_id]) {
          resolvedAddress = fallbackAddressMap[order.customer_address_id];
        }

        return {
          id: order.id,
          order_number: order.order_number,
          total_amount: order.total_amount,
          payment_method: order.payment_method,
          payment_status: order.payment_status || 'pending',
          order_status: order.order_status,
          created_at: order.created_at,
          delivered_at: order.delivered_at || null,
          vendor_id: order.vendor_id,
          customer_id: order.customer_id,
          rider_id: order.rider_id,
          rider_earning: order.rider_earning || 0,
          collection_method: order.collection_method || null,
          cash_received: order.cash_received !== undefined ? order.cash_received : null,
          change_returned: order.change_returned !== undefined ? order.change_returned : null,
          customer_address_id: order.customer_address_id || null,
          vendor_location: vendorLocationsMap[order.vendor_id] || null,
          customer: Array.isArray(order.customer) ? order.customer[0] : order.customer,
          vendor: vendorMetaMap[order.vendor_id] || null,
          customer_addresses: resolvedAddress,
          rider_collection: collectionsMap[order.id] || null,
        };
      });
setOrders(parsedOrders);
    } catch (error) {
      console.error('Error fetching deliveries:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleNavigateToVendor = async (order: Order) => {
    if (!order.vendor_location) {
      Alert.alert('Location Unavailable', 'The vendor location is not available for this order.');
      return;
    }

    const opened = await navigateToVendor(order.vendor_location);

    if (opened) {
      showSuccessToast('Opening Navigation To Vendor');
    }
  };

  const handleNavigateToCustomer = async (order: Order) => {
    if (!order.customer_addresses) {
      Alert.alert('Location Unavailable', 'The customer delivery address is not available for this order.');
      return;
    }

    const opened = await navigateFromRiderToCustomer(order.customer_addresses);

    if (opened) {
      showSuccessToast('Opening navigation to customer');
    }
  };

  const handlePreviewVendorToCustomer = async (order: Order) => {
    if (!order.vendor_location || !order.customer_addresses) {
      Alert.alert('Location Unavailable', 'Both vendor and customer coordinates are required to preview this route.');
      return;
    }

    const opened = await previewVendorToCustomer(order.vendor_location, order.customer_addresses);
    if (opened) showSuccessToast('Previewing vendor-to-customer route');
  };

  const handleNavigateBackToVendor = async (order: Order) => {
    if (!order.vendor_location || !order.customer_addresses) {
      Alert.alert('Location Unavailable', 'The vendor or customer location is not available for this order.');
      return;
    }

    const opened = await navigateToVendorFromCustomer(
      order.customer_addresses,
      order.vendor_location
    );

    if (opened) {
      showSuccessToast('Opening Navigation Back To Vendor');
    }
  };

  const handleCallContact = (type: 'vendor' | 'customer', order: Order) => {
    const isVendor = type === 'vendor';
    const name = isVendor ? order.vendor?.shop_name : order.customer?.customer_name;
    const phone = isVendor ? order.vendor?.phone : order.customer?.phone;
    const cleanPhone = phone ? phone.trim() : '';

    if (!cleanPhone || cleanPhone.length < 5) {
      Alert.alert(
        'Phone Number Unavailable',
        `${isVendor ? 'Vendor' : 'Customer'} phone number unavailable.`
      );
      return;
    }

    Alert.alert(
      `Call ${isVendor ? 'Vendor' : 'Customer'}?`,
      `${name || (isVendor ? 'Vendor' : 'Customer')}\n${cleanPhone}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Call',
          onPress: () => {
            Linking.openURL(`tel:${cleanPhone}`).catch(() => {
              Alert.alert('Error', 'Unable to open the phone dialer on this device.');
            });
          },
        },
      ]
    );
  };

  const recordDeliveryIssue = async (order: Order, reason: string, eventStatus: string) => {
    try {
      setSubmitting(true);
      const { error } = await supabase.from('order_tracking').insert({
        order_id: order.id,
        status: eventStatus,
        remarks: reason,
        created_at: new Date().toISOString(),
      });
      if (error) throw error;
      showSuccessToast(eventStatus === 'delivery_delay_reported' ? 'Delay reason recorded' : 'Return request recorded');
      fetchRiderOrders();
    } catch (error) {
      console.error('Unable to record delivery issue:', error);
      Alert.alert('Unable to save', 'The issue could not be recorded. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const openIssueReasonPicker = (order: Order, type: 'delay' | 'return') => {
    setIssueOrder(order);
    setIssueModalType(type);
    setIssueModalVisible(true);
  };

  const handleReportDelay = (order: Order) => {
    openIssueReasonPicker(order, 'delay');
  };

  const handleStartReturn = (order: Order) => {
    openIssueReasonPicker(order, 'return');
  };

  const beginOrderReturn = async (order: Order, reason: string) => {
    if (!currentRiderId) return;
    try {
      setSubmitting(true);
      const nowIso = new Date().toISOString();
      const { error: collectionError } = await supabase.from('rider_collections').insert({
        order_id: order.id,
        rider_id: currentRiderId,
        status: 'returning_to_store',
        return_started_at: nowIso,
        created_at: nowIso,
      });
      if (collectionError) throw collectionError;

      const { error: trackingError } = await supabase.from('order_tracking').insert({
        order_id: order.id,
        status: 'customer_cancelled_return',
        remarks: `Return initiated by rider. Reason: ${reason}. Rider must return the order to the assigned vendor. Existing rider_earning retained for settlement review.`,
        created_at: nowIso,
      });
      if (trackingError) throw trackingError;

      showSuccessToast('Return logged — navigate back to vendor');
      fetchRiderOrders();
    } catch (error) {
      console.error('Unable to start order return:', error);
      Alert.alert('Return not started', 'Could not record the return. Check your connection. If this order already has a return record, contact support rather than submitting again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReturn = async (order: Order) => {
    if (!order.rider_collection?.id) return;
    try {
      setSubmitting(true);
      const nowIso = new Date().toISOString();

      const { error } = await supabase
        .from('rider_collections')
        .update({
          status: 'returned_to_store',
          returned_at: nowIso,
          vendor_arrival_at: nowIso,
          return_confirmed: true,
        })
        .eq('id', order.rider_collection.id);

      if (error) throw error;

      const { error: trackingError } = await supabase.from('order_tracking').insert({
        order_id: order.id,
        status: 'returned_to_vendor',
        remarks: 'Rider confirmed physical handover of returned order to the assigned vendor.',
        created_at: nowIso,
      });
      if (trackingError) throw trackingError;

      if (order.order_status?.toLowerCase() !== 'delivered') {
        const { error: statusError } = await supabase
          .from('orders')
          .update({ order_status: 'cancelled' })
          .eq('id', order.id);
        if (statusError) throw statusError;
      }

      showSuccessToast('Return handover confirmed');
      fetchRiderOrders();
    } catch (err) {
      console.error('Error confirming return:', err);
      Alert.alert('Error', 'Failed to confirm return to store.');
    } finally {
      setSubmitting(false);
    }
  };

  const updateOrderStatusDirectly = async (orderId: string, nextStatus: string) => {
    try {
      if (!currentRiderId) throw new Error('Rider session is not ready. Refresh and try again.');
      if (!['picked_up', 'out_for_delivery'].includes(nextStatus)) {
        throw new Error('Unsupported delivery status transition.');
      }

      setSubmitting(true);
      const nowIso = new Date().toISOString();

      const { data: updatedOrder, error: orderUpdateError } = await supabase
        .from('orders')
        .update({ order_status: nextStatus })
        .eq('id', orderId)
        .eq('rider_id', currentRiderId)
        .select('id')
        .maybeSingle();

      if (orderUpdateError) throw orderUpdateError;
      if (!updatedOrder) throw new Error('This order is no longer assigned to your rider account. Refresh your deliveries.');

      const { error: trackingError } = await supabase.from('order_tracking').insert({
        order_id: orderId,
        status: nextStatus,
        remarks: `Status updated to ${nextStatus.toUpperCase()}`,
        created_at: nowIso,
      });
      if (trackingError) console.warn('Delivery status changed, but its tracking entry was not saved:', trackingError.message);

      if (nextStatus === 'picked_up') {
        showSuccessToast('Pickup Accepted Successfully');
      } else if (nextStatus === 'out_for_delivery') {
        showSuccessToast('Order Is Out For Delivery');
      } else {
        showSuccessToast(`Status updated to ${nextStatus.replace('_', ' ')}`);
      }

      fetchRiderOrders();
    } catch (error) {
      console.error('Error updating order status:', error);
      Alert.alert('Error', 'Failed to update delivery stage. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const startOtpVerificationWorkflow = async (order: Order) => {
    try {
      setSelectedOrder(order);
      setOtpValues(['', '', '', '', '', '']);
      setOtpAttempts(0);
      setOtpError('');
      setOtpSuccess(false);
      setFetchingOtp(true);
      setOtpModalVisible(true);

      const { data, error } = await supabase
        .from('orders')
        .select('delivery_code')
        .eq('id', order.id)
        .single();

      if (error) throw error;
      setDbDeliveryCode(data?.delivery_code || '');
    } catch (err) {
      console.error('Error fetching order delivery code metadata:', err);
      Alert.alert('Error', 'Failed to initialize delivery verification process.');
      setOtpModalVisible(false);
    } finally {
      setFetchingOtp(false);
    }
  };

  const handleOtpInputChange = (text: string, index: number) => {
    if (text.length > 1) {
      const cleanDigits = text.replace(/[^0-9]/g, '').slice(0, 6);
      const updatedOtp = [...otpValues];
      for (let i = 0; i < 6; i++) {
        updatedOtp[i] = cleanDigits[i] || '';
      }
      setOtpValues(updatedOtp);
      const nextFocusIndex = Math.min(cleanDigits.length, 5);
      otpInputsRef.current[nextFocusIndex]?.focus();
      return;
    }

    const cleanVal = text.replace(/[^0-9]/g, '');
    const updatedOtp = [...otpValues];
    updatedOtp[index] = cleanVal;
    setOtpValues(updatedOtp);

    if (cleanVal !== '' && index < 5) {
      otpInputsRef.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyPress = (e: any, index: number) => {
    if (e.nativeEvent.key === 'Backspace' && otpValues[index] === '' && index > 0) {
      const updatedOtp = [...otpValues];
      updatedOtp[index - 1] = '';
      setOtpValues(updatedOtp);
      otpInputsRef.current[index - 1]?.focus();
    }
  };

  const verifyDeliveryOtpCode = () => {
    const enteredOtp = otpValues.join('');
    if (enteredOtp.length !== 6) {
      setOtpError('Please enter the full 6-digit OTP.');
      return;
    }

    if (enteredOtp === dbDeliveryCode) {
      setOtpSuccess(true);
      setOtpError('');
      setTimeout(() => {
        setOtpModalVisible(false);
        if (selectedOrder) openCompletionModal(selectedOrder);
      }, 1200);
    } else {
      const advancedAttemptsCount = otpAttempts + 1;
      setOtpAttempts(advancedAttemptsCount);
      if (advancedAttemptsCount >= 3) {
        setOtpError('Maximum verification attempts reached.\nPlease contact support.');
      } else {
        setOtpError('Incorrect OTP\nPlease ask the customer for the correct Delivery OTP.');
      }
    }
  };

  const startFreshUpiAttempt = (orderNumber: string) => {
    const freshRef = generateRiderUpiTxnRef(orderNumber);
    setUpiTxnRef(freshRef);
    setUpiExpiresAtMs(Date.now() + UPI_QR_EXPIRY_SECONDS * 1000);
    setUpiSecondsLeft(UPI_QR_EXPIRY_SECONDS);
    setUpiLifecycle('PENDING');
    setUpiCopied(false);
    setUpiConfirmedByRider(false);
  };

  useEffect(() => {
    if (!modalVisible || paymentMethod !== 'upi' || !upiExpiresAtMs) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((upiExpiresAtMs - Date.now()) / 1000));
      setUpiSecondsLeft(remaining);
      if (remaining === 0) {
        setUpiLifecycle((prev) => (prev === 'AWAITING_VERIFICATION' ? prev : 'EXPIRED'));
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [modalVisible, paymentMethod, upiExpiresAtMs]);

  const openCompletionModal = (order: Order) => {
    setSelectedOrder(order);
    const isAlreadyPaid = String(order.payment_status || '').toLowerCase() === 'paid';
    setPaymentMethod(isAlreadyPaid ? 'upi' : 'cash');
    setAmountReceived('');
    setUpiCopied(false);
    setUpiConfirmedByRider(false);
    if (!isAlreadyPaid) {
      startFreshUpiAttempt(order.order_number);
    } else {
      setUpiTxnRef('');
      setUpiExpiresAtMs(0);
      setUpiLifecycle('VERIFIED');
    }
    setModalVisible(true);
  };

  const handleSelectUpiMethod = () => {
    setPaymentMethod('upi');
    if (selectedOrder && (!upiTxnRef || upiLifecycle === 'EXPIRED')) {
      startFreshUpiAttempt(selectedOrder.order_number);
    }
  };

  const handleCopyUpiId = async () => {
    const targetVpa = rivoUpiId || DEFAULT_RIVO_UPI_ID;
    await Clipboard.setStringAsync(targetVpa);
    setUpiCopied(true);
    setTimeout(() => setUpiCopied(false), 2000);
  };

  const upiQrValue = (() => {
    if (!selectedOrder || !rivoUpiId || !upiTxnRef || upiLifecycle === 'EXPIRED') return '';
    try {
      return buildRiderUpiPaymentUri({
        payeeVpa: rivoUpiId,
        payeeName: RIVO_PAYEE_NAME,
        amount: Number(selectedOrder.total_amount || 0),
        orderNumber: selectedOrder.order_number,
        txnRef: upiTxnRef,
      });
    } catch {
      return '';
    }
  })();

  const handleOpenUpiAppFromRider = async () => {
    if (!upiQrValue || upiLifecycle === 'EXPIRED') return;
    try {
      const canOpen = await Linking.canOpenURL(upiQrValue);
      if (!canOpen) {
        Alert.alert(
          'No UPI App Available',
          'Ask the customer to scan this QR code directly from Google Pay, PhonePe, or Paytm on their phone.',
        );
        return;
      }
      setUpiLifecycle('PAYMENT_INITIATED');
      await Linking.openURL(upiQrValue);
    } catch {
      Alert.alert('Unable to Open UPI App', 'Please have the customer scan the QR code directly.');
    }
  };

  const handleCompleteDelivery = async () => {
    if (!selectedOrder || !currentRiderId) {
      Alert.alert('Unable to complete', 'Rider session or selected order is missing. Please refresh and try again.');
      return;
    }
    if (submitting || collectionLockRef.current) return;

    const totalAmount = Number(selectedOrder.total_amount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      Alert.alert('Invalid order amount', 'The order total is not valid. Contact support before completing this order.');
      return;
    }

    const orderAlreadyPaid = String(selectedOrder.payment_status || '').toLowerCase() === 'paid';
    if (!orderAlreadyPaid && paymentMethod === 'upi' && !rivoUpiId) {
      Alert.alert('UPI Not Configured', 'The platform UPI ID is not configured. Use cash collection or contact support.');
      return;
    }
    let cashReceivedNum = 0;
    let changeReturnedNum = 0;

    if (!orderAlreadyPaid && paymentMethod === 'cash') {
      cashReceivedNum = Number(amountReceived);
      if (!Number.isFinite(cashReceivedNum) || cashReceivedNum < totalAmount) {
        Alert.alert('Invalid Amount', 'Amount received must be greater than or equal to the order total.');
        return;
      }
      changeReturnedNum = cashReceivedNum - totalAmount;
    }

    if (!orderAlreadyPaid && paymentMethod === 'upi') {
      if (upiLifecycle === 'EXPIRED') {
        Alert.alert('QR Expired', 'This QR code has expired. Tap Generate Fresh QR before collecting payment.');
        return;
      }

      if (!upiConfirmedByRider) {
        Alert.alert('Confirmation required', 'Please confirm you personally checked that the UPI payment completed for the exact order amount.');
        return;
      }
    }

    collectionLockRef.current = true;
    try {
      setSubmitting(true);
      const nowIso = new Date().toISOString();
      const collectionPayload = {
        order_id: selectedOrder.id,
        rider_id: currentRiderId,
        collection_method: orderAlreadyPaid ? 'prepaid' : paymentMethod,
        order_amount: totalAmount,
        amount_received: orderAlreadyPaid ? 0 : totalAmount,
        change_returned: paymentMethod === 'cash' && !orderAlreadyPaid ? changeReturnedNum : 0,
        transaction_reference: null,
        notes: !orderAlreadyPaid && paymentMethod === 'upi'
          ? `UPI QR ref=${upiTxnRef}; awaiting_verification`
          : null,
        rider_earning: Number(selectedOrder.rider_earning || 0),
        rivo_margin: 0,
        status: 'returning_to_store',
        return_started_at: nowIso,
        created_at: nowIso,
      };

      const { data: existingCollection, error: existingCollectionError } = await supabase
        .from('rider_collections')
        .select('id, amount_received, collection_method')
        .eq('order_id', selectedOrder.id)
        .maybeSingle();
      if (existingCollectionError) throw existingCollectionError;

      // Prevent duplicate collection if a collection record already captured the full amount.
      if (
        existingCollection?.id &&
        Number(existingCollection.amount_received || 0) >= totalAmount &&
        existingCollection.collection_method
      ) {
        throw new Error('Payment has already been recorded for this order. Refresh deliveries to avoid duplicate collection.');
      }

      const collectionWrite = existingCollection?.id
        ? await supabase.from('rider_collections').update(collectionPayload).eq('id', existingCollection.id)
        : await supabase.from('rider_collections').insert(collectionPayload);
      if (collectionWrite.error) throw collectionWrite.error;

      // SECURITY: UPI QR has no automated bank verification yet — keep orders.payment_status = 'pending'
      // (awaiting verification/reconciliation) rather than falsely marking it 'paid'.
      const nextPaymentStatus = orderAlreadyPaid
        ? 'paid'
        : paymentMethod === 'cash'
          ? 'paid'
          : 'pending';

      const { data: updatedOrder, error: orderUpdateError } = await supabase
        .from('orders')
        .update({
          order_status: 'delivered',
          payment_status: nextPaymentStatus,
          collection_method: orderAlreadyPaid ? 'prepaid' : paymentMethod,
          cash_received: !orderAlreadyPaid && paymentMethod === 'cash' ? cashReceivedNum : 0,
          change_returned: !orderAlreadyPaid && paymentMethod === 'cash' ? changeReturnedNum : 0,
          delivered_at: nowIso,
        })
        .eq('id', selectedOrder.id)
        .eq('rider_id', currentRiderId)
        .select('id')
        .maybeSingle();
      if (orderUpdateError) throw orderUpdateError;
      if (!updatedOrder) throw new Error('Order was not updated. Check rider assignment and Supabase update permissions, then refresh the order.');

      const trackingRemarks = orderAlreadyPaid
        ? 'Delivery completed by rider. Order was already paid online.'
        : paymentMethod === 'upi'
          ? `Delivery completed. UPI QR collection recorded (QR ref: ${upiTxnRef}); awaiting payment verification.`
          : `Delivery completed. Cash received: ${cashReceivedNum.toFixed(2)}; change returned: ${changeReturnedNum.toFixed(2)}.`;
      const { error: trackingError } = await supabase.from('order_tracking').insert({
        order_id: selectedOrder.id,
        status: 'delivered',
        remarks: trackingRemarks,
        created_at: nowIso,
      });
      if (trackingError) console.warn('Delivery tracking entry was not saved:', trackingError);

      if (!orderAlreadyPaid && paymentMethod === 'upi') {
        setUpiLifecycle('AWAITING_VERIFICATION');
      }
      setModalVisible(false);
      setSelectedOrder(null);
      setAmountReceived('');
      setUpiConfirmedByRider(false);
      showSuccessToast(
        !orderAlreadyPaid && paymentMethod === 'upi'
          ? 'Delivery completed — UPI awaiting verification'
          : 'Order completed successfully',
      );
      await fetchRiderOrders();
    } catch (error: any) {
      console.error('Error completing delivery:', error);
      const detail = error?.message || error?.details || 'Unknown Supabase error';
      Alert.alert('Could not complete order', detail);
    } finally {
      collectionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const filteredOrders = orders.filter((order) => {
    let matchesTab = false;
    const currentStatus = order.order_status?.toLowerCase();
    const colStatus = order.rider_collection?.status?.toLowerCase();

    if (activeTab === 'active') {
      const isDeliveredStillReturning = currentStatus === 'delivered' && colStatus !== 'returned_to_store';
      const isNormalActive = ['assigned', 'accepted', 'picking', 'preparing', 'prepared', 'ready_for_pickup', 'waiting_rider', 'packed', 'picked_up', 'out_for_delivery'].includes(currentStatus);
      matchesTab = isNormalActive || isDeliveredStillReturning;
    } else if (activeTab === 'completed') {
      const isFullyReturned = currentStatus === 'delivered' && colStatus === 'returned_to_store';
      matchesTab = isFullyReturned || (currentStatus === 'cancelled' && colStatus === 'returned_to_store');
    } else if (activeTab === 'cancelled') {
      matchesTab = currentStatus === 'cancelled';
    }

    const customerName = order.customer?.customer_name?.toLowerCase() || '';
    const orderNum = order.order_number?.toLowerCase() || '';
    const matchesSearch = customerName.includes(searchQuery.toLowerCase()) || orderNum.includes(searchQuery.toLowerCase());

    return matchesTab && matchesSearch;
  });

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'assigned':
      case 'accepted': return isDarkMode ? '#1E3A8A' : '#DBEAFE';
      case 'picking':
      case 'preparing': return isDarkMode ? '#451A03' : '#FEF3C7';
      case 'prepared':
      case 'ready_for_pickup':
      case 'waiting_rider': return isDarkMode ? '#1E3A8A' : '#E0F2FE';
      case 'packed': return isDarkMode ? '#4C1D95' : '#F3E8FF';
      case 'picked_up': return isDarkMode ? '#881337' : '#FFE4E6';
      case 'out_for_delivery': return isDarkMode ? '#164E63' : '#E0F7FA';
      case 'delivered': return isDarkMode ? '#064E3B' : '#DCFCE7';
      default: return isDarkMode ? '#262626' : '#E0E0E0';
    }
  };

  const getStatusTextColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'assigned':
      case 'accepted': return isDarkMode ? '#BFDBFE' : '#1D4ED8';
      case 'picking':
      case 'preparing': return isDarkMode ? '#FDE68A' : '#92400E';
      case 'prepared':
      case 'ready_for_pickup':
      case 'waiting_rider': return isDarkMode ? '#BAE6FD' : '#0369A1';
      case 'packed': return isDarkMode ? '#E9D5FF' : '#9333EA';
      case 'picked_up': return isDarkMode ? '#FECDD3' : '#E11D48';
      case 'out_for_delivery': return isDarkMode ? '#A5F3FC' : '#00838F';
      case 'delivered': return isDarkMode ? '#A7F3D0' : '#16A34A';
      default: return isDarkMode ? '#A3A3A3' : '#666666';
    }
  };

  const getOrderPaymentTypeLabel = (order: Order) => {
    const rawMethod = (order.payment_method || '').toLowerCase();
    const collectionMethod = (order.collection_method || '').toLowerCase();

    if (rawMethod === 'cod' || rawMethod === 'cash') {
      if (collectionMethod === 'upi') {
        return 'COD (Paid via UPI)';
      }
      return 'COD (Cash on Delivery)';
    } else if (rawMethod === 'upi' || rawMethod === 'online' || rawMethod === 'prepaid') {
      return 'Prepaid (UPI)';
    }

    return order.payment_method?.toUpperCase() || 'Prepaid';
  };

  const calculatedChange = () => {
    const received = parseFloat(amountReceived);
    if (isNaN(received) || !selectedOrder) return 0;
    const change = received - selectedOrder.total_amount;
    return change > 0 ? change : 0;
  };

  const receivedInputValid = () => {
    if (!amountReceived) return false;
    const val = parseFloat(amountReceived);
    if (isNaN(val) || !selectedOrder) return false;
    return val >= selectedOrder.total_amount;
  };

  const formatAddress = (addr: Order['customer_addresses']) => {
    if (!addr) return 'No Address Available';
    const parts = [
      addr.address_line1,
      addr.address_line2,
      addr.city,
      addr.state,
      addr.pin_code,
    ]
      .map((p) => p?.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : 'No Address Available';
  };

  const orderIsPaidForButton = selectedOrder && String(selectedOrder.payment_status || '').toLowerCase() === 'paid';
  const isSubmitDisabled = orderIsPaidForButton
    ? !selectedOrder
    : paymentMethod === 'cash'
      ? !selectedOrder || !receivedInputValid()
      : !selectedOrder || upiLifecycle === 'EXPIRED' || !upiConfirmedByRider;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={[styles.header, { backgroundColor: theme.headerBg, borderColor: theme.border }]}>
        <View style={styles.headerTopRow}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>Deliveries</Text>
        </View>
      </View>

      <View style={styles.searchContainer}>
        <View style={[styles.searchBar, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
          <Ionicons name="search" size={20} color={theme.textMuted} style={styles.searchIcon} />
          <TextInput
            placeholder="Search Order ID or Customer"
            placeholderTextColor={theme.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            style={[styles.input, { color: theme.text }]}
          />
        </View>
      </View>

      <View style={styles.tabContainer}>
        {(['active', 'completed', 'cancelled'] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[
              styles.tab,
              { backgroundColor: theme.cardBg, borderColor: theme.border, borderWidth: 1 },
              activeTab === tab && { backgroundColor: COLORS.emeraldGreen, borderColor: COLORS.emeraldGreen },
            ]}
            onPress={() => setActiveTab(tab)}
          >
            <Text style={[styles.tabText, { color: theme.textMuted }, activeTab === tab && { color: COLORS.white }]}>
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={styles.centerLayout}>
          <ActivityIndicator size="large" color={COLORS.emeraldGreen} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollList} showsVerticalScrollIndicator={false}>
          {filteredOrders.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
              <Ionicons name="cube-outline" size={48} color={theme.textMuted} style={{ marginBottom: 12 }} />
              <Text style={[styles.emptyTitle, { color: theme.text }]}>No assigned deliveries</Text>
              <Text style={[styles.emptySubtitle, { color: theme.textMuted }]}>There are no deliveries matching this status section currently.</Text>
            </View>
          ) : (
            filteredOrders.map((item) => {
              const createdTimestamp = formatOrderTimestamp(item.created_at);
              const deliveredTimestamp = item.delivered_at ? formatOrderTimestamp(item.delivered_at) : null;
              const isDelivered = item.order_status?.toLowerCase() === 'delivered';
              const isPacked = item.order_status?.toLowerCase() === 'packed';
              const isPickedUp = item.order_status?.toLowerCase() === 'picked_up';
              const isOutForDelivery = item.order_status?.toLowerCase() === 'out_for_delivery';

              const collection = item.rider_collection;
              const isReturning = collection?.status === 'returning_to_store';
              const isReturned = isDelivered && collection?.status === 'returned_to_store';

              return (
                <View key={item.id} style={[styles.orderCard, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
                  <View style={styles.cardHeader}>
                    <View>
                      <Text style={[styles.orderNumberText, { color: theme.text }]}>Order #{item.order_number}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
                        <Text style={[styles.timeText, { color: theme.textMuted }]}>{createdTimestamp.date}</Text>
                        <Text style={[styles.timeText, { color: theme.textMuted }]}>{createdTimestamp.time}</Text>
                      </View>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: getStatusColor(item.order_status) }]}>
                      <Text style={[styles.statusText, { color: getStatusTextColor(item.order_status) }]}>
                        {isReturning ? 'RETURNING TO STORE' : item.order_status?.toUpperCase().replace('_', ' ')}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.cardDivider, { backgroundColor: theme.border }]} />

                  <View style={styles.cardBody}>
                    <View style={styles.infoRow}>
                      <Ionicons name="business-outline" size={18} color={theme.textMuted} style={{ marginRight: 6 }} />
                      <Text style={[styles.bodyLabel, { color: theme.textMuted }]}>Vendor Name: </Text>
                      <Text style={[styles.bodyValue, { color: theme.text }]}>{item.vendor?.shop_name || 'N/A'}</Text>
                    </View>

                    <View style={styles.infoRow}>
                      <Ionicons name="person-circle-outline" size={18} color={theme.textMuted} style={{ marginRight: 6 }} />
                      <Text style={[styles.bodyLabel, { color: theme.textMuted }]}>Customer Name: </Text>
                      <Text style={[styles.bodyValue, { color: theme.text }]}>{item.customer?.customer_name || 'N/A'}</Text>
                    </View>

                    <View style={styles.infoRow}>
                      <Ionicons name="location-outline" size={18} color={theme.textMuted} style={{ marginRight: 6 }} />
                      <Text style={[styles.bodyLabel, { color: theme.textMuted }]}>Customer Address: </Text>
                      <Text style={[styles.bodyValue, { color: theme.text, flex: 1 }]} numberOfLines={2}>
                        {formatAddress(item.customer_addresses)}
                      </Text>
                    </View>

                    {isReturning && (
                      <View style={[styles.completedFinancialBox, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                        <Text style={[styles.completedFinancialHeaderTitle, { color: theme.text }]}>Return in progress</Text>
                        <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 18 }}>Keep the order secure and return it to the same vendor. Rider earnings remain recorded on the order for settlement review.</Text>
                        <TouchableOpacity
                          style={[styles.completeButton, { backgroundColor: COLORS.emeraldGreen, alignItems: 'center', marginBottom: 10 }]}
                          disabled={submitting}
                          onPress={() => handleNavigateBackToVendor(item)}
                        >
                          <Text style={styles.completeButtonText}>Navigate Back To Vendor</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.completeButton, { backgroundColor: COLORS.jetBlack, alignItems: 'center' }]}
                          disabled={submitting}
                          onPress={() => handleConfirmReturn(item)}
                        >
                          <Text style={styles.completeButtonText}>Confirm Returned To Store</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {item.order_status?.toLowerCase() === 'cancelled' && collection?.status === 'returned_to_store' && (
                      <View style={[styles.completedFinancialBox, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Ionicons name="checkmark-circle" size={18} color={COLORS.emeraldGreen} />
                          <Text style={[styles.completedFinancialHeaderTitle, { color: theme.text, marginBottom: 0 }]}>Returned to vendor</Text>
                        </View>
                        <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 18 }}>Return handover is recorded. Rider earnings remain attached to this order for admin settlement review.</Text>
                      </View>
                    )}

                    {isReturned && (
                      <View style={[styles.completedFinancialBox, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                        <Text style={[styles.completedFinancialHeaderTitle, { color: theme.text }]}>Payment & Settlement Breakdown</Text>
                        
                        <View style={styles.financialRowItem}>
                          <Text style={[styles.financialRowLabel, { color: theme.textMuted }]}>Payment Method:</Text>
                          <View style={[styles.paymentMethodTag, { backgroundColor: isDarkMode ? '#334155' : '#E2E8F0' }]}>
                            <Text style={[styles.paymentMethodTagText, { color: isDarkMode ? '#F1F5F9' : '#334155' }]}>{getOrderPaymentTypeLabel(item)}</Text>
                          </View>
                        </View>

                        {item.collection_method === 'cash' || item.cash_received ? (
                          <>
                            <View style={styles.financialRowItem}>
                              <Text style={[styles.financialRowLabel, { color: theme.textMuted }]}>Cash Received from Customer:</Text>
                              <Text style={[styles.financialRowValue, { color: COLORS.emeraldGreen }]}>{RUPEE}{item.cash_received ?? item.total_amount}</Text>
                            </View>
                            <View style={styles.financialRowItem}>
                              <Text style={[styles.financialRowLabel, { color: theme.textMuted }]}>Change Given to Customer:</Text>
                              <Text style={[styles.financialRowValue, { color: COLORS.danger }]}>{RUPEE}{item.change_returned ?? 0}</Text>
                            </View>
                          </>
                        ) : (
                          <View style={styles.financialRowItem}>
                            <Text style={[styles.financialRowLabel, { color: theme.textMuted }]}>Amount Collected:</Text>
                            <Text style={[styles.financialRowValue, { color: COLORS.emeraldGreen }]}>{RUPEE}{item.total_amount} (Online/UPI)</Text>
                          </View>
                        )}

                        <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.border, gap: 4 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name="checkmark-circle" size={16} color={COLORS.emeraldGreen} />
                            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.emeraldGreen }}>Returned Successfully</Text>
                          </View>
                          <Text style={{ fontSize: 11, color: theme.textMuted }}>Return Status: Returned To Store</Text>
                        </View>

                        {deliveredTimestamp && (
                          <View style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.border }}>
                            <Text style={{ fontSize: 11, color: theme.textMuted }}>Delivered on: {deliveredTimestamp.date} at {deliveredTimestamp.time}</Text>
                          </View>
                        )}
                      </View>
                    )}
                  </View>

                  <View style={[styles.cardDivider, { backgroundColor: theme.border }]} />

                  <View style={styles.cardFooter}>
                    <View style={[styles.amountSection, { gap: 8 }]}>
                      <View style={[styles.amountBox, { flex: 1 }]}>
                        <Text style={[styles.amountLabel, { color: theme.textMuted, fontSize: 10 }]}>Total Order</Text>
                        <Text style={[styles.amountValue, { color: theme.text, fontSize: 16 }]}>{RUPEE}{item.total_amount}</Text>
                      </View>
                      <View style={[styles.amountBox, { flex: 1, alignItems: 'flex-end' }]}>
                        <Text style={[styles.amountLabel, { color: COLORS.emeraldGreen, fontWeight: '700', fontSize: 10 }]}>Your Earnings</Text>
                        <Text style={[styles.amountValue, { color: COLORS.emeraldGreen, fontSize: 18, fontWeight: '900' }]}>{RUPEE}{item.rider_earning || 0}</Text>
                      </View>
                    </View>

                    <View style={styles.actionsContainer}>
                      {isPacked && (
                        <>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.callButton, { borderColor: theme.border, backgroundColor: theme.bg }]}
                            onPress={() => handleCallContact('vendor', item)}
                          >
                            <Text style={[styles.callButtonText, { color: theme.text }]}>Call Vendor</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.completeButton, { backgroundColor: COLORS.emeraldGreen }]}
                            disabled={submitting}
                            onPress={() => handleNavigateToVendor(item)}
                          >
                            <Text style={styles.completeButtonText}>Navigate To Vendor</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.completeButton, { backgroundColor: COLORS.jetBlack }]}
                            disabled={submitting}
                            onPress={() => updateOrderStatusDirectly(item.id, 'picked_up')}
                          >
                            <Text style={styles.completeButtonText}>Accept Pickup</Text>
                          </TouchableOpacity>
                        </>
                      )}

                      {isPickedUp && item.customer_addresses && (
                        <TouchableOpacity
                          activeOpacity={0.8}
                          style={[styles.completeButton, { backgroundColor: COLORS.emeraldGreen }]}
                          disabled={submitting}
                          onPress={() => handleNavigateToCustomer(item)}
                        >
                          <Text style={styles.completeButtonText}>Navigate To Customer</Text>
                        </TouchableOpacity>
                      )}

                      {isPickedUp && (
                        <>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.callButton, { borderColor: theme.border, backgroundColor: theme.bg }]}
                            onPress={() => handleCallContact('customer', item)}
                          >
                            <Text style={[styles.callButtonText, { color: theme.text }]}>Call Customer</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[
                              styles.completeButton,
                              {
                                backgroundColor: COLORS.emeraldGreen,
                                flexBasis: '30%',
                                minWidth: 100,
                                paddingHorizontal: 10,
                                flexDirection: 'row',
                              },
                            ]}
                            onPress={() => handlePreviewVendorToCustomer(item)}
                            disabled={submitting}
                          >
                            <Ionicons name="navigate-outline" size={18} color={COLORS.white} style={{ marginRight: 6 }} />
                            <Text style={styles.completeButtonText}>Navigate</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.completeButton, { backgroundColor: '#3498DB' }]}
                            disabled={submitting}
                            onPress={() => updateOrderStatusDirectly(item.id, 'out_for_delivery')}
                          >
                            <Text style={styles.completeButtonText}>Out For Delivery</Text>
                          </TouchableOpacity>
                        </>
                      )}

                      {isOutForDelivery && (
                        <>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.callButton, { borderColor: theme.border, backgroundColor: theme.bg }]}
                            onPress={() => handleCallContact('customer', item)}
                          >
                            <Text style={[styles.callButtonText, { color: theme.text }]}>Call Customer</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[
                              styles.completeButton,
                              {
                                backgroundColor: COLORS.emeraldGreen,
                                flexBasis: '30%',
                                minWidth: 100,
                                paddingHorizontal: 10,
                                flexDirection: 'row',
                              },
                            ]}
                            onPress={() => handlePreviewVendorToCustomer(item)}
                            disabled={submitting}
                          >
                            <Ionicons name="navigate-outline" size={18} color={COLORS.white} style={{ marginRight: 6 }} />
                            <Text style={styles.completeButtonText}>Navigate</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.callButton, { borderColor: theme.border, backgroundColor: theme.bg }]}
                            onPress={() => handleReportDelay(item)}
                            disabled={submitting}
                          >
                            <Text style={[styles.callButtonText, { color: theme.text }]}>Report Delay</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.callButton, { borderColor: COLORS.danger, backgroundColor: theme.bg }]}
                            onPress={() => handleStartReturn(item)}
                            disabled={submitting}
                          >
                            <Text style={[styles.callButtonText, { color: COLORS.danger }]}>Return Order</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            style={[styles.completeButton, { backgroundColor: COLORS.emeraldGreen }]}
                            onPress={() => startOtpVerificationWorkflow(item)}
                          >
                            <Text style={styles.completeButtonText}>Delivered</Text>
                          </TouchableOpacity>
                        </>
                      )}
                    </View>

                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      <Modal
        animationType="slide"
        transparent
        visible={issueModalVisible}
        onRequestClose={() => setIssueModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalDismissArea}
            activeOpacity={1}
            onPress={() => setIssueModalVisible(false)}
          />
          <View style={[styles.bottomSheetContainer, { backgroundColor: theme.cardBg, maxHeight: '82%' }]}>
            <View style={[styles.modalKnob, { backgroundColor: theme.border }]} />
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {issueModalType === 'delay' ? 'Report Delivery Delay' : 'Return Order to Vendor'}
            </Text>
            <Text style={[styles.modalSubtitle, { color: theme.textMuted }]}>
              {issueModalType === 'delay'
                ? 'Choose the main reason for the delay.'
                : 'Choose a reason. The return will be logged for review. Return the order only to the assigned vendor.'}
            </Text>
            <ScrollView
              style={{ flexShrink: 1, marginBottom: 16 }}
              contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
              showsVerticalScrollIndicator
              keyboardShouldPersistTaps="handled"
            >
              {(issueModalType === 'delay'
                ? [
                    'Road traffic or congestion',
                    'Accident or road blocked',
                    'Heavy rain or unsafe road conditions',
                    'Customer not at delivery location',
                    'Customer not answering calls',
                    'Vendor preparation or pickup delay',
                    'Vehicle problem',
                    'Other delay',
                  ]
                : [
                    'Customer cancelled after rider arrived',
                    'Customer not at delivery location',
                    'Customer unreachable after repeated calls',
                    'Incorrect or incomplete address',
                    'Customer refused the order',
                    'Road blocked or unsafe to continue',
                    'Other customer-side delivery failure',
                  ]
              ).map((reason) => (
                <TouchableOpacity
                  key={reason}
                  activeOpacity={0.75}
                  disabled={submitting || !issueOrder}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bg,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    opacity: submitting ? 0.6 : 1,
                  }}
                  onPress={() => {
                    if (!issueOrder) return;
                    const order = issueOrder;
                    const type = issueModalType;
                    setIssueModalVisible(false);
                    if (type === 'delay') {
                      void recordDeliveryIssue(order, `Delay reason: ${reason}`, 'delivery_delay_reported');
                    } else {
                      void beginOrderReturn(order, reason);
                    }
                  }}
                >
                  <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600', flex: 1, paddingRight: 8 }}>
                    {reason}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setIssueModalVisible(false)}
              style={{
                height: 50,
                borderRadius: 99,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.bg,
              }}
            >
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>Back / Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal animationType="slide" transparent={true} visible={otpModalVisible} onRequestClose={() => setOtpModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <TouchableOpacity style={styles.modalDismissArea} activeOpacity={1} onPress={() => setOtpModalVisible(false)} />
          <View style={[styles.bottomSheetContainer, { backgroundColor: theme.cardBg }]}>
            <View style={[styles.modalKnob, { backgroundColor: theme.border }]} />
            <Text style={[styles.modalTitle, { color: theme.text }]}>Delivery Verification</Text>
            <Text style={[styles.modalSubtitle, { color: theme.textMuted }]}>Ask the customer for the 6-digit Delivery OTP.</Text>

            {fetchingOtp ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={COLORS.emeraldGreen} />
              </View>
            ) : (
              <View style={{ marginBottom: 24 }}>
                <View style={styles.otpInputsWrapperRow}>
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <TextInput
                      key={idx}
                      ref={(ref) => {
                        if (ref) otpInputsRef.current[idx] = ref;
                      }}
                      style={[styles.otpSingleBoxField, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }, otpValues[idx] !== '' && { borderColor: COLORS.emeraldGreen }]}
                      maxLength={6}
                      keyboardType="numeric"
                      autoFocus={idx === 0}
                      value={otpValues[idx]}
                      onChangeText={(text) => handleOtpInputChange(text, idx)}
                      onKeyPress={(e) => handleOtpKeyPress(e, idx)}
                      selectTextOnFocus
                    />
                  ))}
                </View>

                {otpError !== '' && <Text style={[styles.otpFeedbackMessageText, { color: COLORS.danger }]}>{otpError}</Text>}

                {otpSuccess && (
                  <View style={styles.otpSuccessContainer}>
                    <Ionicons name="checkmark-circle" size={24} color={COLORS.emeraldGreen} />
                    <Text style={[styles.otpFeedbackMessageText, { color: COLORS.emeraldGreen, marginTop: 0 }]}>OTP Verified</Text>
                  </View>
                )}

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={[styles.submitButton, { backgroundColor: COLORS.emeraldGreen, marginTop: 24 }, (otpAttempts >= 3 || otpSuccess) && { backgroundColor: '#CCCCCC', opacity: 0.6 }]}
                  disabled={otpAttempts >= 3 || otpSuccess}
                  onPress={verifyDeliveryOtpCode}
                >
                  <Text style={styles.submitButtonText}>Verify OTP</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <Modal animationType="slide" transparent={true} visible={modalVisible} onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <TouchableOpacity style={styles.modalDismissArea} activeOpacity={1} onPress={() => setModalVisible(false)} />
          <View style={[styles.bottomSheetContainer, { backgroundColor: theme.cardBg, maxHeight: '92%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={[styles.modalKnob, { backgroundColor: theme.border }]} />
              <Text style={{ textAlign: 'center', fontSize: 12, fontWeight: '800', letterSpacing: 1, color: COLORS.emeraldGreen, textTransform: 'uppercase', marginBottom: 4 }}>
                RivoCity Payment Collection
              </Text>
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {orderIsPaidForButton ? 'Complete Handover' : 'Collect Payment'}
              </Text>
              <Text style={[styles.modalSubtitle, { color: theme.textMuted }]}>
                Order #{selectedOrder?.order_number}
                {selectedOrder?.customer?.customer_name ? ` · ${selectedOrder.customer.customer_name}` : ''}
              </Text>

              <View style={[styles.modalSummaryRow, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                <Text style={[styles.modalSummaryLabel, { color: theme.textMuted }]}>
                  {orderIsPaidForButton ? 'Order Total (Already Paid)' : 'Amount To Collect'}
                </Text>
                <Text style={[styles.modalSummaryValue, { color: COLORS.emeraldGreen }]}>{RUPEE}{Number(selectedOrder?.total_amount || 0).toFixed(2)}</Text>
              </View>

              {orderIsPaidForButton ? (
                <View style={[styles.formContainer, { padding: 16, borderRadius: 16, borderWidth: 1, borderColor: '#BBF7D0', backgroundColor: '#F0FDF4' }]}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: '#166534' }}>Already Paid Online</Text>
                  <Text style={{ fontSize: 12, color: '#166534', marginTop: 4 }}>
                    Do not collect cash or show a QR code for this order. Tap Confirm & Complete after handing over the order.
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={[styles.fieldLabel, { color: theme.text }]}>Payment Collected Via</Text>
                  <View style={styles.methodSelector}>
                    <TouchableOpacity activeOpacity={0.8} style={[styles.methodTab, { borderColor: theme.border, backgroundColor: theme.cardBg }, paymentMethod === 'cash' && { backgroundColor: COLORS.jetBlack, borderColor: COLORS.jetBlack }]} onPress={() => setPaymentMethod('cash')}>
                      <Ionicons name="cash-outline" size={18} color={paymentMethod === 'cash' ? COLORS.white : theme.textMuted} style={{ marginRight: 6 }} />
                      <Text style={[styles.methodTabText, { color: theme.textMuted }, paymentMethod === 'cash' && { color: COLORS.white }]}>Cash</Text>
                    </TouchableOpacity>

                    <TouchableOpacity activeOpacity={0.8} style={[styles.methodTab, { borderColor: theme.border, backgroundColor: theme.cardBg }, paymentMethod === 'upi' && { backgroundColor: COLORS.jetBlack, borderColor: COLORS.jetBlack }]} onPress={handleSelectUpiMethod}>
                      <Ionicons name="qr-code-outline" size={18} color={paymentMethod === 'upi' ? COLORS.white : theme.textMuted} style={{ marginRight: 6 }} />
                      <Text style={[styles.methodTabText, { color: theme.textMuted }, paymentMethod === 'upi' && { color: COLORS.white }]}>UPI QR</Text>
                    </TouchableOpacity>
                  </View>

                  {paymentMethod === 'cash' ? (
                    <View style={styles.formContainer}>
                      <View style={[styles.summaryMetricCard, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                        <View style={styles.summaryMetricItem}>
                          <Text style={[styles.summaryMetricLabelText, { color: theme.textMuted }]}>Order Total</Text>
                          <Text style={[styles.summaryMetricValueText, { color: theme.text }]}>{RUPEE}{selectedOrder?.total_amount || 0}</Text>
                        </View>
                        <View style={styles.summaryMetricItem}>
                          <Text style={[styles.summaryMetricLabelText, { color: theme.textMuted }]}>Received</Text>
                          <Text style={[styles.summaryMetricValueText, { color: COLORS.emeraldGreen }]}>{RUPEE}{amountReceived ? parseFloat(amountReceived) || 0 : 0}</Text>
                        </View>
                        <View style={styles.summaryMetricItem}>
                          <Text style={[styles.summaryMetricLabelText, { color: theme.textMuted }]}>Change</Text>
                          <Text style={[styles.summaryMetricValueText, { color: COLORS.danger }]}>{RUPEE}{calculatedChange().toFixed(0)}</Text>
                        </View>
                      </View>

                      <Text style={[styles.fieldLabel, { color: theme.text }]}>Amount Received ({RUPEE})</Text>
                      <TextInput style={[styles.modalInput, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]} keyboardType="numeric" placeholder="Enter cash given by customer" placeholderTextColor={theme.textMuted} value={amountReceived} onChangeText={(val) => setAmountReceived(val)} />
                      {amountReceived !== '' && !receivedInputValid() && <Text style={styles.validationErrorBannerText}>Received cash amount cannot be less than the total order billing rate.</Text>}
                      <View style={styles.actionChipRowContainer}>
                        <TouchableOpacity activeOpacity={0.8} style={[styles.exactAmountOptionBtn, { backgroundColor: COLORS.emeraldGreen }]} onPress={() => { if (selectedOrder) setAmountReceived(selectedOrder.total_amount.toString()); }}>
                          <Text style={styles.exactAmountOptionBtnText}>Customer Gave Exact Amount</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.formContainer}>
                      <View style={[styles.upiScreenContainer, { backgroundColor: theme.bg, borderColor: theme.border }]}>
                        <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, backgroundColor: upiLifecycle === 'EXPIRED' ? '#FEE2E2' : upiLifecycle === 'PAYMENT_INITIATED' ? '#DBEAFE' : '#FEF3C7', marginBottom: 8 }}>
                          <Text style={{ fontSize: 10, fontWeight: '800', color: upiLifecycle === 'EXPIRED' ? '#991B1B' : upiLifecycle === 'PAYMENT_INITIATED' ? '#1E40AF' : '#92400E', letterSpacing: 0.6 }}>
                            {upiLifecycle === 'EXPIRED' ? 'QR EXPIRED' : upiLifecycle === 'PAYMENT_INITIATED' ? 'PAYMENT INITIATED' : 'AWAITING PAYMENT CONFIRMATION'}
                          </Text>
                        </View>

                        <Text style={[styles.upiAmountLabel, { color: theme.textMuted }]}>Exact Amount To Collect (Locked)</Text>
                        <Text style={[styles.upiAmountValue, { color: COLORS.emeraldGreen, marginBottom: 4 }]}>{RUPEE}{Number(selectedOrder?.total_amount || 0).toFixed(2)}</Text>
                        <Text style={{ fontSize: 11, color: theme.textMuted, marginBottom: 14 }}>Ref: {upiTxnRef || '—'}</Text>

                        <View style={[styles.qrContainerBox, { backgroundColor: '#FFFFFF', borderColor: theme.border }]}>
                          {upiLifecycle === 'EXPIRED' ? (
                            <View style={{ alignItems: 'center', padding: 16, gap: 8 }}>
                              <Ionicons name="time-outline" size={36} color={COLORS.danger} />
                              <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.danger }}>QR Code Expired</Text>
                              <TouchableOpacity activeOpacity={0.8} style={{ backgroundColor: COLORS.jetBlack, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9 }} onPress={() => selectedOrder && startFreshUpiAttempt(selectedOrder.order_number)}>
                                <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }}>Generate Fresh QR</Text>
                              </TouchableOpacity>
                            </View>
                          ) : upiQrValue ? (
                            <QRCode value={upiQrValue} size={230} backgroundColor="#FFFFFF" color="#000000" />
                          ) : (
                            <Text style={[styles.upiHelperNoteText, { color: theme.textMuted, padding: 16 }]}>UPI collection is not configured. Please choose cash or contact support.</Text>
                          )}
                        </View>

                        {upiLifecycle !== 'EXPIRED' && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.textMuted }}>
                              Expires in {formatUpiCountdown(upiSecondsLeft)}
                            </Text>
                            <TouchableOpacity activeOpacity={0.8} onPress={() => selectedOrder && startFreshUpiAttempt(selectedOrder.order_number)}>
                              <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.emeraldGreen }}>Generate Fresh QR</Text>
                            </TouchableOpacity>
                          </View>
                        )}

                        <View style={styles.upiDetailsMetaBox}>
                          <View style={styles.upiMetaRowItem}>
                            <Text style={[styles.upiMetaLabelText, { color: theme.textMuted }]}>Receiver</Text>
                            <Text style={[styles.upiMetaValueText, { color: theme.text }]}>{RIVO_PAYEE_NAME}</Text>
                          </View>
                          <View style={styles.upiMetaRowItem}>
                            <Text style={[styles.upiMetaLabelText, { color: theme.textMuted }]}>UPI ID</Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <Text style={[styles.upiMetaValueText, { color: theme.text }]}>{rivoUpiId || 'Not configured'}</Text>
                              <TouchableOpacity activeOpacity={0.8} onPress={() => void handleCopyUpiId()} style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: COLORS.jetBlack }}>
                                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>{upiCopied ? 'Copied' : 'Copy'}</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        </View>

                        <Text style={[styles.upiHelperNoteText, { color: theme.textMuted }]}>
                          Ask the customer to scan this QR using their UPI app and complete the payment.
                        </Text>

                        {upiLifecycle !== 'EXPIRED' && upiQrValue ? (
                          <TouchableOpacity activeOpacity={0.8} style={{ marginTop: 12, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: theme.border }} onPress={() => void handleOpenUpiAppFromRider()}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>Open Compatible UPI App</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      <View style={{ marginTop: 12, padding: 11, borderRadius: 12, backgroundColor: isDarkMode ? '#451A03' : '#FEF3C7', borderWidth: 1, borderColor: '#F59E0B' }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: isDarkMode ? '#FDE68A' : '#92400E' }}>
                          Important: A screenshot is NOT valid proof of payment.
                        </Text>
                        <Text style={{ fontSize: 11, color: isDarkMode ? '#FDE68A' : '#92400E', marginTop: 3, lineHeight: 15 }}>
                          Confirm the payment actually succeeded for the exact order amount before completing delivery.
                        </Text>
                      </View>

                      <TouchableOpacity
                        activeOpacity={0.8}
                        onPress={() => setUpiConfirmedByRider((prev) => !prev)}
                        style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: theme.bg, borderWidth: 1, borderColor: upiConfirmedByRider ? COLORS.emeraldGreen : theme.border }}
                      >
                        <Ionicons name={upiConfirmedByRider ? 'checkbox' : 'square-outline'} size={20} color={upiConfirmedByRider ? COLORS.emeraldGreen : theme.textMuted} />
                        <Text style={{ flex: 1, fontSize: 11, color: theme.text, lineHeight: 16 }}>
                          I personally confirmed that payment of <Text style={{ fontWeight: '800' }}>{RUPEE}{Number(selectedOrder?.total_amount || 0).toFixed(2)}</Text> succeeded (not just a screenshot). Automated bank verification is not yet connected, so this order stays awaiting reconciliation.
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}

              <TouchableOpacity activeOpacity={0.8} style={[styles.submitButton, { backgroundColor: COLORS.emeraldGreen }, isSubmitDisabled && { backgroundColor: COLORS.emeraldGreen, opacity: 0.4 }]} disabled={submitting || isSubmitDisabled} onPress={handleCompleteDelivery}>
                {submitting ? <ActivityIndicator size="small" color={COLORS.white} /> : <Text style={styles.submitButtonText}>{orderIsPaidForButton ? 'Confirm Handover' : paymentMethod === 'upi' ? 'Record UPI Collection (Awaiting Verification)' : 'Confirm Cash & Complete'}</Text>}
              </TouchableOpacity>

              <TouchableOpacity activeOpacity={0.8} style={{ height: 46, borderRadius: 99, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border, marginTop: 10 }} onPress={() => setModalVisible(false)}>
                <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: '700' }}>Cancel Collection</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {toastVisible && (
        <Animated.View style={[styles.toastContainer, { opacity: toastFadeAnim }]}>
          <View style={styles.toastContent}>
            <Ionicons name="checkmark-circle" size={20} color={COLORS.white} style={{ marginRight: 8 }} />
            <Text style={styles.toastText}>{toastMessage}</Text>
          </View>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingTop: Platform.OS === 'ios' ? 64 : 44, paddingBottom: 24, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomLeftRadius: 32, borderBottomRightRadius: 32 },
  headerTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerTitle: { fontSize: 26, fontWeight: '700' },
  searchContainer: { paddingHorizontal: 16, marginTop: -16 },
  searchBar: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, paddingHorizontal: 14, height: 52, borderWidth: 1 },
  searchIcon: { marginRight: 8 },
  input: { flex: 1, height: '100%', fontSize: 15 },
  tabContainer: { flexDirection: 'row', paddingHorizontal: 16, marginTop: 24, marginBottom: 8, justifyContent: 'space-between', gap: 8 },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center', borderRadius: 99 },
  tabText: { fontSize: 14, fontWeight: '700' },
  centerLayout: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scrollList: { padding: 16 },
  emptyCard: { borderRadius: 24, padding: 32, alignItems: 'center', marginTop: 20, borderWidth: 1 },
  emptyTitle: { fontSize: 18, fontWeight: '700', marginBottom: 4 },
  emptySubtitle: { fontSize: 14, textAlign: 'center', paddingHorizontal: 16, lineHeight: 20 },
  orderCard: { borderRadius: 24, padding: 20, marginBottom: 16, borderWidth: 1 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  orderNumberText: { fontSize: 16, fontWeight: '700' },
  timeText: { fontSize: 12, fontWeight: '600' },
  statusBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 },
  statusText: { fontSize: 11, fontWeight: '800' },
  cardDivider: { height: 1, marginVertical: 16 },
  cardBody: { gap: 10 },
  infoRow: { flexDirection: 'row', alignItems: 'center' },
  bodyLabel: { fontSize: 14, fontWeight: '500' },
  bodyValue: { fontSize: 14, fontWeight: '700' },
  completedFinancialBox: { padding: 12, borderRadius: 14, borderWidth: 1, marginTop: 8, gap: 6 },
  completedFinancialHeaderTitle: { fontSize: 13, fontWeight: '800', marginBottom: 4 },
  financialRowItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  financialRowLabel: { fontSize: 12, fontWeight: '600' },
  financialRowValue: { fontSize: 13, fontWeight: '800' },
  paymentMethodTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  paymentMethodTagText: { fontSize: 11, fontWeight: '700' },
  cardFooter: { flexDirection: 'column', gap: 12 },
  amountSection: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%' },
  amountBox: { justifyContent: 'center' },
  actionsContainer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 8, width: '100%' },
  callButton: { flexGrow: 1, flexShrink: 1, flexBasis: '30%', minWidth: 100, minHeight: 48, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 99, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  callButtonText: { fontSize: 13, fontWeight: '700' },
  amountLabel: { fontSize: 14 },
  amountValue: { fontSize: 20, fontWeight: '800' },
  completeButton: { flexGrow: 1, flexShrink: 1, flexBasis: '30%', minWidth: 100, minHeight: 48, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  completeButtonText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalDismissArea: { flex: 1 },
  bottomSheetContainer: { borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 24, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 44 : 32 },
  modalKnob: { width: 40, height: 4, borderRadius: 99, alignSelf: 'center', marginBottom: 20 },
  modalTitle: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  modalSubtitle: { fontSize: 14, textAlign: 'center', marginBottom: 24 },
  modalSummaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, borderRadius: 18, marginBottom: 24, borderWidth: 1 },
  modalSummaryLabel: { fontSize: 15, fontWeight: '600' },
  modalSummaryValue: { fontSize: 22, fontWeight: '800' },
  fieldLabel: { fontSize: 14, fontWeight: '700', marginBottom: 10 },
  methodSelector: { flexDirection: 'row', marginBottom: 24, gap: 12 },
  methodTab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderWidth: 1, borderRadius: 16 },
  methodTabText: { fontSize: 14, fontWeight: '700' },
  formContainer: { marginBottom: 28 },
  summaryMetricCard: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, borderRadius: 20, borderWidth: 1, marginBottom: 20 },
  summaryMetricItem: { alignItems: 'center', flex: 1 },
  summaryMetricLabelText: { fontSize: 11, fontWeight: '600', marginBottom: 4 },
  summaryMetricValueText: { fontSize: 16, fontWeight: '800' },
  modalInput: { borderWidth: 1, height: 52, paddingHorizontal: 16, fontSize: 15, borderRadius: 16 },
  validationErrorBannerText: { color: COLORS.danger, fontSize: 12, fontWeight: '600', marginTop: 8, paddingHorizontal: 4 },
  actionChipRowContainer: { marginTop: 16, gap: 12 },
  exactAmountOptionBtn: { paddingVertical: 12, borderRadius: 16, alignItems: 'center', justifyContent: 'center', width: '100%' },
  exactAmountOptionBtnText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  submitButton: { height: 52, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  submitButtonText: { color: COLORS.white, fontSize: 16, fontWeight: '800' },
  toastContainer: { position: 'absolute', top: Platform.OS === 'ios' ? 60 : 40, left: 16, right: 16, zIndex: 9999, alignItems: 'center' },
  toastContent: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#2E7D32', paddingVertical: 14, paddingHorizontal: 20, borderRadius: 99 },
  toastText: { color: COLORS.white, fontSize: 14, fontWeight: '700' },
  otpInputsWrapperRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 6 },
  otpSingleBoxField: { flex: 1, height: 50, borderWidth: 1.5, borderRadius: 12, textAlign: 'center', fontSize: 18, fontWeight: '700' },
  otpFeedbackMessageText: { fontSize: 13, fontWeight: '600', textAlign: 'center', marginTop: 16, lineHeight: 18 },
  otpSuccessContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 16 },
  upiScreenContainer: { alignItems: 'center', padding: 20, borderRadius: 24, borderWidth: 1, marginBottom: 4 },
  upiAmountLabel: { fontSize: 13, fontWeight: '600', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  upiAmountValue: { fontSize: 32, fontWeight: '900', marginBottom: 20 },
  qrContainerBox: { padding: 16, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 3, marginBottom: 20 },
  upiDetailsMetaBox: { width: '100%', gap: 8, marginBottom: 16, paddingHorizontal: 8 },
  upiMetaRowItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  upiMetaLabelText: { fontSize: 13, fontWeight: '600' },
  upiMetaValueText: { fontSize: 14, fontWeight: '700' },
  upiHelperNoteText: { fontSize: 12, textAlign: 'center', fontStyle: 'italic', paddingHorizontal: 12, lineHeight: 16 },
});