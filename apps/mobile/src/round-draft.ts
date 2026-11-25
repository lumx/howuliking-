import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import type { QuestionDraft } from '@/question-draft';
import { discardUploadFiles, stopPhotoTransfer } from '@/photo-uploads';

export const roundUploadStorageKey = (accountId: string) => `hul-pending-round-upload-${accountId}`;

// Avatar preparations have no durable job. Older versions put them beside resumable round files.
export async function cleanInterruptedPhotoUploads() {
  const uploadName = /^photo-upload-([a-f0-9-]{36})-(DETAIL|THUMBNAIL)\.jpg$/i;
  for (const file of Paths.cache.list()) {
    if (file instanceof File && uploadName.test(file.name)) deleteDraftPhoto(file);
  }
  // Snapshot the files before reading the job index so a newly prepared round cannot be swept.
  const files = Paths.document.list().filter((entry): entry is File => entry instanceof File && uploadName.test(entry.name));
  if (!files.length) return;
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(roundUploadStorageKey('')));
  const pending = new Set<string>();
  for (const [, value] of keys.length ? await AsyncStorage.multiGet(keys) : []) {
    if (value === null) continue;
    const record = JSON.parse(value);
    if (typeof record?.key !== 'string' || !/^[a-f0-9-]{36}$/i.test(record.key)) return;
    pending.add(record.key.toLowerCase());
  }
  for (const file of files) {
    const key = uploadName.exec(file.name)![1].toLowerCase();
    if (!pending.has(key)) deleteDraftPhoto(file);
  }
}

export async function clearPendingRoundUpload(accountId: string) {
  const key = roundUploadStorageKey(accountId);
  const saved = await AsyncStorage.getItem(key);
  await AsyncStorage.removeItem(key);
  if (!saved) return;
  const pending = JSON.parse(saved);
  if (typeof pending?.id === 'string') await stopPhotoTransfer(pending.id).catch(() => {});
  if (typeof pending?.key === 'string') discardUploadFiles(pending.key);
}

export type RoundDraft = QuestionDraft & {
  title: string;
  photoName?: string;
  photoRejected?: boolean;
  textRejected?: boolean;
  assetId?: string;
  friendIds: string[];
  groupIds: string[];
  step: 'moment' | 'questions' | 'send';
  idempotencyKey: string;
  publishPending?: boolean;
  sourceEditionId?: string;
  templateOriginId?: string;
  selectedTemplateId?: string;
  measurementRevision?: string;
};

const pending = new Map<string, Promise<void>>();
const legacyDefaults = ['Overall', 'Creativity', 'Would try again'];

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
    if (draft.pendingPrompt !== undefined && typeof draft.pendingPrompt !== 'string') return undefined;
    // An older composer could save its prefilled questions just by opening the editor.
    if (!draft.title && !draft.photoName && !draft.assetId && !draft.pendingPrompt?.trim() &&
        !draft.friendIds.length && !draft.groupIds.length && !draft.publishPending && draft.step !== 'send' &&
        draft.questions.length === legacyDefaults.length && draft.questions.every(({ id, prompt }, index) =>
          id === `default-${index}` && prompt === legacyDefaults[index])) {
      draft.questions = [];
    }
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
