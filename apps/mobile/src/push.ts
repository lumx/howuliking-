import { SerialQueue } from './serial-queue.ts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { ActivityApi } from '@howuliking/api-client';
import { createApiConfiguration, signOutConfiguration, isApiSessionCurrent } from '@/api';
import { requestDeadlines } from '@/client-policy';
import { invalidatePushToken, pushEnabled, pushPermission, pushToken } from '@/push-platform';

export type PhoneState = 'loading' | 'off' | 'on' | 'blocked' | 'enabling' | 'removing' | 'unavailable' | 'unknown';
type Device = { id: string; choice: 'subscribe' | 'subscribed' | 'remove' };
const legacyKey = 'hul-fcm-device-id';
const tokenOwnerKey = 'push.token-owner';
const accountPrefix = (account: string) => `push.device.${account}.`;
const storageKey = (account: string, provider: string) => accountPrefix(account) + provider;

const offerKey = (account: string) => accountPrefix(account) + 'permission-offer';

export async function clearDeletedPushDevices(account: string) {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter(key => key.startsWith(accountPrefix(account))));
}

const queue = new SerialQueue();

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
  return queue.run(async () => {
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
  const client = new ActivityApi(createApiConfiguration({ sessionId: session }));
  const current = () => active && isApiSessionCurrent(session);

  // A foreground offer is separate from silent refreshes triggered by token rotation.
  function sync(change?: boolean, offer?: () => void) {
    if (change !== undefined) revision++;
    const version = revision;
    const valid = () => current() && version === revision;
    return queue.run(async () => {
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
          const status = await client.getDeviceStatus({ id: legacy });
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
        if ((device || legacy) && await AsyncStorage.getItem(offerKey(account)) !== 'done') {
          await AsyncStorage.setItem(offerKey(account), 'done');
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
            await client.unregisterDevice({ id });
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
        const status = await client.getDeviceStatus({ id });
        if (!valid()) return;
        if (!status.available) { show('unavailable'); return; }
        if (!device || !allowed) {
          if (offer && change === undefined && permission !== 'denied' && await AsyncStorage.getItem(offerKey(account)) !== 'done') {
            if (!valid()) return;
            await AsyncStorage.setItem(offerKey(account), 'done');
            if (!valid()) return;
            offer();
          }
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
          const config = createApiConfiguration({ sessionId: session, deadlineMs: requestDeadlines.pushRegistrationMs });
          await new ActivityApi(config).registerDevice({ id, deviceInput: {
            fcmToken: token, supportsModeration: true, supportsRoundDelivery: true,
          } });
          if (!valid()) return;
          const confirmation = await client.getDeviceStatus({ id });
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
    await Promise.race([deadline, queue.run(async () => {
      const device = await readDevice(key);
      const id = device?.id ?? await AsyncStorage.getItem(legacyKey);
      if (!id) return;
      await AsyncStorage.setItem(key, JSON.stringify({ id, choice: 'remove' }));
      try {
        await new ActivityApi(signOutConfiguration(logoutToken)).unregisterDevice({ id }, { signal: controller.signal });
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
