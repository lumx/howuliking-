import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { api, isApiSessionCurrent } from '@/api';

export const pushEnabled = Boolean(Constants.expoConfig?.extra?.firebasePush?.[Platform.OS]);
const pushDeviceKey = 'hul-fcm-device-id';
let deviceOperations = Promise.resolve();

function enqueueDeviceOperation(operation: () => Promise<void>) {
  const result = deviceOperations.then(operation);
  deviceOperations = result.catch(() => {});
  return result;
}

async function withDeadline(milliseconds: number, operation: (signal: AbortSignal) => Promise<void>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    await operation(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function registerDeviceToken(sessionId: string, fcmToken: string, allowNewDevice = false) {
  if (!pushEnabled) return Promise.resolve();
  return enqueueDeviceOperation(async () => {
    const saved = await AsyncStorage.getItem(pushDeviceKey);
    if (!isApiSessionCurrent(sessionId) || (!saved && !allowNewDevice)) return;
    const id = saved ?? randomUUID();
    // Persist the id before the request so sign-out can clean up a partial registration.
    if (!saved) await AsyncStorage.setItem(pushDeviceKey, id);
    await withDeadline(10_000, (signal) => api.registerDevice(id, fcmToken, sessionId, signal));
  });
}

export async function refreshPushDevice(sessionId: string) {
  if (!await AsyncStorage.getItem(pushDeviceKey)) return;
  const { getMessaging, getToken } = await import('@react-native-firebase/messaging');
  await registerDeviceToken(sessionId, await getToken(getMessaging()));
}

export async function registerPushDevice(sessionId: string) {
  const { getMessaging, getToken } = await import('@react-native-firebase/messaging');
  await registerDeviceToken(sessionId, await getToken(getMessaging()), true);
}

export function unregisterPushDevice(logoutToken: string) {
  if (!pushEnabled) return Promise.resolve();
  return enqueueDeviceOperation(async () => {
    const id = await AsyncStorage.getItem(pushDeviceKey);
    if (!id) return;
    await AsyncStorage.removeItem(pushDeviceKey);
    await withDeadline(5_000, (signal) => api.unregisterDevice(id, logoutToken, signal));
  });
}
