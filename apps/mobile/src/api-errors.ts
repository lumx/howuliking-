import { FetchError, ResponseError } from '@howuliking/api-client';
import { ApiSessionError, ApiTimeoutError } from './api-transport';

const messages: Record<string, string> = {
  AUDIENCE_LIMIT: 'There are too many recipients for this round. Check the audience and choose fewer friends.',
  BALLOT_ALREADY_SUBMITTED: 'Your ratings were already saved. Check the recorded ratings below.',
  BALLOT_UNAVAILABLE: 'You can no longer rate this round.',
  DATA_EXPORT_LIMIT: 'You’ve reached the download limit. Contact support if you need your data sooner.',
  DATA_EXPORT_TRANSFERS_BUSY: 'Downloads are busy. Try again in a few seconds.',
  BORROWED_COPY: 'Customize the saved copy before sharing it as your own template.',
  DESCRIPTION_REQUIRED: 'Add a short description to list your template.',
  IDEMPOTENCY_MISMATCH: 'This request was already used with different details.',
  IMAGE_TOO_LARGE: 'This photo is too large. Choose a smaller photo.',
  INCOMPLETE_BALLOT: 'Choose a rating for each question.',
  INVALID_PHOTO: 'This photo couldn’t be used. Choose a different photo.',
  INVALID_PROMPT: 'Add a title and a prompt for each question.',
  INVALID_STARS: 'Choose a rating from 1 to 5 stars.',
  INVALID_TAG: 'Choose up to three available tags.',
  INVITATION_UNAVAILABLE: 'This invitation is no longer available.',
  PHOTO_FLAGGED: 'This photo didn’t pass the safety checks. Choose a different photo.',
  TERMS_REQUIRED: 'Open Settings and privacy and accept the current Terms of Use to continue.',
  TERMS_VERSION_CHANGED: 'The Terms of Use have changed. Check for an app update and try again.',
  TEXT_FLAGGED: 'This wording didn’t pass the safety checks. Edit it and try again.',
  PHOTO_REUPLOAD_REQUIRED: 'Upload the photo again to complete its required checks.',
  PHOTO_CHECK_UNAVAILABLE: 'Photo checks are temporarily unavailable. Try again shortly.',
  PHOTO_STORAGE_UNAVAILABLE: 'Photo uploads are temporarily unavailable. Try again shortly.',
  PHOTO_UPLOAD_BUSY: 'Photo uploads are busy. Try again shortly.',
  PHOTO_NOT_FOUND: 'The saved photo expired. Choose your photo again or upload it again.',
  RECIPIENT_REQUIRED: 'Choose at least one friend who can still receive invites.',
  PROFILE_REQUIRED: 'Finish setting up your profile to continue.',
  REPORT_TARGET_UNAVAILABLE: 'This item is no longer available to report.',
  RATING_INELIGIBLE: 'Save another author’s listed template to rate it.',
  NEW_EDITION_REQUIRED: 'Save your changes as a new template.',
  TEMPLATE_MODERATION_REMOVED: 'This template was removed from sharing.',
  TEMPLATE_UNAVAILABLE: 'This template is no longer available.',
  ROUND_UNAVAILABLE: 'This round is no longer available.',
  ROUND_DEADLINE_PASSED: 'Choose a closing date and time in the future.',
  USERNAME_TAKEN: 'That username is taken. Choose a different one.',
  VOTING_ENDED: 'Voting has ended for this round.',
};

function retrySeconds(header: string | null) {
  if (!header) return undefined;
  const seconds = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

function waitTime(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  return seconds < 60 ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

export function accessDenialStatus(cause: unknown) {
  const failure = cause instanceof FetchError ? cause.cause : cause;
  if (failure instanceof ApiSessionError) return 401;
  if (failure instanceof ResponseError) {
    const status = failure.response.status;
    if (status === 401 || status === 403 || status === 404) return status;
  }
  return undefined;
}

export async function describeApiError(cause: unknown, fallback: string) {
  const failure = cause instanceof FetchError ? cause.cause : cause;
  if (!(failure instanceof ResponseError)) {
    const message = failure instanceof ApiTimeoutError ? 'The request took too long. Check your connection and try again.'
      : failure instanceof ApiSessionError ? 'Your session changed. Try again or sign in again.'
      : cause instanceof FetchError || failure instanceof TypeError ? 'Check your connection and try again.' : fallback;
    return { message, code: undefined, status: accessDenialStatus(failure), retryAfterSeconds: undefined };
  }

  const { response } = failure;
  const { status } = response;
  const problem: { code?: unknown } | null = await response.json().catch(() => null);
  const code = typeof problem?.code === 'string' ? problem.code : undefined;
  const knownMessage = code && Object.hasOwn(messages, code) ? messages[code] : undefined;
  const busy = status === 503 && code === 'API_BUSY';
  const wait = status === 429 || status === 503 ? retrySeconds(response.headers.get('Retry-After')) : undefined;
  const reference = status >= 500 ? response.headers.get('X-Request-Id') : null;
  const message = knownMessage ?? (
    status === 401 ? 'Try again. If your session expired, sign in again.'
    : status === 403 ? 'Your account doesn’t have access to this action.'
    : status === 429 ? (wait ? `Try again in ${waitTime(wait)}.` : 'Wait a moment before trying again.')
    : busy ? (wait ? `The app is busy. Try again in ${waitTime(wait)}.` : 'The app is busy. Try again shortly.')
    : status >= 500 ? 'The service is temporarily unavailable. Try again shortly.'
    : fallback
  );
  return { code, status, retryAfterSeconds: wait, message: reference ? `${message} Support reference ${reference}.` : message };
}

export { writeOutcomeUncertain } from './client-policy';
