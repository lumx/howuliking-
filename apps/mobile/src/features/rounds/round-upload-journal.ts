import type { MediaUploadInput, QueuedRoundInput } from '@howuliking/api-client';
import type { PhotoFrame } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';

export type PendingRoundUpload = {
  key: string;
  photoName?: string;
  photoDetailName?: string;
  photoThumbnailName?: string;
  photoFrame?: PhotoFrame;
  photoOverlays?: PhotoOverlay[];
  round: QueuedRoundInput;
  prepared?: MediaUploadInput;
  id?: string;
  audienceReviewRequired?: boolean;
  cancelRequested?: boolean;
};

export type SendReceipt = { id: string; title: string };

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

export function readPendingRoundUpload(value: string): PendingRoundUpload | undefined {
  let pending: PendingRoundUpload;
  try { pending = JSON.parse(value); } catch { return; }
  const round = pending?.round;
  if (!round || typeof pending.key !== 'string' || !/^[a-f0-9-]{36}$/i.test(pending.key)
    || typeof round.publishKey !== 'string' || !round.publishKey || typeof round.title !== 'string'
    || !stringList(round.questions) || !stringList(round.recipients?.friendIds) || !stringList(round.recipients?.groupIds)
    || (pending.id !== undefined && (typeof pending.id !== 'string' || !pending.id || !pending.prepared))
    || (pending.cancelRequested !== undefined && typeof pending.cancelRequested !== 'boolean')
    || (pending.audienceReviewRequired !== undefined && typeof pending.audienceReviewRequired !== 'boolean')
    || [pending.photoName, pending.photoDetailName, pending.photoThumbnailName]
      .some(name => name !== undefined && typeof name !== 'string')) return;
  if (pending.prepared !== undefined && (pending.prepared?.kind !== 'ROUND'
    || pending.prepared.round?.publishKey !== round.publishKey || !pending.prepared.detail)) return;
  if (round.closesAt !== undefined) {
    if (typeof round.closesAt !== 'string' || !Number.isFinite(Date.parse(round.closesAt))) return;
    round.closesAt = new Date(round.closesAt);
    if (pending.prepared?.round) pending.prepared.round.closesAt = round.closesAt;
  }
  return pending;
}

export function readSendReceipt(value: string | null): SendReceipt | undefined {
  if (!value) return;
  let receipt;
  try { receipt = JSON.parse(value); } catch { return; }
  if (typeof receipt?.id === 'string' && receipt.id && typeof receipt.title === 'string') {
    return { id: receipt.id, title: receipt.title };
  }
}
