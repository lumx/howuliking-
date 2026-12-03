import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { unwrapDevLaunchURL } from 'expo-linking';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { isNotificationId } from './push-open.ts';
import { isPhotoFrame, type PhotoFrame } from './photo-framing.ts';

export type ProfilePickerScreen = '/edit-profile' | '/(auth)/profile-setup';
export type ProfilePickerDraft = {
  name: string; username: string; redirect?: string; previousPhoto?: string | null; previousFrame?: PhotoFrame;
};
type PickerTarget = { screen: '/new-round'; draft: string; templateId?: string } | { screen: ProfilePickerScreen; profile: ProfilePickerDraft };
type Intent = {
  id: string;
  owner: string;
  screen: PickerTarget['screen'];
  draft?: string;
  templateId?: string;
  uri?: string;
  canceled?: boolean;
  recovered?: boolean;
};
const key = 'hul-android-picker';
const profileKey = 'hul-android-picker-profile';
let active = false;
let writes = Promise.resolve();

export function profileReturnPath(path: unknown) {
  const requestPrefix = '/friends?view=requests&requestId=';
  if (typeof path === 'string' && path.startsWith(requestPrefix) && isNotificationId(path.slice(requestPrefix.length))) return path;
  if (path === '/activity' || path === '/your-activity' || path === '/templates' || path === '/new-round' || path === '/friends' ||
    path === '/friends?view=add' || path === '/friends?view=requests' || path === '/groups' || path === '/notifications' ||
    path === '/profile' || path === '/edit-profile' || path === '/settings' || path === '/settings/blocked' || path === '/settings/analytics' ||
    path === '/settings/email' || path === '/settings/email?verify=1') return path;
  if (typeof path === 'string' && /^\/(r|f|t)\/[\w-]{1,100}$/.test(path)) return path;
  if (typeof path === 'string' && path.startsWith('/r/') && path.endsWith('?source=notification')
    && isNotificationId(path.slice(3, -'?source=notification'.length))) return path;
}

export function hasExplicitLaunchPath(url: string | null | undefined) {
  if (!url) return false;
  const target = unwrapDevLaunchURL(url);
  if (!target) return false;
  try {
    const source = new URL(url);
    const { protocol, hostname, pathname } = new URL(target);
    const devLaunch = source.hostname === 'expo-development-client' || source.searchParams.has('__expo_url');
    if (/^(exp|exps):$/.test(protocol)) return /\/--\/.+/.test(pathname);
    if (devLaunch && /^https?:$/.test(protocol)) return !['/', '/--', '/--/'].includes(pathname);
    return Boolean(hostname || pathname.replace(/^\/+/, ''));
  } catch {
    return true;
  }
}

function exclusive<T>(work: () => Promise<T>) {
  const result = writes.then(work);
  writes = result.then(() => {}, () => {});
  return result;
}

function parse(value: string | null) {
  if (!value) return;
  try { return JSON.parse(value); } catch { return; }
}

async function read(): Promise<Intent | undefined> {
  const stored = parse(await AsyncStorage.getItem(key));
  if (stored && typeof stored.id === 'string' && typeof stored.owner === 'string' &&
      ['/new-round', '/edit-profile', '/(auth)/profile-setup'].includes(stored.screen)) return {
    id: stored.id, owner: stored.owner, screen: stored.screen,
    draft: typeof stored.draft === 'string' ? stored.draft : undefined,
    templateId: typeof stored.templateId === 'string' && /^[\w-]{1,100}$/.test(stored.templateId) ? stored.templateId : undefined,
    uri: typeof stored.uri === 'string' ? stored.uri : undefined,
    canceled: stored.canceled === true, recovered: stored.recovered === true,
  };
}

async function withProfile(intent: Intent): Promise<Intent & { profile?: ProfilePickerDraft }> {
  if (intent.screen === '/new-round') return intent;
  const saved = parse(await SecureStore.getItemAsync(profileKey).catch(() => null));
  if (saved?.id !== intent.id || saved.owner !== intent.owner || saved.screen !== intent.screen ||
      typeof saved.name !== 'string' || typeof saved.username !== 'string') return intent;
  return { ...intent, profile: { name: saved.name, username: saved.username,
    redirect: intent.screen === '/(auth)/profile-setup' ? profileReturnPath(saved.redirect) : undefined,
    previousPhoto: saved.previousPhoto === null || typeof saved.previousPhoto === 'string' ? saved.previousPhoto : undefined,
    ...(typeof saved.previousPhoto === 'string' && isPhotoFrame(saved.previousFrame) ? { previousFrame: saved.previousFrame } : {}) } };
}

export async function pickForEditor(owner: string, target: PickerTarget, pick: () => Promise<ImagePicker.ImagePickerResult>) {
  if (Platform.OS !== 'android') return pick();
  if (active) throw new Error('A photo picker is already open.');
  const id = randomUUID();
  active = true;
  try {
    // Drain an abandoned native result before recording a different editor or account.
    await restoring;
    await exclusive(async () => {
      await ImagePicker.getPendingResultAsync();
      const { screen } = target;
      const previous = await read();
      if (previous) await AsyncStorage.removeItem(key);
      if (previous && previous.screen !== '/new-round') await SecureStore.deleteItemAsync(profileKey);
      if (screen !== '/new-round') {
        const { name, username, redirect, previousPhoto, previousFrame } = target.profile;
        await SecureStore.setItemAsync(profileKey, JSON.stringify({ id, owner, screen, name, username, previousPhoto, previousFrame,
          redirect: screen === '/(auth)/profile-setup' ? profileReturnPath(redirect) : undefined }), {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
      }
      const draft = screen === '/new-round' ? target.draft : undefined;
      const templateId = screen === '/new-round' ? target.templateId : undefined;
      try {
        await AsyncStorage.setItem(key, JSON.stringify({ owner, screen, draft, templateId, id }));
      } catch (cause) {
        if (screen !== '/new-round') await SecureStore.deleteItemAsync(profileKey);
        throw cause;
      }
    });
    return await pick();
  } finally {
    try { await clearPicker(id); } finally { active = false; }
  }
}

let restoring: Promise<Intent | undefined> | undefined;
export function interruptedPicker() {
  if (Platform.OS !== 'android' || active) return Promise.resolve(undefined);
  // StrictMode or a second navigation effect must not consume Expo's one-shot result twice.
  restoring ??= exclusive(async () => {
    const intent = await read();
    if (!intent || active) return;
    if (intent.recovered) return intent;
    const result = await ImagePicker.getPendingResultAsync().catch(() => null);
    const uri = result && 'assets' in result ? result.assets?.[0]?.uri : undefined;
    const canceled = result && 'canceled' in result ? result.canceled : undefined;
    const recovered = { ...intent, recovered: true, uri, canceled };
    await AsyncStorage.setItem(key, JSON.stringify(recovered));
    return recovered;
  }).finally(() => { restoring = undefined; });
  return restoring;
}

export async function clearPicker(id: string) {
  await exclusive(async () => {
    const intent = await read();
    if (intent?.id !== id) return;
    await AsyncStorage.removeItem(key);
    if (intent.screen !== '/new-round') await SecureStore.deleteItemAsync(profileKey);
  });
}

export async function recoveredPhoto(id: string, owner: string, screen: Intent['screen'], draft?: string) {
  const intent = await read();
  if (intent?.id === id && intent.owner === owner && intent.screen === screen &&
      intent.draft === draft && intent.recovered) return withProfile(intent);
}
