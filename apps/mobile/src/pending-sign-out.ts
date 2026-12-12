import * as SecureStore from 'expo-secure-store';

const key = 'howuliking.auth.pending-sign-out';
const reserveKey = key + '.reserve';
const lastSessionKey = 'howuliking.auth.last-session';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

type Marker = { accountId: string; providerId: string; until: number };

// Only opaque identifiers and the provider expiry plus a JWT grace period.
// Never save a bearer credential for delayed logout.
export function signOutMarker(accountId: string, providerId: string, providerEnd: string): Marker | undefined {
  const end = Date.parse(providerEnd);
  if (!uuid.test(accountId) || !uuid.test(providerId) || !Number.isFinite(end)) return;
  return { accountId, providerId, until: end + 86_400_000 };
}

function valid(marker: Marker) {
  return marker && uuid.test(marker.accountId) && uuid.test(marker.providerId)
    && Number.isFinite(marker.until) && marker.until > Date.now();
}

export async function rememberSession(marker?: Marker) {
  if (marker) await SecureStore.setItemAsync(lastSessionKey, JSON.stringify(marker), options);
  else await SecureStore.deleteItemAsync(lastSessionKey);
}

// A cold start can be offline before the first successful whoami.
export async function lastSessionMarker(): Promise<Marker | undefined> {
  const value = await SecureStore.getItemAsync(lastSessionKey);
  const marker = value && JSON.parse(value);
  return valid(marker) ? marker : undefined;
}

// A previous logout can finish after a new account starts signing out.
let pending = Promise.resolve();
function serialize<T>(change: () => Promise<T>) {
  const result = pending.then(change);
  pending = result.then(() => {}, () => {});
  return result;
}

type Change = (entries: Marker[]) => Marker[];
async function updateStore(name: string, change: Change) {
  const raw = await SecureStore.getItemAsync(name);
  const entries: Marker[] = raw ? JSON.parse(raw) : [];
  const next = change(entries.filter(valid));
  if (JSON.stringify(next) !== (raw ?? '[]')) {
    if (next.length) await SecureStore.setItemAsync(name, JSON.stringify(next), options);
    else await SecureStore.deleteItemAsync(name);
  }
  return next;
}

// Keep a small independent Keychain item when the main item can't grow.
// If the device refuses both writes, retry in memory without keeping a token.
let transient: Marker[] = [];
async function persist(marker: Marker) {
  const add: Change = entries => entries.some(entry => entry.providerId === marker.providerId)
    ? entries : [...entries, marker];
  try {
    await updateStore(key, add).catch(() => updateStore(reserveKey, add));
    transient = transient.filter(entry => entry.providerId !== marker.providerId);
  } catch {
    transient = add(transient.filter(valid));
  }
}

export function markSignOut(marker: Marker) {
  return serialize(() => persist(marker));
}

function update(change: Change) {
  return serialize(async () => {
    transient = change(transient.filter(valid));
    const stored = await Promise.allSettled([updateStore(key, change), updateStore(reserveKey, change)]);
    const error = stored.find(result => result.status === 'rejected');
    if (error) throw error.reason;
  });
}

export const pendingSignOuts = () => serialize(async () => {
  // Foregrounding the app may have unlocked the keychain or freed space.
  transient = transient.filter(valid);
  for (const marker of transient) await persist(marker);
  const stored = await Promise.allSettled([key, reserveKey].map(name => updateStore(name, entries => entries)));
  const entries = [...transient, ...stored.flatMap(result => result.status === 'fulfilled' ? result.value : [])];
  return {
    entries: [...new Map(entries.map(entry => [entry.providerId, entry])).values()],
    unreadable: stored.some(result => result.status === 'rejected'),
  };
});
export const hasTransientSignOut = (accountId?: string) =>
  transient.some(entry => valid(entry) && (!accountId || entry.accountId === accountId));
export const clearPendingSignOuts = (accountId?: string) => update(entries =>
  accountId ? entries.filter(entry => entry.accountId !== accountId) : []);
export const finishSignOut = (marker: Marker) => update(entries =>
  entries.filter(entry => entry.accountId !== marker.accountId || entry.providerId !== marker.providerId));
