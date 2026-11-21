import { requireNativeModule } from 'expo';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { MediaUploadInput, MediaUploadKind, MediaUploadStatus, MediaUploadTransfer, QueuedRoundInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { beginDiagnostic, diagnosticEpoch } from '@/diagnostic-events';
import { deletePhotoFile, PhotoPreparationError, preparePhoto } from '@/prepare-photo';

export type PreparedUpload = {
  key: string;
  input: MediaUploadInput;
};

type AndroidTransfers = {
  enqueue(name: string, file: string, url: string, checksum: string, length: number, expiresAt: number, epoch: string | null): Promise<void>;
  takeCompletion(name: string, epoch: string): Promise<{ durationMs: number; status?: number } | null>;
  failed(name: string): Promise<boolean>;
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

export async function prepareUpload(uri: string, key: string, round?: QueuedRoundInput): Promise<PreparedUpload> {
  const kind = round ? 'ROUND' : 'AVATAR';
  const { file, thumbnail } = await preparePhoto(uri, kind);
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

export function discardUploadFiles(key: string, kind: MediaUploadKind = 'ROUND') {
  for (const variant of variants) deletePhotoFile(uploadFile(key, variant, kind));
}

function transferName(id: string, variant: Variant) {
  return `photo-upload-${id}-${variant}`;
}

const iosTransfers = new Map<string, AbortController>();

async function transfer(job: MediaUploadStatus, key: string, target: MediaUploadTransfer, kind: MediaUploadKind) {
  const file = uploadFile(key, target.variant, kind);
  if (!file.exists) {
    if (kind === 'AVATAR') throw new PhotoPreparationError();
    throw new Error('The prepared photo is no longer on this device.');
  }
  const name = transferName(job.id, target.variant);
  if (Platform.OS === 'android') {
    await androidTransfers().enqueue(name, file.uri, target.url, target.headers['x-amz-checksum-sha256'],
      Number(target.headers['content-length']), job.uploadUntil.getTime(), diagnosticEpoch() ?? null);
    return;
  }
  if (iosTransfers.has(name)) return;
  const controller = new AbortController();
  iosTransfers.set(name, controller);
  const diagnostic = beginDiagnostic('PHOTO_PUT');
  let hasResponse = false;
  try {
    const result = await file.createUploadTask(target.url, {
      httpMethod: 'PUT', headers: target.headers, sessionType: 'background', signal: controller.signal,
    }).uploadAsync();
    hasResponse = true;
    const ok = result.status >= 200 && result.status < 300;
    diagnostic?.finish({ outcome: ok ? 'SUCCESS' : 'HTTP_ERROR', status: result.status, traceId: job.reservationTraceId });
    if (!ok) throw new Error('The photo transfer failed.');
  } catch (failure) {
    if (!controller.signal.aborted && !hasResponse) {
      diagnostic?.finish({ outcome: 'NETWORK_ERROR', traceId: job.reservationTraceId });
    }
    throw failure;
  } finally {
    iosTransfers.delete(name);
  }
}

export async function transferPhoto(job: MediaUploadStatus, key: string, kind: MediaUploadKind = 'ROUND') {
  await Promise.all((job.transfers ?? []).map((target) => transfer(job, key, target, kind)));
}

export async function photoTransferFailed(job: MediaUploadStatus, hasThumbnail: boolean) {
  if (Platform.OS !== 'android') return false;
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
    return job.status === 'UPLOADING' && transfers.failed(name);
  }));
  return states.some(Boolean);
}

export async function stopPhotoTransfer(id: string) {
  await Promise.all(variants.map(async (variant) => {
    const name = transferName(id, variant);
    if (Platform.OS === 'android') await androidTransfers().cancel(name);
    else iosTransfers.get(name)?.abort();
  }));
}

export function uploadPending(job: MediaUploadStatus) {
  return job.status === 'UPLOADING' || job.status === 'PROCESSING';
}

export class PhotoProcessingError extends Error {
  constructor(readonly code?: string) {
    super(code === 'PHOTO_FLAGGED' || code === 'INVALID_PHOTO' ? 'Choose a different photo.'
      : code === 'TEXT_FLAGGED' ? 'Edit the title or questions to focus on things and experiences.'
        : code === 'RECIPIENT_REQUIRED' ? 'Choose at least one accepted friend.'
          : code === 'TERMS_REQUIRED' ? 'Accept the current Terms of Use to send this round.'
            : code === 'UPLOAD_EXPIRED' ? 'The upload expired. Try again using your saved photo.'
              : 'Couldn’t finish processing this photo. Try again.');
  }
}

export async function processAvatar(upload: PreparedUpload, sessionId: string) {
  let job = await api.reserveMediaUpload(upload.key, upload.input, sessionId);
  if (job.status === 'UPLOADING') await transferPhoto(job, upload.key, 'AVATAR');
  const deadline = Date.now() + 60_000;
  while (uploadPending(job) && isApiSessionCurrent(sessionId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    job = await api.mediaUpload(job.id, sessionId);
    if (await photoTransferFailed(job, false)) break;
  }
  if (job.status === 'SUCCEEDED' && job.assetId) return job.assetId;
  if (uploadPending(job)) throw new Error('The profile photo is still uploading. Save again to check its progress.');
  throw new PhotoProcessingError(job.errorCode);
}
