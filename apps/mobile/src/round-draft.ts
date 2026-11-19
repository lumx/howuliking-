import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';

export function roundDraftKey(accountId: string) {
  return 'hul-round-draft-' + accountId;
}

export function draftPhotoPrefix(accountId: string) {
  return 'round-' + accountId + '-';
}

export async function restoreDraftPhoto(accountId: string, name?: string) {
  if (!name?.startsWith(draftPhotoPrefix(accountId)) || !/^[\w.-]+$/.test(name)) return;
  const cached = new File(Paths.cache, name);
  const legacy = new File(Paths.document, name);
  if (legacy.exists) {
    if (cached.exists) legacy.delete();
    else await legacy.move(cached);
  }
}

export async function clearRoundDraft(accountId: string) {
  await AsyncStorage.removeItem(roundDraftKey(accountId));
  const prefix = draftPhotoPrefix(accountId);
  for (const directory of [Paths.cache, Paths.document]) {
    for (const entry of directory.list()) {
      if (entry instanceof File && entry.name.startsWith(prefix)) entry.delete();
    }
  }
}
