import { requireNativeModule } from 'expo';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { MediaUploadInput, MediaUploadKind, MediaUploadStatus, MediaUploadTransfer, QueuedRoundInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { playHaptic } from '@/haptics';
import { beginDiagnostic, diagnosticEpoch } from '@/diagnostic-events';
import { deletePhotoFile, PhotoPreparationError, preparePhoto } from '@/prepare-photo';
import type { PhotoFrame } from '@/photo-framing';

export type PreparedUpload = {
  key: string;
  input: MediaUploadInput;
};

type AndroidTransfers = {
  enqueue(name: string, file: string, url: string, checksum: string, length: number, expiresAt: number, epoch: string | null): Promise<void>;
  takeCompletion(name: string, epoch: string): Promise<{ durationMs: number; status?: number } | null>;
  failed(name: string): Promise<boolean>;
  uploadedBytes?(name: string): Promise<number>;
  cancel(name: string): Promise<void>;
};

function androidTransfers() {
  return requireNativeModule<AndroidTransfers>('HowULikingPhotoTransfer');
}

const variants = ['DETAIL', 'THUMBNAIL'] as const;
type Variant = typeof variants[number];

function uploadFile(key: string, variant: Variant, kind: MediaUploadKind) {
  if (!/^[a-f0-9-]{36}$/i.test(key)) throw new Error('Invalid photo upload key.');
  return new File(kind === 'AVATAR' ? Paths.cache : Paths.document, `photo-upload-${key}-${variant}.jpg`);
}

async function describe(file: File) {
  const bytes = await file.bytes();
  const checksum = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  return { byteLength: bytes.byteLength, sha256: btoa(String.fromCharCode(...new Uint8Array(checksum))) };
}

export async function prepareUpload(uri: string, key: string, round?: QueuedRoundInput, frame?: PhotoFrame,
  overlays?: Parameters<typeof preparePhoto>[4]): Promise<PreparedUpload> {
  const kind = round ? 'ROUND' : 'AVATAR';
  const { file, thumbnail } = await preparePhoto(uri, kind, frame, undefined, overlays);
  try {
    const detail = await describe(file);
    const preview = thumbnail && await describe(thumbnail);
    await file.copy(uploadFile(key, 'DETAIL', kind));
    if (thumbnail) await thumbnail.copy(uploadFile(key, 'THUMBNAIL', kind));
    return { key, input: { kind, detail, thumbnail: preview, round } };
  } catch (failure) {
    discardUploadFiles(key, kind);
    throw failure;
  } finally {
    deletePhotoFile(file);
    deletePhotoFile(thumbnail);
  }
}

export async function prepareUploadFromFiles(detailUri: string, thumbnailUri: string, key: string, round: QueuedRoundInput): Promise<PreparedUpload> {
  const detail = new File(detailUri);
  const thumbnail = new File(thumbnailUri);
  if (!detail.exists || !thumbnail.exists) throw new PhotoPreparationError();
  try {
    const detailInfo = await describe(detail);
    const thumbnailInfo = await describe(thumbnail);
    await detail.copy(uploadFile(key, 'DETAIL', 'ROUND'));
    await thumbnail.copy(uploadFile(key, 'THUMBNAIL', 'ROUND'));
    return { key, input: { kind: 'ROUND', detail: detailInfo, thumbnail: thumbnailInfo, round } };
  } catch (failure) {
    discardUploadFiles(key);
    throw failure;
  }
}

export function discardUploadFiles(key: string, kind: MediaUploadKind = 'ROUND') {
  for (const variant of variants) deletePhotoFile(uploadFile(key, variant, kind));
}

function transferName(id: string, variant: Variant) {
  return `photo-upload-${id}-${variant}`;
}

const iosTransfers = new Map<string, { controller: AbortController; completion: Promise<void>; readonly bytesSent: number }>();
class TransientPhotoTransferError extends Error {}

// A reservation can start two variants and be reconciled several times.
const signalledUploads = new Set<string>();
function signalUpload(id: string) {
  if (signalledUploads.has(id)) return;
  if (signalledUploads.size >= 128) signalledUploads.delete(signalledUploads.values().next().value!);
  signalledUploads.add(id);
  playHaptic('upload');
}

async function transfer(job: MediaUploadStatus, key: string, target: MediaUploadTransfer, kind: MediaUploadKind, source?: File) {
  const name = transferName(job.id, target.variant);
  const existing = iosTransfers.get(name);
  if (existing) return existing.completion;
  const file = source ?? uploadFile(key, target.variant, kind);
  if (!file.exists) {
    if (kind === 'AVATAR') throw new PhotoPreparationError();
    throw new Error('The prepared photo is no longer on this device.');
  }
  if (Platform.OS === 'android') {
    await androidTransfers().enqueue(name, file.uri, target.url, target.headers['x-amz-checksum-sha256'],
      Number(target.headers['content-length']), job.uploadUntil.getTime(), diagnosticEpoch() ?? null);
    signalUpload(job.id);
    return;
  }
  const controller = new AbortController();
  let bytesSent = 0;
  const completion = putPhoto(file, target, job, controller.signal, bytes => { bytesSent = bytes; })
    .finally(() => iosTransfers.delete(name));
  signalUpload(job.id);
  iosTransfers.set(name, { controller, completion, get bytesSent() { return bytesSent; } });
  return completion;
}

async function putPhoto(file: File, target: MediaUploadTransfer, job: MediaUploadStatus, signal: AbortSignal,
    onBytes: (bytes: number) => void) {
  const diagnostic = beginDiagnostic('PHOTO_PUT');
  let status: number;
  try {
    const result = await file.createUploadTask(target.url, {
      httpMethod: 'PUT', headers: target.headers, sessionType: 'background', signal,
      onProgress: ({ bytesSent }) => onBytes(bytesSent),
    }).uploadAsync();
    status = result.status;
  } catch (failure) {
    if (signal.aborted) throw failure;
    diagnostic?.finish({ outcome: 'NETWORK_ERROR', traceId: job.reservationTraceId });
    throw new TransientPhotoTransferError('The photo transfer was interrupted.');
  }
  const ok = status >= 200 && status < 300;
  diagnostic?.finish({ outcome: ok ? 'SUCCESS' : 'HTTP_ERROR', status, traceId: job.reservationTraceId });
  if (status === 408 || status === 429 || (status >= 500 && status < 600)) {
    throw new TransientPhotoTransferError('The photo transfer was interrupted.');
  }
  if (!ok) throw new Error('The photo transfer failed.');
}

const retryDelays = [2_500, 5_000, 10_000];
type VariantAttempt = { count: number; retryAt?: number; failed?: boolean; complete?: boolean };

// One instance per reconciliation loop. Reopening the app or tapping Retry checks the same reservation.
export class RoundPhotoTransfers {
  private started = false;
  private attempts = new Map<Variant, VariantAttempt>();
  private staged = new Set<Variant>();

  async percentUploaded(id: string, input: MediaUploadInput) {
    const sizes = [input.detail?.byteLength ?? 0, input.thumbnail?.byteLength ?? 0];
    const total = sizes[0] + sizes[1];
    if (!total) return undefined;
    const sent = await Promise.all(variants.map(async (variant, index) => {
      const size = sizes[index];
      if (!size || this.staged.has(variant)) return size;
      const name = transferName(id, variant);
      const attempt = this.attempts.get(variant);
      const bytes = Platform.OS === 'android' ? await androidTransfers().uploadedBytes?.(name)
        : attempt?.complete ? size : iosTransfers.get(name)?.bytesSent ?? (attempt ? 0 : undefined);
      return bytes !== undefined && Number.isFinite(bytes) ? Math.min(size, Math.max(0, bytes)) : undefined;
    }));
    const [detail, thumbnail] = sent;
    if (detail === undefined || thumbnail === undefined) return undefined;
    return Math.floor((detail + thumbnail) * 100 / total);
  }

  needsReservation(job: MediaUploadStatus) {
    const now = Date.now();
    return job.status === 'UPLOADING' && now < job.uploadUntil.getTime()
      && (!this.started || [...this.attempts.values()].some(({ retryAt }) => retryAt !== undefined && now >= retryAt));
  }

  get failedVariants() {
    return [...this.attempts.keys()].filter((variant) => this.attempts.get(variant)?.failed);
  }

  sendMissing(job: MediaUploadStatus, key: string, files?: Readonly<Record<Variant, File>>) {
    this.started = true;
    const expiresAt = job.uploadUntil.getTime();
    if (job.status !== 'UPLOADING' || Date.now() >= expiresAt) return;
    const targets = job.transfers ?? [];
    this.staged = new Set(targets.length ? variants.filter(variant => targets.every(target => target.variant !== variant)) : []);
    // A lost PUT response can still leave the file staged. Only the refreshed reservation can tell.
    for (const variant of this.attempts.keys()) {
      if (!targets.some((target) => target.variant === variant)) this.attempts.delete(variant);
    }
    for (const target of targets) {
      const previous = this.attempts.get(target.variant);
      if (previous && (previous.retryAt === undefined || Date.now() < previous.retryAt)) continue;
      const attempt: VariantAttempt = { count: (previous?.count ?? 0) + 1 };
      this.attempts.set(target.variant, attempt);
      void transfer(job, key, target, 'ROUND', files?.[target.variant]).then(() => { attempt.complete = true; }).catch((failure) => {
        const retryAt = Date.now() + (retryDelays[attempt.count - 1] ?? Infinity);
        if (failure instanceof TransientPhotoTransferError && retryAt < expiresAt) {
          attempt.retryAt = retryAt;
        } else {
          attempt.failed = true;
        }
      });
    }
  }
}

export async function failedPhotoTransfers(job: MediaUploadStatus, hasThumbnail: boolean) {
  if (Platform.OS !== 'android') return [];
  const transfers = androidTransfers();
  const epoch = diagnosticEpoch();
  const states = await Promise.all((hasThumbnail ? variants : [variants[0]]).map(async (variant) => {
    const name = transferName(job.id, variant);
    const diagnostic = beginDiagnostic('PHOTO_PUT');
    if (diagnostic && epoch) {
      const result = await transfers.takeCompletion(name, epoch).catch(() => null);
      if (result) {
        const { status, durationMs } = result;
        const outcome = status === undefined ? 'NETWORK_ERROR' : status >= 200 && status < 300 ? 'SUCCESS' : 'HTTP_ERROR';
        diagnostic.finish({ outcome, status, durationMs, traceId: job.reservationTraceId });
      }
    }
    return job.status === 'UPLOADING' && await transfers.failed(name) ? variant : undefined;
  }));
  return states.filter((variant) => variant !== undefined);
}

export async function stopPhotoTransfer(id: string) {
  await Promise.all(variants.map(async (variant) => {
    const name = transferName(id, variant);
    if (Platform.OS === 'android') await androidTransfers().cancel(name);
    else iosTransfers.get(name)?.controller.abort();
  }));
}

export function uploadPending(job: MediaUploadStatus) {
  return job.status === 'UPLOADING' || job.status === 'PROCESSING';
}

const photoFailureMessages: Record<string, string> = {
  PHOTO_FLAGGED: 'Choose a different photo.',
  INVALID_PHOTO: 'Choose a different photo.',
  TEXT_FLAGGED: 'Edit the title or questions to focus on things and experiences.',
  RECIPIENT_REQUIRED: 'Choose at least one accepted friend.',
  TERMS_REQUIRED: 'Accept the current Terms of Use to send this round.',
  ROUND_INVITE_RATE_LIMIT: 'You reached the invitation limit. Your draft is saved. Try sending again later.',
  UPLOAD_EXPIRED: 'The upload expired. Try again using your saved photo.',
  ROUND_DEADLINE_PASSED: 'The closing time passed while sending. Choose a new time in your draft.',
};

export class PhotoProcessingError extends Error {
  readonly code?: string;
  constructor(code?: string) {
    super(photoFailureMessages[code ?? ''] ?? 'Couldn’t finish processing this photo. Try again.');
    this.code = code;
  }
}

// A photo-only ROUND reservation produces a private asset. Creating the round still requires Send.
export async function uploadDraftPhoto(key: string, detail: File, thumbnail: File, sessionId: string,
    signal: AbortSignal, onProgress: (stage: 'uploading' | 'checking', percent?: number) => void) {
  const active = () => !signal.aborted && isApiSessionCurrent(sessionId);
  const [detailInfo, thumbnailInfo] = await Promise.all([describe(detail), describe(thumbnail)]);
  if (!active()) return;
  const input: MediaUploadInput = { kind: 'ROUND', detail: detailInfo, thumbnail: thumbnailInfo };
  const files = { DETAIL: detail, THUMBNAIL: thumbnail };
  const transfers = new RoundPhotoTransfers();
  const reserve = () => api.reserveMediaUpload(key, input, sessionId);
  let job = await reserve();
  if (active() && job.status === 'UPLOADING') transfers.sendMissing(job, key, files);
  const deadline = Date.now() + 90_000;
  let previousStage: 'uploading' | 'checking' | undefined;
  let previousPercent: number | undefined;
  while (active() && uploadPending(job) && Date.now() < deadline) {
    const percent = job.status === 'UPLOADING'
      ? await transfers.percentUploaded(job.id, input).catch(() => undefined) : undefined;
    if (!active()) return;
    const stage = job.status === 'PROCESSING' || percent === 100 ? 'checking' : 'uploading';
    const currentPercent = stage === 'uploading' ? percent : undefined;
    if (stage !== previousStage || currentPercent !== previousPercent) onProgress(stage, currentPercent);
    previousStage = stage;
    previousPercent = currentPercent;
    await new Promise(resolve => setTimeout(resolve, 1_500));
    if (!active()) return;
    job = await api.mediaUpload(job.id, sessionId);
    if (!active()) return;
    if (job.status === 'UPLOADING' && (transfers.failedVariants.length || (await failedPhotoTransfers(job, true)).length)) {
      throw new Error('Photo upload interrupted.');
    }
    if (active() && transfers.needsReservation(job)) {
      job = await reserve();
      if (active()) transfers.sendMissing(job, key, files);
    }
  }
  if (!active()) return;
  if (job.status === 'SUCCEEDED' && job.assetId) return job.assetId;
  if (uploadPending(job)) {
    if (job.status === 'UPLOADING') await stopPhotoTransfer(job.id).catch(() => {});
    throw new Error('Couldn’t confirm the photo upload. Retry to check it.');
  }
  throw new PhotoProcessingError(job.errorCode ?? 'UPLOAD_FAILED');
}

export async function processAvatar(upload: PreparedUpload, sessionId: string) {
  let job = await api.reserveMediaUpload(upload.key, upload.input, sessionId);
  if (job.status === 'UPLOADING') {
    await Promise.all((job.transfers ?? []).map((target) => transfer(job, upload.key, target, 'AVATAR')));
  }
  const deadline = Date.now() + 60_000;
  while (uploadPending(job) && isApiSessionCurrent(sessionId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    job = await api.mediaUpload(job.id, sessionId);
    if ((await failedPhotoTransfers(job, false)).length) break;
  }
  if (job.status === 'SUCCEEDED' && job.assetId) return job.assetId;
  if (uploadPending(job)) throw new Error('The profile photo is still uploading. Save again to check its progress.');
  throw new PhotoProcessingError(job.errorCode);
}
