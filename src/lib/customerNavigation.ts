import * as Location from 'expo-location';
import { Alert, Linking } from 'react-native';

export type NavigationLocation = {
  latitude: number | null | undefined;
  longitude: number | null | undefined;
};

const MAX_ACCEPTABLE_GPS_ACCURACY_METERS = 100;

function isValidLocation(location: NavigationLocation | null | undefined): location is { latitude: number; longitude: number } {
  return !!location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
    && Number(location.latitude) >= -90 && Number(location.latitude) <= 90
    && Number(location.longitude) >= -180 && Number(location.longitude) <= 180;
}

async function getFreshRiderLocation(): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      Alert.alert('Location Services Off', 'Turn on your device location/GPS, then try navigation again.');
      return null;
    }

    let permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Location Permission Required', 'Allow RivoCity Rider to access your location to start accurate navigation.');
      return null;
    }

    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const { latitude, longitude, accuracy } = position.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      Alert.alert('Location Unavailable', 'Your device did not return valid GPS coordinates. Move to an open area and try again.');
      return null;
    }
    if (accuracy != null && accuracy > MAX_ACCEPTABLE_GPS_ACCURACY_METERS) {
      Alert.alert('GPS Signal Weak', `Current GPS accuracy is about ${Math.round(accuracy)} m. Move to an open area and retry for a more accurate route.`);
      return null;
    }
    return { latitude, longitude };
  } catch (error) {
    console.error('[Navigation] Unable to capture current rider location:', error);
    Alert.alert('Location Error', 'Could not get your current GPS location. Check location permission and GPS, then try again.');
    return null;
  }
}

async function openGoogleMapsNavigation(origin: NavigationLocation, destination: NavigationLocation, startNavigation = true) {
  if (!isValidLocation(origin) || !isValidLocation(destination)) {
    Alert.alert('Location Unavailable', 'The start or destination coordinates are missing or invalid. Check the saved vendor/customer location.');
    return false;
  }

  const originValue = `${origin.latitude},${origin.longitude}`;
  const destinationValue = `${destination.latitude},${destination.longitude}`;
  const mapsUrl = 'https://www.google.com/maps/dir/?api=1'
    + `&origin=${encodeURIComponent(originValue)}`
    + `&destination=${encodeURIComponent(destinationValue)}&travelmode=driving`
    + (startNavigation ? '&dir_action=navigate' : '');

  try {
    await Linking.openURL(mapsUrl);
    return true;
  } catch (error) {
    console.error('[Navigation] Error opening Google Maps:', error);
    Alert.alert('Navigation Error', 'Unable to open Google Maps. Make sure a maps app or browser is available.');
    return false;
  }
}

/** Rider's fresh GPS position -> assigned vendor. */
export async function navigateToVendor(vendorLocation: NavigationLocation) {
  if (!isValidLocation(vendorLocation)) {
    Alert.alert('Vendor Location Unavailable', 'The assigned vendor does not have valid saved coordinates. Contact support or verify the vendor address.');
    return false;
  }
  const riderLocation = await getFreshRiderLocation();
  if (!riderLocation) return false;
  return openGoogleMapsNavigation(riderLocation, vendorLocation, false);
}

/** Rider's fresh GPS position -> customer's saved delivery address. */
export async function navigateFromRiderToCustomer(customerLocation: NavigationLocation) {
  if (!isValidLocation(customerLocation)) {
    Alert.alert('Customer Location Unavailable', 'The saved delivery address does not have valid coordinates. Ask the customer/support to correct the address pin.');
    return false;
  }
  const riderLocation = await getFreshRiderLocation();
  if (!riderLocation) return false;
  return openGoogleMapsNavigation(riderLocation, customerLocation, true);
}

/** Preview the planned vendor -> customer leg; this is not the rider's current route. */
export async function previewVendorToCustomer(vendorLocation: NavigationLocation, customerLocation: NavigationLocation) {
  return openGoogleMapsNavigation(vendorLocation, customerLocation, false);
}

/** Rider's fresh GPS position -> original vendor, for return journeys. */
export async function navigateToVendorFromCustomer(_customerLocation: NavigationLocation, vendorLocation: NavigationLocation) {
  return navigateToVendor(vendorLocation);
}
