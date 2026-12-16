import type { SetStateAction } from 'react';
import type { SendReceipt, PendingRoundUpload } from './round-upload-journal';
import { uploadProgress, type RoundUploadProgress } from './round-upload-progress';

export type UploadViewState = {
  job?: PendingRoundUpload;
  progress?: RoundUploadProgress;
  receipt?: SendReceipt;
  showReceipt: boolean;
};

export type UploadProgressUpdate = SetStateAction<RoundUploadProgress | undefined>;

export type UploadViewAction =
  | { type: 'restore'; job?: PendingRoundUpload; receipt?: SendReceipt; recovered: boolean }
  | { type: 'start' | 'cancel'; job: PendingRoundUpload }
  | { type: 'finish'; sent?: SendReceipt }
  | { type: 'progress'; value: UploadProgressUpdate }
  | { type: 'remember'; receipt: SendReceipt }
  | { type: 'dismiss' | 'clear' };

export const initialUploadViewState: UploadViewState = { showReceipt: false };

export function reduceUploadView(state: UploadViewState, action: UploadViewAction): UploadViewState {
  switch (action.type) {
    case 'restore': return { job: action.job, receipt: action.receipt, showReceipt: action.recovered };
    case 'start': return { ...state, job: action.job, progress: uploadProgress.preparing, showReceipt: false };
    case 'cancel': return { ...state, job: action.job, progress: uploadProgress.cancelling };
    case 'finish': return action.sent ? { receipt: action.sent, showReceipt: true } : { ...state, job: undefined, progress: undefined };
    case 'progress': {
      const progress = typeof action.value === 'function' ? action.value(state.progress) : action.value;
      return progress === state.progress ? state : { ...state, progress };
    }
    case 'remember': return { ...state, receipt: action.receipt };
    case 'dismiss': return { ...state, showReceipt: false };
    case 'clear': return { ...state, receipt: undefined, showReceipt: false };
  }
}
