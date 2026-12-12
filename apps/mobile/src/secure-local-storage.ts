import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AESKeySize, AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';

// AsyncStorage is convenient for resumable journals, but it is not a secret store and may be
// included in device backups. Keep the key in the device-protected keychain and the journal
// itself in AES-GCM envelopes so interrupted uploads remain larger than SecureStore's item limit.
const keyName = 'howuliking.encrypted-local-storage-key.v1';
const envelopeVersion = 'v1:';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let keyPromise: Promise<AESEncryptionKey> | undefined;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function encryptionKey() {
  if (!keyPromise) {
    keyPromise = (async () => {
      const encoded = await SecureStore.getItemAsync(keyName);
      if (encoded) return AESEncryptionKey.import(encoded, 'base64');
      const key = await AESEncryptionKey.generate(AESKeySize.AES256);
      await SecureStore.setItemAsync(keyName, await key.encoded('base64'), secureOptions);
      return key;
    })().catch(error => {
      // Do not retain a rejected promise if the keychain is temporarily unavailable.
      keyPromise = undefined;
      throw error;
    });
  }
  return keyPromise;
}

async function encrypt(value: string, storageKey: string) {
  const sealed = await aesEncryptAsync(encoder.encode(value), await encryptionKey(), {
    additionalData: encoder.encode(storageKey),
  });
  return envelopeVersion + await sealed.combined('base64');
}

async function decrypt(value: string, storageKey: string) {
  if (!value.startsWith(envelopeVersion)) throw new Error('Unsupported encrypted storage envelope');
  const sealed = AESSealedData.fromCombined(value.slice(envelopeVersion.length), { ivLength: 12, tagLength: 16 });
  const plaintext = await aesDecryptAsync(sealed, await encryptionKey(), { additionalData: encoder.encode(storageKey) });
  return decoder.decode(plaintext);
}

async function read(storageKey: string, value: string | null) {
  if (value == null) return null;
  if (value.startsWith(envelopeVersion)) return decrypt(value, storageKey);
  // Keep the old journal intact if the keychain is temporarily unavailable.
  // Never write new data as plaintext.
  try { await setItem(storageKey, value); } catch { /* retry on next read */ }
  return value;
}

async function setItem(storageKey: string, value: string) {
  await AsyncStorage.setItem(storageKey, await encrypt(value, storageKey));
}

// Include read-time migrations and cleanup scans in the same queue as writes.
// A late migration must never overwrite a newer draft or undo a deletion.
let pending = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(() => {}, () => {});
  return result;
}

export const encryptedStorage = {
  getItem: (key: string) => serialize(async () => read(key, await AsyncStorage.getItem(key))),
  setItem: (key: string, value: string) => serialize(() => setItem(key, value)),
  removeItem: (key: string) => serialize(() => AsyncStorage.removeItem(key)),
  getAllKeys: () => serialize(() => AsyncStorage.getAllKeys()),
  multiGet: (keys: readonly string[]) => serialize(async () => {
    const entries = await AsyncStorage.multiGet([...keys]);
    return Promise.all(entries.map(async ([key, value]) => [key, await read(key, value)] as const));
  }),
};
