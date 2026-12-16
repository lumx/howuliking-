import { File, Paths } from 'expo-file-system';
import type { QuestionDraft } from '@/features/rounds/question-draft';
import { discardUploadFiles, stopPhotoTransfer } from '@/photo-uploads';
import { encryptedStorage } from '@/secure-local-storage';
import { isPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { isPhotoInk } from '@/photo-ink';
import { isPhotoOverlay, maxPhotoOverlays, type PhotoOverlay } from '@/photo-overlays';
import { isVotingDurationMinutes } from '@/features/rounds/round-deadline';

export const roundReceiptStorageKey = (accountId: string) => `hul-round-send-receipt-${accountId}`;

export const roundUploadStorageKey = (accountId: string) => `hul-pending-round-upload-${accountId}`;

// Avatar preparations have no durable job. Older versions put them beside resumable round files.
export async function cleanInterruptedPhotoUploads() {
  const uploadName = /^photo-upload-([a-f0-9-]{36})-(DETAIL|THUMBNAIL)\.jpg$/i;
  // Source and derivative names are generated locally. A killed editor may leave either behind.
  const draftName = /^round-.+-(?:prepared-[a-f0-9-]{36}-(?:detail|thumbnail)\.jpg|[a-f0-9-]{36}(?:\.[a-z0-9]+)?)$/i;
  for (const file of Paths.cache.list()) {
    if (file instanceof File && uploadName.test(file.name)) deleteDraftPhoto(file);
  }
  // Snapshot the files before reading the job index so a newly prepared round cannot be swept.
  const files = Paths.document.list().filter((entry): entry is File => entry instanceof File && (uploadName.test(entry.name) || draftName.test(entry.name)));
  if (!files.length) return;
  const keys = (await encryptedStorage.getAllKeys()).filter((key) => key.startsWith(roundUploadStorageKey('')) || key.startsWith('hul-round-draft-'));
  const pending = new Set<string>();
  const referenced = new Set<string>();
  for (const [storageKey, value] of keys.length ? await encryptedStorage.multiGet(keys) : []) {
    if (value === null) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(value);
    } catch {
      // Keep every candidate file when a durable record cannot be decoded.
      return;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) return;
    if (['photoName', 'photoDetailName', 'photoThumbnailName'].some(field =>
      record[field] !== undefined && typeof record[field] !== 'string')) return;
    if (storageKey.startsWith(roundUploadStorageKey(''))
      && (typeof record?.key !== 'string' || !/^[a-f0-9-]{36}$/i.test(record.key))) return;
    if (typeof record?.key === 'string' && /^[a-f0-9-]{36}$/i.test(record.key)) pending.add(record.key.toLowerCase());
    for (const name of [record?.photoName, record?.photoDetailName, record?.photoThumbnailName]) {
      if (typeof name === 'string') referenced.add(name);
    }
  }
  for (const file of files) {
    const upload = uploadName.exec(file.name);
    if (upload ? !pending.has(upload[1].toLowerCase()) : !referenced.has(file.name)) deleteDraftPhoto(file);
  }
}

export async function clearPendingRoundUpload(accountId: string) {
  const key = roundUploadStorageKey(accountId);
  const saved = await encryptedStorage.getItem(key);
  await encryptedStorage.removeItem(key);
  if (!saved) return;
  let pending;
  try { pending = JSON.parse(saved); } catch { return; }
  if (typeof pending?.id === 'string') await stopPhotoTransfer(pending.id).catch(() => {});
  if (typeof pending?.key === 'string' && /^[a-f0-9-]{36}$/i.test(pending.key)) discardUploadFiles(pending.key);
}

export type RoundDraft = QuestionDraft & {
  title: string;
  untouchedStarter?: boolean;
  closesAt?: string;
  votingDurationMinutes?: number;
  photoName?: string;
  photoDetailName?: string;
  photoThumbnailName?: string;
  photoFrame?: PhotoFrame;
  photoOverlays?: PhotoOverlay[];
  photoRejected?: boolean;
  textRejected?: boolean;
  assetId?: string;
  friendIds: string[];
  groupIds: string[];
  step: 'moment' | 'questions' | 'send';
  idempotencyKey: string;
  publishPending?: boolean;
  publishRecipientIds?: string[];
  audienceReviewRequired?: boolean;
  sourceEditionId?: string;
  templateOriginId?: string;
  selectedTemplateId?: string;
  measurementRevision?: string;
};

const pending = new Map<string, Promise<void>>();
const queuedEdits = new Map<string, { draft: RoundDraft; saved: Promise<void> }>();
const legacyDefaults = ['Overall', 'Creativity', 'Would try again'];

function draftPhotoPrefix(accountId: string) {
  return 'round-' + accountId + '-';
}

function withDraft<T>(accountId: string, operation: (key: string) => Promise<T>) {
  // Reads, explicit commits and clears must never be overtaken by a later edit.
  queuedEdits.delete(accountId);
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
    const value = await encryptedStorage.getItem(key);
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
    if (draft.closesAt !== undefined && (typeof draft.closesAt !== 'string' || !Number.isFinite(Date.parse(draft.closesAt)))) {
      delete draft.closesAt;
    }
    if (draft.closesAt || !isVotingDurationMinutes(draft.votingDurationMinutes)) delete draft.votingDurationMinutes;
    if (draft.photoDetailName !== undefined && typeof draft.photoDetailName !== 'string') return undefined;
    if (draft.photoThumbnailName !== undefined && typeof draft.photoThumbnailName !== 'string') return undefined;
    if (draft.photoFrame !== undefined && !isPhotoFrame(draft.photoFrame)) return undefined;
    if (draft.photoFrame?.ink !== undefined && !isPhotoInk(draft.photoFrame.ink)) delete draft.photoFrame.ink;
    if (draft.photoOverlays !== undefined && (!Array.isArray(draft.photoOverlays)
      || draft.photoOverlays.length > maxPhotoOverlays || !draft.photoOverlays.every(isPhotoOverlay))) {
      delete draft.photoOverlays;
    }
    if (draft.publishRecipientIds !== undefined && (!Array.isArray(draft.publishRecipientIds)
      || !draft.publishRecipientIds.every((id) => typeof id === 'string'))) return undefined;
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

export function saveRoundDraft(accountId: string, draft: RoundDraft, mode: 'edit' | 'commit' = 'commit') {
  if (mode === 'commit') return withDraft(accountId, key => encryptedStorage.setItem(key, JSON.stringify(draft)));

  // Replace only work that hasn't started. There is no timer or extra delay on the first write.
  const queued = queuedEdits.get(accountId);
  if (queued && queued.draft.idempotencyKey === draft.idempotencyKey) {
    queued.draft = draft;
    return queued.saved;
  }
  const edit = { draft, saved: withDraft(accountId, async key => {
    if (queuedEdits.get(accountId) === edit) queuedEdits.delete(accountId);
    await encryptedStorage.setItem(key, JSON.stringify(edit.draft));
  }) };
  queuedEdits.set(accountId, edit);
  return edit.saved;
}

export function clearRoundDraft(accountId: string) {
  return withDraft(accountId, async (key) => {
    await encryptedStorage.removeItem(key);
    const prefix = draftPhotoPrefix(accountId);
    for (const directory of [Paths.cache, Paths.document]) {
      for (const entry of directory.list()) {
        if (entry instanceof File && entry.name.startsWith(prefix)) deleteDraftPhoto(entry);
      }
    }
  });
}
