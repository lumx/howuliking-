import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { api, isApiSessionCurrent } from '@/api';
import { requestDeadlines } from '@/client-policy';
import { invalidatePushToken, pushEnabled, pushPermission, pushToken } from '@/push-platform';

export type PhoneState = 'loading' | 'off' | 'on' | 'blocked' | 'enabling' | 'removing' | 'unavailable' | 'unknown';
type Device = { id: string; choice: 'subscribe' | 'subscribed' | 'remove' };
const legacyKey = 'hul-fcm-device-id';
const tokenOwnerKey = 'push.token-owner';
const accountPrefix = (account: string) => `push.device.${account}.`;
const storageKey = (account: string, provider: string) => accountPrefix(account) + provider;

const offerKey = (account: string) => accountPrefix(account) + 'permission-offer';
const offeredOnInstallation = 'push.has-offered';

export async function prepareNewProfilePushOffer(account: string) {
  if (!await AsyncStorage.getItem(offerKey(account))) await AsyncStorage.setItem(offerKey(account), 'pending');
}

export async function clearDeletedPushDevices(account: string) {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter(key => key.startsWith(accountPrefix(account))));
}

let operations = Promise.resolve();
function serialized(operation: () => Promise<void>) {
  const next = operations.then(operation);
  operations = next.catch(() => {});
  return next;
}

async function readDevice(key: string): Promise<Device | undefined> {
  const value = await AsyncStorage.getItem(key);
  return value ? JSON.parse(value) : undefined;
}

// Native invalidation can fail offline. Retain the owner marker until it succeeds,
// and retire the old token before a different signed-in session can use messaging.
async function retireToken(owner: string) {
  if (!pushEnabled || await AsyncStorage.getItem(tokenOwnerKey) !== owner) return;
  await invalidatePushToken();
  await AsyncStorage.removeItem(tokenOwnerKey);
}

// Old builds saved the installation ID after obtaining a native token, without an owner marker.
async function retireLegacyDevice(id: string) {
  if (!pushEnabled || await AsyncStorage.getItem(legacyKey) !== id) return;
  if (!await AsyncStorage.getItem(tokenOwnerKey)) await invalidatePushToken();
  await AsyncStorage.removeItem(legacyKey);
}

export function cleanSignedOutPhone() {
  return serialized(async () => {
    const owner = await AsyncStorage.getItem(tokenOwnerKey);
    if (owner) await retireToken(owner);
    const legacy = await AsyncStorage.getItem(legacyKey);
    if (legacy) await retireLegacyDevice(legacy);
  });
}

export function phoneSubscription(account: string, provider: string, session: string, show: (state: PhoneState) => void) {
  const key = storageKey(account, provider);
  let active = true;
  let revision = 0;
  let lastToken: string | undefined;
  const probeId = randomUUID();
  const current = () => active && isApiSessionCurrent(session);

  // A foreground offer is separate from silent refreshes triggered by token rotation.
  function sync(change?: boolean, offer?: () => void) {
    if (change !== undefined) revision++;
    const version = revision;
    const valid = () => current() && version === revision;
    return serialized(async () => {
      if (!valid()) return;
      let fallback: PhoneState = 'unknown';
      try {
        if (change !== undefined) await AsyncStorage.setItem(offerKey(account), 'done');
        const tokenOwner = await AsyncStorage.getItem(tokenOwnerKey);
        if (tokenOwner && tokenOwner !== key) await retireToken(tokenOwner);
        let device = await readDevice(key);
        if (!valid()) return;
        const legacy = !device && await AsyncStorage.getItem(legacyKey);
        if (legacy && change === false) {
          // Persist withdrawal even if the owner check is offline. DELETE checks owner and session.
          device = { id: legacy, choice: 'remove' };
        } else if (legacy) {
          // A previous build saved the ID before registering. Verify ownership before adopting it.
          const status = await api.deviceStatus(legacy, session);
          if (!valid()) return;
          if (status.registered) {
            device = { id: legacy, choice: 'subscribe' };
            await AsyncStorage.setItem(key, JSON.stringify(device));
            await AsyncStorage.setItem(tokenOwnerKey, key);
            await AsyncStorage.removeItem(legacyKey);
          } else if (pushEnabled) {
            await retireLegacyDevice(legacy);
          }
        }
        if (!valid()) return;
        if (!pushEnabled && !device) { show('unavailable'); return; }
        if ((device || legacy || change !== undefined) && !await AsyncStorage.getItem(offeredOnInstallation)) {
          await AsyncStorage.setItem(offeredOnInstallation, '1');
        }
        if ((device || legacy) && await AsyncStorage.getItem(offerKey(account)) !== 'done') {
          await AsyncStorage.setItem(offerKey(account), 'done');
        }
        if (offer && change === undefined && !device && !legacy) {
          const previous = await AsyncStorage.getItem(offerKey(account));
          if (previous !== 'done') {
            const status = await api.deviceStatus(probeId, session);
            if (!valid()) return;
            if (!status.available) { show('unavailable'); return; }
            const permission = await pushPermission(false);
            const knownInstallation = await AsyncStorage.getItem(offeredOnInstallation);
            if (!valid()) return;
            await AsyncStorage.setItem(offerKey(account), 'done');
            await AsyncStorage.setItem(offeredOnInstallation, '1');
            if (!valid()) return;
            if (permission === 'undetermined') {
              change = true;
            } else if (permission === 'allowed' && (previous === 'pending' || knownInstallation)) {
              show('off');
              offer();
              return;
            }
          }
        }
        const id = change === true && !device ? randomUUID() : device?.id ?? probeId;
        const permission = !pushEnabled || change === false ? 'undetermined' : await pushPermission(change === true);
        const allowed = permission === 'allowed';
        if (!valid()) return;
        if (change === false || (!allowed && device)) {
          device = { id, choice: 'remove' };
        } else if (change === true && allowed) {
          device = { id, choice: 'subscribe' };
        }
        if (device && (change !== undefined || (!allowed && device.choice === 'remove'))) {
          await AsyncStorage.setItem(key, JSON.stringify(device));
        }
        if (!valid()) return;
        if (device?.choice === 'remove') {
          fallback = 'removing';
          show(fallback);
          lastToken = undefined;
          // Either endpoint can be temporarily offline. Always attempt both cleanup paths.
          try {
            await api.removeDevice(id, session);
          } finally {
            await retireToken(key);
            await retireLegacyDevice(id);
          }
          if (!valid()) return;
          await AsyncStorage.removeItem(key);
          if (valid()) show(change === false || allowed ? 'off' : 'blocked');
          return;
        }
        if (device?.choice === 'subscribe') {
          fallback = 'enabling';
          show(fallback);
        }
        const status = await api.deviceStatus(id, session);
        if (!valid()) return;
        if (!status.available) { show('unavailable'); return; }
        if (!device || !allowed) {
          show(permission === 'denied' ? 'blocked' : 'off');
          return;
        }
        if (device.choice === 'subscribed' && !status.registered) {
          await retireToken(key);
          await AsyncStorage.removeItem(key);
          if (valid()) show('off');
          return;
        }
        await AsyncStorage.setItem(tokenOwnerKey, key);
        if (!valid()) return;
        const token = await pushToken(id);
        if (!valid()) return;
        if (!status.registered || token !== lastToken) {
          // If the initial registration response is lost, a positive status confirms this token.
          if (!status.registered) lastToken = token;
          await api.registerDevice(id, token, session);
          if (!valid()) return;
          const confirmation = await api.deviceStatus(id, session);
          if (!valid()) return;
          if (!confirmation.available) { show('unavailable'); return; }
          if (!confirmation.registered) { show('unknown'); return; }
          lastToken = token;
        }
        if (device.choice !== 'subscribed') await AsyncStorage.setItem(key, JSON.stringify({ id, choice: 'subscribed' }));
        if (valid()) show('on');
      } catch {
        if (valid()) show(fallback);
      }
    });
  }

  return { sync, close() { active = false; } };
}

// Use the departing session's storage key and JWT even if a new account is already active.
export async function unregisterPushDevice(account: string, provider: string, logoutToken: string) {
  const key = storageKey(account, provider);
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  // OS token invalidation or a prior native request can wait for connectivity.
  // Keep API session revocation independent of that local cleanup.
  const deadline = new Promise<void>(resolve => {
    timeout = setTimeout(() => { controller.abort(); resolve(); }, requestDeadlines.signOutStepMs);
  });
  try {
    await Promise.race([deadline, serialized(async () => {
      const device = await readDevice(key);
      const id = device?.id ?? await AsyncStorage.getItem(legacyKey);
      if (!id) return;
      await AsyncStorage.setItem(key, JSON.stringify({ id, choice: 'remove' }));
      try {
        await api.unregisterDevice(id, logoutToken, controller.signal);
        await AsyncStorage.removeItem(key);
      } finally {
        await retireToken(key);
        await retireLegacyDevice(id);
      }
    })]);
  } finally {
    clearTimeout(timeout);
  }
}
