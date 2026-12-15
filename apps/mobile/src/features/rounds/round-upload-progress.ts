import type { RoundDeliveryOutcome } from '@/features/rounds/round-delivery';
import type { RoundPhotoProgress } from '@/features/photos/photo-progress-bar';

export type RoundUploadProgress = {
  message: string;
  photoStage?: 'preparing' | 'uploading' | 'confirming' | 'checking';
  percentUploaded?: number;
  percentPrepared?: number;
  error?: string;
  code?: string;
  terminal?: boolean;
  cancelling?: boolean;
  retryScheduled?: boolean;
  recovery?: 'check-delivery' | 'resume-upload' | 'prepare';
  outcome?: RoundDeliveryOutcome;
};

export const uploadProgress = {
  preparing: { message: 'Preparing photo…', photoStage: 'preparing' as const, percentPrepared: 0 },
  transferring: { message: 'Uploading photo…', photoStage: 'uploading' as const },
  confirming: { message: 'Waiting for upload confirmation…', photoStage: 'confirming' as const },
  processing: { message: 'Checking photo before sharing…', photoStage: 'checking' as const },
  cancelling: { message: 'Cancelling send…', cancelling: true },
} satisfies Record<'preparing' | 'transferring' | 'confirming' | 'processing' | 'cancelling', RoundUploadProgress>;

export function roundPhotoProgress(progress?: RoundUploadProgress): RoundPhotoProgress | undefined {
  if (!progress?.photoStage) return;
  const { message: label, photoStage, percentPrepared, percentUploaded } = progress;
  if (photoStage === 'preparing') return { label, stage: 'preparing', percent: percentPrepared, ringPercent: (percentPrepared ?? 0) / 2 };
  if (photoStage === 'checking') return { label, stage: 'checking', ringPercent: 95 };
  return { label, stage: 'sending', percent: percentUploaded,
    ringPercent: photoStage === 'uploading' ? 50 + (percentUploaded ?? 0) * 0.45 : 95 };
}
