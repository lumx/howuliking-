import AsyncStorage from '@react-native-async-storage/async-storage';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { ModerationApi, type ReportCategory } from '@howuliking/api-client';
import { createApiConfiguration } from './api';

export const reportStoragePrefix = (account: string) => `hul-pending-report-${account}:`;
const sending = new Map<string, Promise<void>>();

export async function submitSafetyReport(account: string, session: string, type: 'ACCOUNT' | 'ROUND' | 'TEMPLATE' | 'PHOTO',
    target: string, reason: string, category?: ReportCategory) {
  // Only the retry key and a digest go to disk. The reporter's explanation stays in the form.
  const content = category ? [type, target, reason, category] : [type, target, reason];
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify(content));
  const storageKey = reportStoragePrefix(account) + digest;
  const pending = sending.get(storageKey);
  if (pending) return pending;
  async function send() {
    let key = await AsyncStorage.getItem(storageKey);
    if (!key) {
      key = randomUUID();
      await AsyncStorage.setItem(storageKey, key);
    }
    const client = new ModerationApi(createApiConfiguration({ sessionId: session }));
    await client.submitReport({ idempotencyKey: key, reportInput: {
      targetType: type === 'PHOTO' ? 'ROUND' : type, targetId: target, reason, category, roundPhoto: type === 'PHOTO' || undefined,
    } });
    await AsyncStorage.removeItem(storageKey);
  }
  const request = send().finally(() => sending.delete(storageKey));
  sending.set(storageKey, request);
  return request;
}
