import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export type HapticKind = 'upload' | 'vote' | 'notification' | 'celebration';
export type HapticStrength = 'light' | 'medium' | 'strong';
type HapticPreferences = Record<HapticKind | 'enabled', boolean> & { strength: HapticStrength };
type Snapshot = {
  preferences?: HapticPreferences;
  error?: string;
  saving?: keyof HapticPreferences;
};

const storageKey = 'hul-haptic-preferences';
const defaults: HapticPreferences = {
  enabled: true, upload: true, vote: true, notification: true, celebration: true, strength: 'medium',
};
const nativeHaptics = Platform.OS === 'ios' || Platform.OS === 'android'
  ? requireOptionalNativeModule<{
    play(kind: HapticKind, strength: HapticStrength): Promise<void>;
    cancel(): Promise<void>;
  }>('HowULikingHaptics') : null;

export const hapticSettingsAvailable = Boolean(nativeHaptics);

let state: Snapshot = {};
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const snapshot = () => state;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(next: Snapshot) {
  state = next;
  for (const listener of listeners) listener();
}

function readPreferences(raw: string | null): HapticPreferences {
  if (raw === null) return defaults;
  const saved = JSON.parse(raw) as Partial<HapticPreferences> | null;
  return {
    enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : defaults.enabled,
    upload: typeof saved?.upload === 'boolean' ? saved.upload : defaults.upload,
    vote: typeof saved?.vote === 'boolean' ? saved.vote : defaults.vote,
    notification: typeof saved?.notification === 'boolean' ? saved.notification : defaults.notification,
    celebration: typeof saved?.celebration === 'boolean' ? saved.celebration : defaults.celebration,
    strength: saved?.strength === 'light' || saved?.strength === 'strong' ? saved.strength : defaults.strength,
  };
}

export function loadHapticPreferences() {
  if (!nativeHaptics || state.preferences) return;
  if (loading) return loading;
  update({});
  loading = AsyncStorage.getItem(storageKey)
    .then(saved => update({ preferences: readPreferences(saved) }))
    .catch(() => update({ error: 'Couldn’t load haptic settings.' }))
    .finally(() => { loading = undefined; });
  return loading;
}

export function useHapticPreferences() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export async function saveHapticPreference<K extends keyof HapticPreferences>(key: K, value: HapticPreferences[K]) {
  const { preferences, saving } = state;
  if (!preferences || saving || preferences[key] === value) return;
  if (value === false) void nativeHaptics?.cancel().catch(() => {});
  const next = { ...preferences, [key]: value };
  update({ preferences, saving: key });
  try {
    await AsyncStorage.setItem(storageKey, JSON.stringify(next));
    update({ preferences: next });
  } catch {
    update({ preferences, error: 'Couldn’t save that setting. Try again.' });
  }
}

function playPattern(kind: HapticKind, preview: boolean): void {
  const { preferences, saving } = state;
  // Keep cold-start feedback silent until the installation's settings are known.
  if (preferences?.enabled && !saving && (preview || preferences[kind])) {
    void nativeHaptics?.play(kind, preferences.strength).catch(() => {});
  }
}

export function playHaptic(kind: HapticKind): void {
  playPattern(kind, false);
}

export function previewHaptic(kind: HapticKind): void {
  playPattern(kind, true);
}

void loadHapticPreferences();
