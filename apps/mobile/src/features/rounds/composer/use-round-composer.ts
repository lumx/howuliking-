import { useDraftPhoto } from './use-draft-photo';
import { useRoundDraft } from './use-round-draft';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { useProductAnalytics } from '@/product-analytics';
import { BackHandler, type TextInput } from 'react-native';
import { samePrompts, useTemplateSelection } from './use-template-selection';
import { useFocusEffect, useRouter } from 'expo-router';
import { useFooterLayout } from '@/design-system/ui';
import { type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { useAudience } from '@/features/rounds/recipient-picker';
import { useData, useSession } from '@/state';
import { type RoundDraft } from '@/features/rounds/round-draft';
import { type RoundDeliveryOutcome, type RoundDeliveryStage } from '@/features/rounds/round-delivery';
import { useRoundUpload } from '@/round-upload';
import { type RoundPhotoEditorHandle } from '@/features/rounds/round-photo-editor';

const noRecipients: string[] = [];
type SendError = { message: string; next: 'upload' | 'replace' | 'send'; outcome?: RoundDeliveryOutcome };

export function useRoundComposer(accountId: string) {
  const router = useRouter();
  const { publishDemoRound } = useData();
  const { sessionId, demoMode } = useSession();
  const background = useRoundUpload();
  const { record, currentGrant } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const {
    draft, getCurrentDraft, loadFailed, retryLoad, retrySave, saveFailed, setSaveFailed,
    saveEdits, commitDraft,
  } = useRoundDraft(accountId);
  const [choosingAudience, setChoosingAudience] = useState(false);
  const audienceFooterLayout = useFooterLayout({ minimumContentHeight: 300, scrollWithKeyboard: choosingAudience });
  const [showMomentErrors, setShowMomentErrors] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string>();
  const [showQuestionErrors, setShowQuestionErrors] = useState(false);
  const [reviewingFriends, setReviewingFriends] = useState(false);
  const editor = useRef<QuestionEditorFocus>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const pendingIds = draft?.publishPending ? draft.publishRecipientIds : undefined;
  const { audience, state: audienceState, issue: audienceIssue, remaining, retry: checkAudience } = useAudience(
    { friendIds: pendingIds ?? draft?.friendIds ?? noRecipients, groupIds: pendingIds ? noRecipients : draft?.groupIds ?? noRecipients }, undefined, choosingAudience);
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [sent, setSent] = useState(false);
  const [observedUpload, setObservedUpload] = useState(false);
  // A receipt already present on entry belongs to a previous send.
  if (background.pending && !observedUpload) setObservedUpload(true);
  const photoEditor = useRef<RoundPhotoEditorHandle>(null);
  const collapsePhoto = useCallback(() => photoEditor.current?.collapse(), []);
  const [photoGesturing, setPhotoGesturing] = useState(false);
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const draftLoaded = Boolean(draft);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.showReceipt);
  const revealDeadlineError = draft?.step === 'moment' && Boolean(deadlineError) && !backgroundBusy;
  useEffect(() => {
    if (!revealDeadlineError) return;
    const frame = requestAnimationFrame(() => editor.current?.revealFooter());
    return () => cancelAnimationFrame(frame);
  }, [revealDeadlineError]);

  const { pickPhoto, restoringPhoto, ...photo } = useDraftPhoto({
    accountId, backgroundBusy, publishingNow, finished, titleField,
    setSendError, draft, getCurrentDraft, commitDraft, saveEdits,
  });
  const { pickingPhoto, photoBusy } = photo;
  const editableDraft = useCallback(() => {
    const current = getCurrentDraft();
    if (!current || current.publishPending || restoringPhoto || publishingNow.current || pickingPhoto.current || finished.current) return;
    return current;
  }, [getCurrentDraft, pickingPhoto, restoringPhoto]);

  const update = useCallback((change: Partial<RoundDraft>) => {
    const current = editableDraft();
    if (!current) return;
    setSendError(undefined);
    const next = { ...current, ...change };
    const promptsChanged = !samePrompts(next.questions, current.questions);
    if (next.title !== current.title || promptsChanged) next.textRejected = false;
    if (promptsChanged || change.selectedTemplateId) delete next.untouchedStarter;
    if (promptsChanged && !('sourceEditionId' in change)) {
      next.sourceEditionId = undefined;
      next.measurementRevision = undefined;
    }
    void saveEdits(next, 'edit');
  }, [editableDraft, saveEdits]);

  const closeAudience = useCallback(() => {
    if (reviewingFriends) setReviewingFriends(false);
    else setChoosingAudience(false);
  }, [reviewingFriends]);

  useFocusEffect(useCallback(() => {
    if (!choosingAudience) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeAudience(); return true; });
    return () => sub.remove();
  }, [choosingAudience, closeAudience]));

  const selection = useTemplateSelection({
    accountId, editableDraft, update,
    enabled: draftLoaded && !backgroundBusy && !publishPending && !stage && !photoBusy,
  });
  const { templateId, templateUnresolved } = selection;

  return {
    router, selection, publishDemoRound, sessionId, demoMode, background, record,
    currentGrant, draft, choosingAudience, setChoosingAudience,
    audienceFooterLayout, showMomentErrors, setShowMomentErrors, deadlineError,
    setDeadlineError, showQuestionErrors, setShowQuestionErrors, reviewingFriends,
    setReviewingFriends, editor, titleField, audience, audienceState,
    audienceIssue, remaining, checkAudience, loadFailed, retryLoad, retrySave,
    saveFailed, setSaveFailed, stage, setStage, sendError, setSendError, sent, setSent, observedUpload,
    ...photo, photoEditor, collapsePhoto,
    pickPhoto: (camera: boolean, retryUri?: string) =>
      pickPhoto({ camera, retryUri, templateId: templateUnresolved ? templateId : undefined }),
    photoGesturing, setPhotoGesturing,
    getCurrentDraft, finished, publishingNow,
    returnFromQuestions, templateUnresolved,
    publishPending, saveEdits, commitDraft, update, closeAudience,
    accountId,
  };
}

export type ComposerState = ReturnType<typeof useRoundComposer>;
