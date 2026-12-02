import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireNativeModule, requireOptionalNativeModule } from 'expo';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

const config = Constants.expoConfig?.extra;
export const firebasePush = Boolean(config?.firebasePush?.[Platform.OS]);
const fixture = config?.profile === 'local' && config?.pushFixture === true;
export const pushEnabled = firebasePush || fixture;

type Permission = 'allowed' | 'denied' | 'undetermined';

export async function pushPermission(prompt: boolean): Promise<Permission> {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (await PermissionsAndroid.check(permission)) return 'allowed';
    const asked = 'push.android-permission-requested';
    if (!prompt) return await AsyncStorage.getItem(asked) ? 'denied' : 'undetermined';
    await AsyncStorage.setItem(asked, '1');
    return (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED ? 'allowed' : 'denied';
  }
  if (Platform.OS === 'ios') {
    const native = requireNativeModule<{ permission(prompt: boolean): Promise<Permission> }>('HowULikingNotificationPermission');
    return native.permission(prompt);
  }
  if (fixture) return 'allowed';
  const { getMessaging, hasPermission, AuthorizationStatus } = await import('@react-native-firebase/messaging');
  const status = await hasPermission(getMessaging());
  if (status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL) return 'allowed';
  return status === AuthorizationStatus.NOT_DETERMINED ? 'undetermined' : 'denied';
}

export async function openPushSettings() {
  if (Platform.OS === 'ios') {
    const native = requireOptionalNativeModule<{ openSettings(): Promise<boolean> }>('HowULikingNotificationPermission');
    if (await native?.openSettings()) return;
  } else if (Platform.OS === 'android') {
    const packageName = Constants.expoConfig?.android?.package;
    if (packageName) {
      try {
        await Linking.sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
          { key: 'android.provider.extra.APP_PACKAGE', value: packageName },
        ]);
        return;
      } catch { /* Some Android builds only expose the general app settings page. */ }
    }
  }
  await Linking.openSettings();
}

export async function invalidatePushToken() {
  if (!firebasePush) return;
  const { getMessaging, deleteToken } = await import('@react-native-firebase/messaging');
  await deleteToken(getMessaging());
}

export async function pushToken(deviceId: string) {
  if (Platform.OS === 'android') {
    const native = requireOptionalNativeModule<{ prepareChannel(): Promise<void> }>('HowULikingNotificationPermission');
    await native?.prepareChannel().catch(() => {});
  }
  if (fixture) return `local-fixture-${deviceId}`;
  const { getMessaging, getToken, registerDeviceForRemoteMessages, isDeviceRegisteredForRemoteMessages } =
    await import('@react-native-firebase/messaging');
  const messaging = getMessaging();
  if (Platform.OS === 'ios' && !isDeviceRegisteredForRemoteMessages(messaging)) {
    await registerDeviceForRemoteMessages(messaging);
  }
  return getToken(messaging);
}
