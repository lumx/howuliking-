import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import type { Question } from '@/api';
import { discardUploadFiles, stopPhotoTransfer } from '@/photo-uploads';

export const roundUploadStorageKey = (accountId: string) => `hul-pending-round-upload-${accountId}`;

export async function clearPendingRoundUpload(accountId: string) {
  const key = roundUploadStorageKey(accountId);
  const saved = await AsyncStorage.getItem(key);
  await AsyncStorage.removeItem(key);
  if (!saved) return;
  const pending = JSON.parse(saved);
  if (typeof pending?.id === 'string') await stopPhotoTransfer(pending.id).catch(() => {});
  if (typeof pending?.key === 'string') discardUploadFiles(pending.key);
}

export type RoundDraft = {
  title: string;
  photoName?: string;
  photoRejected?: boolean;
  textRejected?: boolean;
  assetId?: string;
  questions: Question[];
  friendIds: string[];
  groupIds: string[];
  step: 'moment' | 'questions' | 'send';
  idempotencyKey: string;
  publishPending?: boolean;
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
  const saved = new File(Paths.document, name);
  const cached = new File(Paths.cache, name);
  return saved.exists ? saved : cached.exists ? cached : undefined;
}

export async function copyDraftPhoto(accountId: string, uri: string, id: string) {
  const source = new File(uri);
  const extension = /^[.][a-z\d]+$/i.test(source.extension) ? source.extension : '';
  const photo = new File(Paths.document, draftPhotoPrefix(accountId) + id + extension);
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
  } catch { /* Draft metadata remains the source of truth. */ }
}

export function readRoundDraft(accountId: string): Promise<RoundDraft | undefined> {
  return withDraft(accountId, async (key) => {
    const value = await AsyncStorage.getItem(key);
    if (!value) return undefined;
    let draft: RoundDraft;
    try {
      draft = JSON.parse(value);
    } catch {
      return undefined;
    }
    if (!draft || typeof draft.title !== 'string' || typeof draft.idempotencyKey !== 'string'
      || !Array.isArray(draft.questions) || !draft.questions.every((question) =>
        question && typeof question.id === 'string' && typeof question.prompt === 'string')
      || !Array.isArray(draft.friendIds) || !draft.friendIds.every((id) => typeof id === 'string')
      || !Array.isArray(draft.groupIds) || !draft.groupIds.every((id) => typeof id === 'string')
      || !['moment', 'questions', 'send'].includes(draft.step)) return undefined;
    if (draft.photoName !== undefined && typeof draft.photoName !== 'string') return undefined;
    const photo = draftPhoto(accountId, draft.photoName);
    if (photo && draft.photoName) {
      const saved = new File(Paths.document, draft.photoName);
      try {
        if (photo.uri !== saved.uri) await photo.move(saved);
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
