import { pendingQuestionError, questionDraftError } from '@/features/rounds/question-draft';
import { draftPhoto, type RoundDraft } from '@/features/rounds/round-draft';
import { centeredPhotoFrame } from '@/photo-framing';
import { deadlineIssue } from '@/features/rounds/round-deadline';
import { type ComposerState } from './use-round-composer';

export function reviewDraft(draft: RoundDraft, state: ComposerState) {
  const { accountId, preparingPhoto, unsavedPhoto, stage, photoBusy, sendError, audience } = state;
  const { title, photoName, photoDetailName, questions, friendIds, groupIds, step } = draft;
  const source = draftPhoto(accountId, photoName);
  const sourcePhoto = source && { uri: source.uri, frame: draft.photoFrame ?? centeredPhotoFrame('legacy'), overlays: draft.photoOverlays };
  const detail = draftPhoto(accountId, photoDetailName);
  const thumb = draftPhoto(accountId, draft.photoThumbnailName);
  const image = detail ? { uri: detail.uri } : sourcePhoto;
  const displayedPhoto = preparingPhoto && unsavedPhoto ? { uri: unsavedPhoto } : image;
  const displayedThumb = preparingPhoto && unsavedPhoto ? { uri: unsavedPhoto }
    : thumb ? { uri: thumb.uri } : sourcePhoto ?? image;
  const canSendPhoto = Boolean(draft.assetId || sourcePhoto || (detail && thumb));
  const questionIssue = questionDraftError(draft);
  const pendingIssue = pendingQuestionError(draft);
  const missingSavedPhoto = Boolean(photoName && !canSendPhoto);
  const photoIssue = draft.photoRejected ? 'Choose a different photo.' : missingSavedPhoto ? 'Choose your photo again to continue.'
    : canSendPhoto ? undefined : 'Choose or take a photo.';
  const titleIssue = title.trim() ? undefined : 'Add a title to continue.';
  const closingIssue = draft.publishPending ? undefined : deadlineIssue(draft.closesAt);
  const momentIssue = photoIssue ?? titleIssue ?? closingIssue;
  const canPreview = !momentIssue;
  const busy = stage !== undefined || photoBusy;
  const replacePhoto = !draft.publishPending && (draft.photoRejected || sendError?.next === 'replace' || !canSendPhoto);
  const retryUpload = sendError?.next === 'upload';
  const hasRecipients = Boolean(audience?.length);

  return {
    title, questions, friendIds, groupIds, step, sourcePhoto, detail, thumb, image,
    displayedPhoto, displayedThumb, questionIssue, pendingIssue, missingSavedPhoto,
    photoIssue, titleIssue, closingIssue, momentIssue, canPreview, busy, replacePhoto,
    retryUpload, hasRecipients,
  };
}

export type DraftReview = ReturnType<typeof reviewDraft>;
