import AsyncStorage from '@react-native-async-storage/async-storage';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { api } from './api';

export const reportStoragePrefix = (account: string) => `hul-pending-report-${account}:`;
const sending = new Map<string, Promise<void>>();

export async function submitSafetyReport(account: string, session: string, type: 'ACCOUNT' | 'ROUND' | 'TEMPLATE',
    target: string, reason: string) {
  // Only the retry key and a digest go to disk. The reporter's explanation stays in the form.
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([type, target, reason]));
  const storageKey = reportStoragePrefix(account) + digest;
  const pending = sending.get(storageKey);
  if (pending) return pending;
  async function send() {
    let key = await AsyncStorage.getItem(storageKey);
    if (!key) {
      key = randomUUID();
      await AsyncStorage.setItem(storageKey, key);
    }
    await api.report(type, target, reason, session, key);
    await AsyncStorage.removeItem(storageKey);
  }
  const request = send().finally(() => sending.delete(storageKey));
  sending.set(storageKey, request);
  return request;
}
