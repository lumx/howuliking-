import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import type { Question } from '@/api';

export type RoundDraft = {
  title: string;
  photoName?: string;
  photoUploadKey?: string;
  photoRejected?: boolean;
  assetId?: string;
  questions: Question[];
  friendIds: string[];
  groupIds: string[];
  step: 'moment' | 'questions' | 'send';
  idempotencyKey: string;
  publishPending?: boolean;
  appliedTemplateId?: string;
};

const pending = new Map<string, Promise<void>>();

function draftPhotoPrefix(accountId: string) {
  return 'round-' + accountId + '-';
}

function withDraft<T>(accountId: string, operation: (key: string) => Promise<T>) {
  const result = (pending.get(accountId) ?? Promise.resolve()).then(() => operation('hul-round-draft-' + accountId));
  const settled = result.then(() => {}, () => {});
  pending.set(accountId, settled);
  void settled.then(() => {
    if (pending.get(accountId) === settled) pending.delete(accountId);
  });
  return result;
}

export function draftPhoto(accountId: string, name?: string) {
  if (!name?.startsWith(draftPhotoPrefix(accountId)) || !/^[\w.-]+$/.test(name)) return;
  const cached = new File(Paths.cache, name);
  const legacy = new File(Paths.document, name);
  return cached.exists ? cached : legacy.exists ? legacy : undefined;
}

export async function copyDraftPhoto(accountId: string, uri: string, id: string) {
  const source = new File(uri);
  const extension = /^[.][a-z\d]+$/i.test(source.extension) ? source.extension : '';
  const photo = new File(Paths.cache, draftPhotoPrefix(accountId) + id + extension);
  try {
    await source.copy(photo);
    return photo;
  } catch (error) {
    deleteDraftPhoto(photo);
    throw error;
  }
}

export function deleteDraftPhoto(photo?: File) {
  try {
    if (photo?.exists) photo.delete();
  } catch { /* The OS can purge abandoned cache entries. */ }
}

export function readRoundDraft(accountId: string): Promise<RoundDraft | undefined> {
  return withDraft(accountId, async (key) => {
    const value = await AsyncStorage.getItem(key);
    if (!value) return undefined;
    const draft = JSON.parse(value) as RoundDraft;
    const photo = draftPhoto(accountId, draft.photoName);
    if (photo && draft.photoName) {
      const cached = new File(Paths.cache, draft.photoName);
      // Older drafts may have kept a photo under Documents.
      try {
        if (photo.uri !== cached.uri) await photo.move(cached);
      } catch { /* Keep the original file available for recovery. */ }
    }
    return draft;
  });
}

export function saveRoundDraft(accountId: string, draft: RoundDraft) {
  return withDraft(accountId, (key) => AsyncStorage.setItem(key, JSON.stringify(draft)));
}

export function clearRoundDraft(accountId: string) {
  return withDraft(accountId, async (key) => {
    await AsyncStorage.removeItem(key);
    const prefix = draftPhotoPrefix(accountId);
    for (const directory of [Paths.cache, Paths.document]) {
      for (const entry of directory.list()) {
        if (entry instanceof File && entry.name.startsWith(prefix)) deleteDraftPhoto(entry);
      }
    }
  });
}
