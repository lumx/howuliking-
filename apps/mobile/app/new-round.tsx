import { type ComponentRef, type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from 'react';
import { useProductAnalytics } from '@/product-analytics';
import { AccessibilityInfo, BackHandler, Image, Keyboard, Linking, Text, type TextInput, View } from 'react-native';
import Animated, { Easing, Keyframe, ReduceMotion } from 'react-native-reanimated';
import { ResponseError, VotingApi, type Round } from '@howuliking/api-client';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { clearPicker, pickForEditor, recoveredPhoto } from '@/picker-recovery';
import { phoneTemplate } from '@/phone-templates';
import { useFocusEffect, Redirect, useRouter, useLocalSearchParams } from 'expo-router';
import { ActionFooter, Button, ButtonRow, Divider, ErrorState, FieldError, Header, KeyboardLayout, Notice, Screen, ScreenHeader, ScrollScreen, SectionHeading, TextField, useFooterLayout } from '@/components/ui';
import { AccountLoadingScreen } from '@/components/account-loading-screen';
import { Bulletin, GalleryBack, Sticker } from '@/components/gallery-art';
import { DoneButton, exitScreen } from '@/components/done-button';
import { Dialog } from '@/components/dialog';
import { api, apiBaseUrl, createApiConfiguration, isApiSessionCurrent, newIdempotencyKey, type Question, type Template } from '@/api';
import { describeApiError } from '@/api-errors';
import { QuestionEditor, type QuestionEditorFocus } from '@/components/question-editor';
import { appendPendingQuestion, pendingQuestionError, questionDraftError } from '@/question-draft';
import { templateRow } from '@/use-directory';
import { AudienceCount, RecipientPicker, useAudience } from '@/components/recipient-picker';
import { RoundSendFooter } from '@/components/round-send-footer';
import { bannerFills, themedStyles, radius, roundPhotoAspectRatio, spacing, typography } from '@/theme';
import { useData, useSession } from '@/state';
import { clearRoundDraft, copyDraftPhoto, deleteDraftPhoto, draftPhoto, readRoundDraft, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { audienceChanged, deliveryOutcome, deliveryUnconfirmed, recipientsForRoundSend, requiresAudienceReview, sendRoundDraft, type RoundDeliveryOutcome, type RoundDeliveryStage } from '@/round-delivery';
import { testIds } from '@/test-ids';
import { roundPhotoProgress, useRoundUpload } from '@/round-upload';
import { centeredPhotoFrame, frameRectangles, photoSizeAfterRotation, type PhotoFrame } from '@/photo-framing';
import { CropPreview, usePhotoSize } from '@/components/photo-framing-editor';
import { RoundPhotoEditor, type RoundPhotoEditorHandle } from '@/components/round-photo-editor';
import { PhotoProgressBar, PhotoProgressSummary, RoundProgressRing, type PhotoProgress, type RoundPhotoProgress } from '@/components/photo-progress-bar';
import { RoundDeadlineField } from '@/components/round-deadline-field';
import { deadlineIssue, deadlineLabel, deadlinePassedMessage } from '@/round-deadline';
import type { PhotoOverlay } from '@/photo-overlays';

const noRecipients: string[] = [];
type SendError = { message: string; next: 'upload' | 'replace' | 'send'; outcome?: RoundDeliveryOutcome };
type PhotoError = { message: string; next?: 'retry' | 'settings' };
type FramedPhoto = { uri: string; frame?: PhotoFrame; overlays?: PhotoOverlay[] };
type TemplateRequest = { id: string; revision: number; status: 'resolved' | 'error' };
const rejectedTextMessage = 'Edit the title or questions. Avoid threats, abuse and ranking people by their looks.';
const sentStar = new Keyframe({
  0: { transform: [{ scale: 0.9 }, { rotate: '-6deg' }] },
  100: { transform: [{ scale: 1 }, { rotate: '0deg' }], easing: Easing.out(Easing.ease) },
}).duration(220).reduceMotion(ReduceMotion.System);

function samePrompts(left: Question[], right: Question[]) {
  return left.length === right.length && left.every(({ prompt }, index) => prompt === right[index].prompt);
}

function blankDraft(): RoundDraft {
  return {
    title: '', questions: [{ id: randomUUID(), prompt: 'Overall', position: 0 }], untouchedStarter: true,
    friendIds: [], groupIds: [], step: 'moment',
    idempotencyKey: newIdempotencyKey(),
  };
}

export default function NewRound() {
  const { user, loading, sessionError } = useSession();
  if (loading) return <AccountLoadingScreen />;
  if (sessionError) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/new-round' } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  return <RoundComposer key={user.id} accountId={user.id} />;
}

function RoundComposer({ accountId }: { accountId: string }) {
  const router = useRouter();
  const styles = useStyles();
  const { templateId, selection, resumePicker } = useLocalSearchParams<{ templateId?: string; selection?: string; resumePicker?: string }>();
  const selectedKey = selection ?? templateId;
  const { templates: demoTemplates, publishDemoRound } = useData();
  const { sessionId, demoMode } = useSession();
  const background = useRoundUpload();
  const { record, currentGrant } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const [draft, setDraft] = useState<RoundDraft>();
  const fromComposer = useRef(false);
  const [choosingAudience, setChoosingAudience] = useState(false);
  const audienceFooterLayout = useFooterLayout({ minimumContentHeight: 300, scrollWithKeyboard: choosingAudience });
  const [showMomentErrors, setShowMomentErrors] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string>();
  const [showQuestionErrors, setShowQuestionErrors] = useState(false);
  const [showAudienceError, setShowAudienceError] = useState(false);
  const editor = useRef<QuestionEditorFocus>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const captionField = useRef<ComponentRef<typeof TextInput>>(null);
  const { audience, state: audienceState, issue: audienceIssue, remaining, retry: checkAudience } = useAudience(
    { friendIds: draft?.friendIds ?? noRecipients, groupIds: draft?.groupIds ?? noRecipients }, undefined, choosingAudience);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [directReceipt, setDirectReceipt] = useState<Pick<Round, 'id' | 'title'> & { demoInvited?: number }>();
  const [photoError, setPhotoError] = useState<PhotoError>();
  const [unsavedPhoto, setUnsavedPhoto] = useState<string>();
  const photoEditor = useRef<RoundPhotoEditorHandle>(null);
  const collapsePhoto = useCallback(() => photoEditor.current?.collapse(), []);
  const [photoGesturing, setPhotoGesturing] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [choosingPhoto, setChoosingPhoto] = useState(false);
  const [handledPicker, setHandledPicker] = useState<string>();
  const [dialog, setDialog] = useState<Template>();
  const [templateRequest, setTemplateRequest] = useState<TemplateRequest>();
  const [templateRevision, setTemplateRevision] = useState(0);

  const currentDraft = useRef<RoundDraft>(undefined);
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const pickingPhoto = useRef(false);
  const editorVisit = useRef<object>(undefined);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const restoringPhoto = Boolean(resumePicker && sessionId && resumePicker !== handledPicker);
  const photoBusy = choosingPhoto || restoringPhoto || preparingPhoto;
  const templateSettled = templateRequest?.id === selectedKey && templateRequest?.revision === templateRevision;
  const templateUnresolved = Boolean(templateId && (!templateSettled || templateRequest?.status === 'error'));
  const draftLoaded = Boolean(draft);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.showReceipt);
  const revealDeadlineError = draft?.step === 'moment' && Boolean(deadlineError) && !backgroundBusy;
  const saveEdits = useCallback((next: RoundDraft) =>
    saveRoundDraft(accountId, next).then(() => setSaveFailed(false), () => setSaveFailed(true)),
  [accountId]);

  useEffect(() => {
    if (!revealDeadlineError) return;
    const frame = requestAnimationFrame(() => editor.current?.revealFooter());
    return () => cancelAnimationFrame(frame);
  }, [revealDeadlineError]);

  useFocusEffect(useCallback(() => {
    editorVisit.current = {};
    return () => { editorVisit.current = undefined; };
  }, []));

  useEffect(() => {
    let active = true;
    void readRoundDraft(accountId).then((saved) => {
      if (!active) return;
      const next = saved ?? blankDraft();
      currentDraft.current = next;
      setDraft(next);
    }).catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [accountId, loadAttempt]);

  const showDraft = useCallback((next: RoundDraft) => {
    currentDraft.current = next;
    setDraft(next);
  }, []);

  const commitDraft = useCallback(async (next: RoundDraft) => {
    await saveRoundDraft(accountId, next);
    showDraft(next);
    setSaveFailed(false);
  }, [accountId, showDraft]);

  const update = useCallback((change: Partial<RoundDraft>) => {
    const current = currentDraft.current;
    if (!current || current.publishPending || restoringPhoto || publishingNow.current || pickingPhoto.current || finished.current) return;
    setSendError(undefined);
    const next = { ...current, ...change };
    const promptsChanged = !samePrompts(next.questions, current.questions);
    if (next.title !== current.title || promptsChanged) next.textRejected = false;
    if (promptsChanged || change.selectedTemplateId) delete next.untouchedStarter;
    if (promptsChanged && !('sourceEditionId' in change)) {
      next.sourceEditionId = undefined;
      next.measurementRevision = undefined;
    }
    showDraft(next);
    void saveEdits(next);
  }, [restoringPhoto, saveEdits, showDraft]);

  const closeAudience = useCallback(() => {
    if (fromComposer.current) update({ step: 'moment' });
    setChoosingAudience(false);
  }, [update]);

  useFocusEffect(useCallback(() => {
    if (!choosingAudience) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeAudience(); return true; });
    return () => sub.remove();
  }, [choosingAudience, closeAudience]));

  const chooseTemplate = useCallback((template: Template) => {
    const current = currentDraft.current;
    if (!current || current.publishPending || publishingNow.current || pickingPhoto.current || finished.current) return;
    const sourceEditionId = template.borrowed ? template.sourceId : template.listed ? template.id : undefined;
    if (!current.pendingPrompt?.trim() && samePrompts(current.questions, template.questions)) {
      update({ sourceEditionId, templateOriginId: sourceEditionId, selectedTemplateId: template.id });
      setDialog(undefined);
    } else if ((!current.untouchedStarter && current.questions.length) || current.pendingPrompt?.trim()) {
      setDialog(template);
    } else {
      record('TEMPLATE_APPLIED');
      update({ questions: template.questions, sourceEditionId, templateOriginId: sourceEditionId, selectedTemplateId: template.id });
      setDialog(undefined);
    }
  }, [record, update]);

  useEffect(() => {
    if (!templateId || !draftLoaded || backgroundBusy || publishPending || stage || photoBusy || templateSettled || finished.current) return;
    if (!demoMode && !sessionId) return;
    const id = templateId;
    const request = new AbortController();
    async function resolveTemplate() {
      try {
        const template = id.startsWith('phone-') ? phoneTemplate(accountId, id) : demoMode ? demoTemplates.find(item => item.id === id)
          : templateRow(await api.clients(sessionId!).templates.getTemplate({ id }, { signal: request.signal }));
        if (request.signal.aborted || pickingPhoto.current || (!demoMode && sessionId && !isApiSessionCurrent(sessionId))) return;
        if (!template || template.id !== id) throw new Error('Template unavailable');
        chooseTemplate(template);
        setTemplateRequest({ id: selectedKey ?? id, revision: templateRevision, status: 'resolved' });
      } catch {
        if (!request.signal.aborted) setTemplateRequest({ id: selectedKey ?? id, revision: templateRevision, status: 'error' });
      }
    }
    void resolveTemplate();
    return () => request.abort();
  }, [backgroundBusy, chooseTemplate, draftLoaded, photoBusy, publishPending, stage, templateId, templateRevision,
    templateSettled, selectedKey, sessionId, demoMode, demoTemplates, accountId]);

  const isPhotoSessionCurrent = useCallback(
    () => demoMode || !sessionId || isApiSessionCurrent(sessionId),
    [demoMode, sessionId],
  );

  const updatePhotoEdits = useCallback((frame: PhotoFrame, overlays: PhotoOverlay[]) => {
    const current = currentDraft.current;
    if (!current || !current.photoName || current.publishPending || publishingNow.current || pickingPhoto.current
      || finished.current || !isPhotoSessionCurrent()) return;
    const next = { ...current, photoFrame: frame, photoOverlays: overlays.length ? overlays : undefined,
      photoDetailName: undefined, photoThumbnailName: undefined, assetId: undefined, photoRejected: false };
    showDraft(next);
    setSendError(undefined);
    void saveRoundDraft(accountId, next).then(() => {
      setSaveFailed(false);
      deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
    }, () => setSaveFailed(true));
  }, [accountId, isPhotoSessionCurrent, showDraft]);

  const pickPhoto = useCallback(async (camera: boolean, retryUri?: string, restoreId?: string) => {
    const current = currentDraft.current;
    const visit = editorVisit.current;
    if (!current || backgroundBusy || pickingPhoto.current || publishingNow.current || finished.current ||
        !visit || (restoringPhoto && !restoreId) || (current.publishPending && !restoreId)) return;
    pickingPhoto.current = true;
    setChoosingPhoto(true);
    const stillEditing = () => editorVisit.current === visit && isPhotoSessionCurrent();
    const canSave = () => {
      const latest = currentDraft.current;
      return stillEditing() && latest === current && !finished.current;
    };
    let selected = retryUri;
    try {
      if (restoreId) {
        const intent = await recoveredPhoto(restoreId, accountId, '/new-round', current.idempotencyKey);
        if (!canSave() || !intent || current.publishPending) return;
        selected = intent.uri;
        if (!selected) {
          if (!intent.canceled) setPhotoError({ message: 'Photo selection was interrupted. Choose your photo again.' });
          return;
        }
      } else if (!selected) {
        if (camera) {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!canSave()) return;
          if (!permission.granted) {
            setPhotoError(permission.canAskAgain
              ? { message: 'Camera access is off. Try taking a photo again or choose one from your library.' }
              : { message: 'Camera access is off. Enable it in Settings or choose a photo from your library.', next: 'settings' });
            return;
          }
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
        await saveRoundDraft(accountId, current);
        if (!canSave()) return;
        const result = await pickForEditor(accountId, {
          screen: '/new-round', draft: current.idempotencyKey, templateId: templateUnresolved ? templateId : undefined,
        },
          () => camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
        if (!canSave() || result.canceled) return;
        selected = result.assets[0].uri;
      }
      setPreparingPhoto(true);
      setUnsavedPhoto(selected);
      const photo = await copyDraftPhoto(accountId, selected, randomUUID());
      try {
        const size = await Image.getSize(photo.uri).catch(() => undefined);
        if (!canSave() || !size || !(size.width > 0 && size.height > 0)) {
          deleteDraftPhoto(photo);
          if (canSave()) {
            setUnsavedPhoto(undefined);
            setPhotoError({ message: 'Couldn’t open this photo. Choose a different photo.' });
          }
          return;
        }
        await commitDraft({ ...current, step: 'moment', photoName: photo.name, photoDetailName: undefined,
          photoThumbnailName: undefined, photoFrame: centeredPhotoFrame(randomUUID(), 'wide'), photoOverlays: undefined,
          assetId: undefined, photoRejected: false });
        deleteDraftPhoto(draftPhoto(accountId, current.photoName));
        deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
        deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
      } catch (cause) {
        deleteDraftPhoto(photo);
        throw cause;
      }
      if (!current.title && !current.photoName && !restoreId && current.step === 'moment') {
        requestAnimationFrame(() => { if (stillEditing()) titleField.current?.focus(); });
      }
      setUnsavedPhoto(undefined);
      setSendError(undefined);
      setPhotoError(undefined);
    } catch {
      if (stillEditing()) setPhotoError(selected
        ? { message: 'Couldn’t save the selected photo. Try saving it again or choose another photo.', next: 'retry' }
        : { message: restoreId ? 'Couldn’t restore your photo. Choose it again.' : camera
          ? 'Couldn’t open the camera. Try again or choose a photo.' : 'Couldn’t open the photo library. Try again.' });
    } finally {
      if (restoreId) {
        setHandledPicker(restoreId);
        if (stillEditing()) void clearPicker(restoreId).catch(() => {});
      }
      pickingPhoto.current = false;
      setChoosingPhoto(false);
      setPreparingPhoto(false);
    }
  }, [accountId, backgroundBusy, commitDraft, restoringPhoto, isPhotoSessionCurrent, templateId, templateUnresolved]);

  useFocusEffect(useCallback(() => {
    if (!restoringPhoto || !resumePicker || !draftLoaded || backgroundBusy) return;
    let current = true;
    void Promise.resolve().then(() => { if (current) return pickPhoto(false, undefined, resumePicker); });
    return () => { current = false; };
  }, [restoringPhoto, resumePicker, draftLoaded, backgroundBusy, pickPhoto]));

  if (!draft || background.loading) {
    return (
      <ScrollScreen accent="newRound" mainAccent>
        <Header mainBanner banner="newRound" title="New round" right={<DoneButton label="Close" />} />
        {background.loading && background.progress?.error ? <ErrorState message={background.progress.error}
          action={{ label: 'Retry loading upload', onPress: background.retry }} />
          : loadFailed ? <ErrorState message="Couldn’t open the saved draft."
          action={{ label: 'Retry loading draft', onPress: () => {
            setLoadFailed(false);
            setLoadAttempt((previous) => previous + 1);
          } }} /> : <Text accessibilityLiveRegion="polite" style={styles.note}>Loading draft…</Text>}
      </ScrollScreen>
    );
  }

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
  const titleIssue = title.trim() ? undefined : 'Enter a round title.';
  const closingIssue = draft.publishPending ? undefined : deadlineIssue(draft.closesAt);
  const momentIssue = photoIssue ?? titleIssue ?? closingIssue;
  const canPreview = !momentIssue;
  const busy = stage !== undefined || photoBusy;
  const replacePhoto = !draft.publishPending && (draft.photoRejected || sendError?.next === 'replace' || !canSendPhoto);
  const retryUpload = sendError?.next === 'upload';
  const hasRecipients = Boolean(audience?.length);

  function validateQuestions(issue: string | undefined) {
    if (!issue) return true;
    setShowQuestionErrors(true);
    editor.current?.focusInvalid();
    return false;
  }

  function validateMoment() {
    setShowMomentErrors(true);
    if (!momentIssue) {
      if (questionIssue && step === 'send') editQuestions('send');
      return validateQuestions(questionIssue);
    }
    if (questionIssue) setShowQuestionErrors(true);
    if (closingIssue && !photoIssue && !titleIssue) setDeadlineError(closingIssue);
    if (step === 'moment') {
      if (photoIssue || titleIssue) {
        editor.current?.revealHeader();
        if (!photoIssue && titleIssue) requestAnimationFrame(() => titleField.current?.focus());
      } else if (deadlineError) editor.current?.revealFooter();
    } else update({ step: 'moment' });
    return false;
  }

  function editQuestions(from: 'moment' | 'send') {
    returnFromQuestions.current = from;
    update({ step: 'questions' });
  }

  function finishEditingQuestions(step: 'moment' | 'send') {
    if (!validateQuestions(step === 'send' ? questionIssue : pendingIssue)) return;
    const current = currentDraft.current;
    const ready = current && appendPendingQuestion(current, randomUUID);
    if (ready) update({ ...ready, step });
  }

  async function editAsTemplate() {
    const current = currentDraft.current;
    if (!current || !validateQuestions(questionDraftError(current))) return;
    const ready = appendPendingQuestion(current, randomUUID);
    if (!ready) return;
    try {
      await commitDraft({ ...current, ...ready });
      router.push({ pathname: '/templates', params: { fromDraft: '1' } });
    } catch { setSaveFailed(true); }
  }

  async function showPublished(round: Round) {
    finished.current = true;
    await background.rememberResult(round);
    await clearRoundDraft(accountId).catch(() => {});
    if (sessionId && isApiSessionCurrent(sessionId)) setDirectReceipt(round);
  }

  function openAudience(direct = false) {
    fromComposer.current = direct;
    setShowAudienceError(false);
    checkAudience();
    setChoosingAudience(true);
  }

  async function publish(reviewedAudience = false) {
    const attempt = currentDraft.current && { ...currentDraft.current };
    if (!sessionId || !attempt || background.pending || attempt.photoRejected || attempt.textRejected || photoBusy || pickingPhoto.current || publishingNow.current || finished.current) return;
    if (attempt.audienceReviewRequired && !attempt.publishPending && !reviewedAudience) {
      openAudience();
      return;
    }
    const recipients = recipientsForRoundSend(attempt, audience);
    if (!recipients || (!attempt.publishPending && (replacePhoto || !canPreview || Boolean(questionIssue) || templateUnresolved))) return;
    if (!attempt.publishPending && deadlineIssue(attempt.closesAt)) {
      setDeadlineError(deadlinePassedMessage);
      update({ step: 'moment' });
      return;
    }
    if (!attempt.publishPending) attempt.measurementRevision = attempt.sourceEditionId ? currentGrant() : undefined;
    record('SEND_ATTEMPT');
    publishingNow.current = true;
    Keyboard.dismiss();
    setSendError(undefined);
    let phase: RoundDeliveryStage = 'saving';
    try {
      if (demoMode) {
        setStage('saving');
        await saveRoundDraft(accountId, attempt);
        phase = 'sending';
        setStage(phase);
        const saved = await publishDemoRound(attempt, recipients.friendIds);
        finished.current = true;
        await clearRoundDraft(accountId).catch(() => {});
        setDirectReceipt({ id: saved.round.id, title: saved.round.title, demoInvited: saved.invitedCount });
        return;
      }
      if (!attempt.assetId && !attempt.publishPending) {
        setStage('saving');
        await background.start(attempt, recipients.friendIds);
        return;
      }
      const result = await sendRoundDraft(attempt, {
        checkDelivery: async () => {
          try {
            return await api.publishedRound(attempt.idempotencyKey, sessionId);
          } catch (cause) {
            if (cause instanceof ResponseError && cause.response.status === 404) return undefined;
            throw cause;
          }
        },
        save: (fields) => commitDraft({ ...attempt, ...fields, audienceReviewRequired: false,
          publishRecipientIds: attempt.publishPending ? attempt.publishRecipientIds : recipients.friendIds }),
        publish: (assetId) => api.createRound({
          title: attempt.title.trim(), assetId, questions: attempt.questions, closesAt: attempt.closesAt,
          votingDurationMinutes: attempt.votingDurationMinutes,
          sourceEditionId: attempt.sourceEditionId, measurementRevision: attempt.measurementRevision,
          audienceConfirmed: recipients.groupIds.length === 0 ? true : undefined,
          ...recipients, idempotencyKey: attempt.idempotencyKey,
        }, sessionId),
        setStage: (value) => {
          phase = value;
          setStage(value);
        },
      });
      await showPublished(result.round);
    } catch (cause) {
      if (demoMode && phase === 'sending') {
        if (deadlineIssue(attempt.closesAt)) {
          setDeadlineError(deadlinePassedMessage);
          const next = { ...attempt, step: 'moment' as const };
          showDraft(next);
          await saveEdits(next);
        } else {
          const problem = await describeApiError(cause, 'Couldn’t save this demo round. Try again.');
          setSendError({ message: problem.message, next: 'send' });
        }
      } else {
        await showSendError(cause, phase);
      }
    } finally {
      publishingNow.current = false;
      setStage(undefined);
    }
  }

  async function showSendError(cause: unknown, phase: RoundDeliveryStage) {
    if (phase === 'saving') {
      setSendError({ message: 'Couldn’t save the draft on this device. Keep this screen open and try again.', next: 'send' });
      return;
    }
    const problem = await describeApiError(cause, 'Couldn’t send the round. Try again.');
    const current = currentDraft.current;
    if (!current) return;
    if (phase === 'sending' && problem.code === 'ROUND_DEADLINE_PASSED') {
      const next = { ...current, publishPending: false, publishRecipientIds: undefined,
        step: 'moment' as const, idempotencyKey: newIdempotencyKey() };
      showDraft(next);
      await saveEdits(next);
      setDeadlineError(deadlinePassedMessage);
      return;
    }
    if (phase === 'sending' && requiresAudienceReview(problem.code)) {
      const next = { ...current, publishPending: false, publishRecipientIds: undefined, audienceReviewRequired: true };
      showDraft(next);
      await saveEdits(next);
      return;
    }
    if (phase === 'sending' && problem.code === 'TEXT_FLAGGED') {
      const next = { ...current, publishPending: false, publishRecipientIds: undefined, textRejected: true };
      showDraft(next);
      await saveEdits(next);
      return;
    }

    if (phase === 'sending' && problem.code === 'PHOTO_FLAGGED') {
      const next = { ...current, assetId: undefined, photoRejected: true, publishPending: false, publishRecipientIds: undefined };
      showDraft(next);
      await saveEdits(next);
      return;
    }
    if (phase === 'sending' && (problem.code === 'PHOTO_NOT_FOUND' || problem.code === 'PHOTO_REUPLOAD_REQUIRED')) {
      const next = { ...current, assetId: undefined, publishPending: false, publishRecipientIds: undefined };
      showDraft(next);
      await saveEdits(next);
      const stillAvailable = Boolean(sourcePhoto || (detail && thumb));
      setSendError({
        message: problem.code === 'PHOTO_REUPLOAD_REQUIRED'
          ? stillAvailable ? 'Upload your saved photo again for safety checks.' : 'Choose a photo for safety checks.'
          : stillAvailable ? 'The upload expired. Retry using the saved photo.'
          : 'The upload expired and the photo is no longer on this device. Choose a replacement below.',
        next: stillAvailable ? 'upload' : 'replace',
      });
      return;
    }
    const outcome = deliveryOutcome(problem.status);
    if (phase === 'sending' && outcome === 'rejected' && problem.code !== 'IDEMPOTENCY_MISMATCH'
      && problem.status !== undefined && problem.status >= 400 && problem.status < 500
      && ![401, 403, 429].includes(problem.status)) {
      const next = { ...current, publishPending: false, publishRecipientIds: undefined };
      if (problem.code === 'ROUND_UNAVAILABLE') next.idempotencyKey = newIdempotencyKey();
      showDraft(next);
      await saveEdits(next);
    }
    setSendError({ message: problem.code === 'IDEMPOTENCY_MISMATCH'
      ? 'An earlier version was already sent. Check delivery to open that round.'
      : currentDraft.current?.publishPending && outcome === 'unknown' && !problem.retryAfterSeconds
        ? deliveryUnconfirmed
      : problem.message, next: 'send', outcome: problem.code === 'IDEMPOTENCY_MISMATCH' ? 'unknown' : outcome });
  }

  async function finishBackgroundDraft() {
    setSendError(undefined);
    const code = background.progress?.code;
    const reviewRequired = requiresAudienceReview(code);
    let sent: Round | undefined;
    try {
      if (reviewRequired) await commitDraft({ ...draft!, audienceReviewRequired: true });
      if (code === 'ROUND_DEADLINE_PASSED') {
        await commitDraft({ ...draft!, step: 'moment', idempotencyKey: newIdempotencyKey() });
        setDeadlineError(deadlinePassedMessage);
      }
      if (code === 'TEXT_FLAGGED') await commitDraft({ ...draft!, textRejected: true });
      if (code === 'PHOTO_FLAGGED' || code === 'INVALID_PHOTO' || code === 'IMAGE_TOO_LARGE') {
        await commitDraft({ ...draft!, photoRejected: true });
      }
      if (code === 'IDEMPOTENCY_MISMATCH' && sessionId) {
        sent = await api.publishedRound(draft!.idempotencyKey, sessionId);
      }
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the saved send. Try again.');
      setSendError({ message: problem.message, next: 'send' });
      return;
    }
    // The upload provider publishes cancellation failures through its progress state.
    try { await background.cancel(); } catch { return; }
    if (reviewRequired) openAudience();
    else if (sent) await showPublished(sent);
  }

  const sentId = directReceipt?.id ?? (background.showReceipt ? background.roundId : undefined);
  if (sentId) return <SentRound key={sentId} id={sentId} title={directReceipt?.title ?? background.roundTitle}
    sessionId={demoMode ? undefined : sessionId} demoInvited={directReceipt?.demoInvited}
    onExit={() => { setDirectReceipt(undefined); background.clearResult(); }} />;
  if (background.pending) {
    const progress = background.progress;
    const reviewRequired = requiresAudienceReview(progress?.code);
    const replayRequired = progress?.code === 'IDEMPOTENCY_MISMATCH';
    const photoProgress = roundPhotoProgress(progress);
    return (
      <ScrollScreen accent="newRound">
        <ScreenHeader title={title || 'Sending round'} back={{ onPress: () => exitScreen(router) }} />
        <MomentPreview title={title} image={image} questions={questions} closesAt={draft.closesAt}
          votingDurationMinutes={draft.votingDurationMinutes} sendProgress={photoProgress} />
        <View style={styles.sendActions}>
          <ActionFooter>
            {progress?.error ? <Notice persistent tone={progress.outcome === 'unknown' ? 'info' : 'error'} message={progress.error}
              action={progress.code === 'PHOTO_FLAGGED' || progress.code === 'TEXT_FLAGGED' ? {
                label: 'Contact support', onPress: () => { void Linking.openURL(apiBaseUrl + '/support').catch(() => {
                  setSendError({ message: 'Couldn’t open support. Visit ' + apiBaseUrl + '/support.', next: 'send' });
                }); },
              } : undefined} /> : null}
            {!photoProgress && progress?.message ? <Text accessibilityLiveRegion="polite" style={styles.note}>{progress.message}</Text> : null}
            {sendError?.message ? <Notice tone="error" message={sendError.message} /> : null}
            {progress?.error && !progress.terminal && !progress.retryScheduled
              ? <Button label={progress.cancelling ? 'Check cancellation' : progress.recovery === 'resume-upload' ? 'Resume upload'
                  : progress.recovery === 'prepare' ? 'Try again' : 'Check delivery'}
                  testID={testIds.draft.send} onPress={background.retry} /> : null}
            {!progress?.cancelling && <Button label={reviewRequired ? 'Review audience' : replayRequired ? 'Check delivery'
              : progress?.code === 'ROUND_DEADLINE_PASSED' ? 'Edit closing time'
              : progress?.terminal ? 'Return to draft' : 'Cancel send'}
              variant="secondary" onPress={finishBackgroundDraft} />}
            {!progress?.terminal && !progress?.cancelling ? <Text style={styles.note}>{progress?.photoStage === 'checking'
              ? 'Your round will send automatically if the checks pass. You can leave this screen.'
              : 'You can leave this screen while your round sends.'}</Text> : null}
          </ActionFooter>
        </View>
      </ScrollScreen>
    );
  }

  const header = <ScreenHeader mainBanner={step === 'moment'} banner={draft.publishPending ? undefined : 'newRound'}
    title={draft.publishPending ? 'Delivery unconfirmed' : step === 'send' ? title : 'New round'}
    back={{ disabled: busy, onPress: () => exitScreen(router) }} />;
  const retryPhotoSave = photoError?.next === 'retry' ? unsavedPhoto : undefined;
  const photoNoticeAction = retryPhotoSave ? { label: 'Retry saving photo', onPress: () => pickPhoto(false, retryPhotoSave) }
    : photoError?.next === 'settings' ? { label: 'Open Settings', onPress: () => {
      void Linking.openSettings().catch(() => {
        setPhotoError({ message: 'Couldn’t open Settings. Open your device settings or choose a photo from your library.', next: 'settings' });
      });
    } } : undefined;
  const photoFeedback = preparingPhoto
    ? <Text accessibilityLiveRegion="polite" style={styles.note}>Saving photo to draft…</Text>
    : photoError ? <Notice message={photoError.message} action={photoNoticeAction} /> : null;
  const saveWarning = saveFailed ? <Notice message="Couldn’t save your latest edits. Keep this screen open and try again."
    action={busy ? undefined : { label: 'Retry saving draft', onPress: () => {
      if (currentDraft.current) void saveEdits(currentDraft.current);
    } }} /> : null;
  const templateDialog = dialog && (
    <Dialog title="Replace questions?" onClose={() => setDialog(undefined)}>
          <Text style={styles.note}>Use the questions from {dialog.title} in this draft?</Text>
          <Button label="Replace questions" onPress={() => {
            record('TEMPLATE_APPLIED');
            const sourceEditionId = dialog.borrowed ? dialog.sourceId : dialog.listed ? dialog.id : undefined;
            update({ questions: dialog.questions, pendingPrompt: undefined, sourceEditionId, templateOriginId: sourceEditionId, selectedTemplateId: dialog.id });
            setDialog(undefined);
          }} />
          <Button label="Keep draft questions" variant="secondary" onPress={() => setDialog(undefined)} />
    </Dialog>
  );
  const templateStatus = templateId && templateUnresolved && !draft.publishPending ? templateSettled ? <>
    <Notice message="Couldn’t open this template."
      action={busy ? undefined : { label: 'Retry', onPress: () => setTemplateRevision(v => v + 1) }} />
    <Button label="Keep draft questions" variant="secondary" disabled={busy}
      onPress={() => setTemplateRequest({ id: selectedKey ?? templateId, revision: templateRevision, status: 'resolved' })} />
  </> : <Text accessibilityLiveRegion="polite" style={styles.note}>Loading template…</Text> : null;

  if (step === 'questions') {
    return <Screen accent="newRound">
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} onChange={update}
        header={<>
          {header}
          {saveWarning}
          <View style={styles.questionsSection}>
            <Text accessibilityRole="header" style={styles.heading}>Questions</Text>
            {draft.textRejected ? <Notice message={rejectedTextMessage} /> : null}
            {templateStatus}
            <Button label="Use a template" icon="documents-outline" variant="secondary" disabled={busy} onPress={() => router.push({ pathname: '/templates', params: { picker: '1' } })} />
          </View>
        </>}
        footer={<>
          {canPreview
            ? <Button label="Preview and send" disabled={busy} onPress={() => finishEditingQuestions('send')} />
            : <Button label="Back to moment" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          {canPreview && returnFromQuestions.current === 'moment' && <Button label="Back to round details"
            variant="ghost" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          <Button label="Save as template" variant="secondary" disabled={busy || !sessionId} onPress={editAsTemplate} />
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery' : draft.audienceReviewRequired ? 'Review audience'
    : hasRecipients ? 'Review recipients' : 'Choose friends';
  const sendFromPreview = () => {
    if (draft.publishPending) void publish();
    else if (validateMoment()) openAudience();
  };
  const audienceDetail = !audience ? 'Audience unverified'
    : hasRecipients ? `${audience.length} ${audience.length === 1 ? 'friend' : 'friends'} selected`
      : 'No friends selected';
  const canReplacePhoto = (retryPhotoSave || (retryUpload && !replacePhoto)) && !draft.publishPending && !busy;
  const photoAction = retryPhotoSave
    ? { label: 'Retry saving photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false, retryPhotoSave) }
    : { label: 'Choose a replacement photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false) };
  const footer = step === 'send' ? <RoundSendFooter
    audience={draft.publishPending
      ? <Button label="View audience" icon="lock-closed-outline" variant="ghost" disabled={busy} onPress={() => openAudience()} />
      : <Text style={styles.caption}>Private · {audienceDetail}</Text>}
    action={draft.textRejected ? { label: 'Edit title or questions', testID: testIds.draft.editMoment, onPress: () => update({ step: 'moment' }) }
      : replacePhoto || retryPhotoSave ? photoAction : { label: sendLabel, testID: testIds.draft.send, onPress: sendFromPreview }}
    disabled={busy || (!draft.textRejected && !replacePhoto && !retryPhotoSave && !draft.publishPending && templateUnresolved)}
    stage={stage} savingPhoto={preparingPhoto}
    error={draft.textRejected ? rejectedTextMessage
      : photoError?.message || sendError?.message || (draft.publishPending ? deliveryUnconfirmed : draft.photoRejected ? 'This photo couldn’t be used. Choose a different photo.'
        : draft.audienceReviewRequired ? audienceChanged : undefined)}
    outcome={sendError ? sendError.outcome : draft.publishPending ? 'unknown' : undefined}
    hint={draft.publishPending ? 'Your photo is uploaded. Check whether your round was sent.'
      : replacePhoto ? 'Your questions and recipients are saved.'
      : retryUpload ? 'Your photo and draft are saved. You can retry here.' : undefined}
  /> : undefined;

  if (step === 'moment') return (
    <Screen accent="newRound" mainAccent>
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} scrollEnabled={!photoGesturing} onChange={update}
        pinFooter selectStarter={draft.untouchedStarter} headerInputRefs={[titleField, captionField]} onQuestionFocus={collapsePhoto}
        header={<>
          {header}
          {saveWarning}
          {templateStatus}
          <View style={styles.momentSections}>
            <MomentFields title={title} image={displayedThumb}
              photoEditor={sourcePhoto && !publishPending ? <RoundPhotoEditor key={sourcePhoto.frame.sourceRevision}
                ref={photoEditor} initiallyCollapsed uri={sourcePhoto.uri} initialFrame={sourcePhoto.frame} initialOverlays={sourcePhoto.overlays}
                disabled={busy} onChange={updatePhotoEdits} onInteracting={setPhotoGesturing}
                onChangePhoto={() => pickPhoto(false)} onTakePhoto={() => void pickPhoto(true)} captionRef={captionField} /> : undefined}
              uploaded={Boolean(draft.assetId)} photoFeedback={photoFeedback} preparing={preparingPhoto}
              titleRef={titleField} onTitleFocus={collapsePhoto} photoRequiredError={!preparingPhoto && !photoError && (showMomentErrors || missingSavedPhoto)
                ? photoIssue : undefined}
              titleFeedback={draft.textRejected ? rejectedTextMessage : showMomentErrors ? titleIssue : undefined} busy={busy}
              setTitle={(value) => update({ title: value })} pickPhoto={pickPhoto} />
          </View>
          <SectionHeading title="Questions" divided action={
            <Button label="Templates" variant="ghost" disabled={busy || publishPending}
              onPress={() => { collapsePhoto(); router.push({ pathname: '/templates', params: { picker: '1' } }); }} />
          } />
        </>}
        afterQuestions={<View>
          <Divider />
          <RoundDeadlineField onOpen={collapsePhoto} value={draft.closesAt} durationMinutes={draft.votingDurationMinutes}
            error={deadlineError ?? (showMomentErrors ? closingIssue : undefined)}
            disabled={busy || publishPending} onChange={(closesAt, votingDurationMinutes) => {
              setDeadlineError(undefined);
              update({ closesAt, votingDurationMinutes });
            }} />
        </View>}
        footer={<>
          <Button label="Choose friends" testID={testIds.draft.continue} disabled={busy || templateUnresolved}
            onPress={() => {
              if (!validateMoment()) return;
              finishEditingQuestions('send');
              openAudience(true);
            }} />
        </>}
      />
      {templateDialog}
    </Screen>
  );

  if (choosingAudience) {
    const { scrollFooter, measureViewport, measureFooter } = audienceFooterLayout;
    const actions = (
      <View onLayout={measureFooter} style={styles.measuredFooter}>
        <ActionFooter pinned>
          {audience ? <AudienceCount count={audience.length} remaining={remaining} /> : audienceState === 'checking'
            ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Checking audience…</Text> : null}
          {showAudienceError && !audienceIssue && !hasRecipients && <FieldError message="Choose at least one friend." />}
          <Button label={draft.publishPending ? 'Back to delivery' : audience?.length
            ? `Send to ${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}` : 'Send round'} testID={testIds.draft.send}
            disabled={busy || (!draft.publishPending && (audienceState === 'checking' || Boolean(audienceIssue) || templateUnresolved || draft.textRejected))}
            onPress={() => {
              if (!draft.publishPending) {
                if (audienceIssue || !hasRecipients) { setShowAudienceError(true); return; }
                if (!validateMoment()) { setChoosingAudience(false); return; }
              }
              setChoosingAudience(false);
              if (!draft.publishPending) void publish(true);
            }} />
        </ActionFooter>
      </View>
    );
    return <Screen accent="audience">
      <KeyboardLayout>
        <View style={styles.audienceLayout} onLayout={measureViewport}>
          <RecipientPicker expanded friendIds={friendIds} groupIds={groupIds} disabled={busy || draft.publishPending}
            intro={<>
              <ScreenHeader banner="audience" title={draft.audienceReviewRequired ? 'Review audience' : 'Send to'}
                back={{ onPress: closeAudience }} />
              <View style={[styles.photoChoice, styles.audiencePhoto]}>
                {displayedThumb && <DraftPhotoPreview photo={displayedThumb} compact label="Selected round photo" />}
                <Text style={styles.audienceTitle}>{title}</Text>
              </View>
            </>}
            header={<>
              {audienceIssue && <Notice message={audienceIssue}
                action={audienceState === 'failed' ? { label: 'Check audience', onPress: checkAudience } : undefined} />}
              {draft.audienceReviewRequired && audience ? <>
                {audience.length ? <Text accessibilityRole="header" style={styles.audienceHeading}>Friends who can receive invites</Text>
                  : <Text style={styles.note}>Choose at least one friend who can still receive invites.</Text>}
                {audience.map((friend) => <Text key={friend.id} style={styles.note}>{friend.displayName} · @{friend.username}</Text>)}
              </> : null}
            </>}
            footer={scrollFooter ? actions : undefined}
            setFriendIds={value => update({ friendIds: value })} setGroupIds={value => update({ groupIds: value })} />
          {scrollFooter ? null : actions}
        </View>
      </KeyboardLayout>
    </Screen>;
  }

  return (
    <ScrollScreen accent="newRound" keyboard footer={footer}>
      {header}
      {saveWarning}
      {templateStatus}
      <MomentPreview title={title} image={displayedPhoto} questions={questions}
        closesAt={draft.closesAt} votingDurationMinutes={draft.votingDurationMinutes}
        uploaded={Boolean(draft.assetId)} progress={preparingPhoto ? { label: 'Saving photo to draft…' } : undefined}
        sendProgress={stage && stage !== 'saving' ? { label: demoMode ? 'Saving demo round…'
          : stage === 'checking' ? 'Checking delivery…' : 'Sending round…',
          stage: 'checking', ringPercent: 95 } : undefined}
        momentActions={<View style={styles.previewMediaActions}>
          {!draft.textRejected ? <Button testID={testIds.draft.editMoment} label="Edit round details" icon="pencil-outline" variant="ghost"
            onPress={() => update({ step: 'moment' })} disabled={busy || draft.publishPending} /> : null}
          {canReplacePhoto ? <Button label="Replace photo" variant="secondary" onPress={() => pickPhoto(false)} /> : null}
        </View>}
        questionsAction={<Button label="Edit questions" icon="list-outline" variant="ghost"
          disabled={busy || draft.publishPending} onPress={() => editQuestions('send')} />} />
      {templateDialog}
    </ScrollScreen>
  );
}

function SentRound({ id, title, sessionId, demoInvited, onExit }: {
  id: string; title?: string; sessionId?: string | null; demoInvited?: number; onExit: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const { dismissReceipt } = useRoundUpload();
  const [invited, setInvited] = useState<number>();
  const receiptTitle = demoInvited === undefined ? 'Round sent' : 'Demo round saved';
  useEffect(() => { AccessibilityInfo.announceForAccessibility(receiptTitle); }, [receiptTitle]);
  useEffect(() => dismissReceipt, [dismissReceipt]);
  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    setInvited(undefined);
    if (sessionId) void new VotingApi(createApiConfiguration({ sessionId })).getRoundResults({ id, includeBallots: false }, { signal: request.signal })
      .then(result => { if (!request.signal.aborted && result.role === 'HOST') setInvited(result.summary.invitedCount); })
      .catch(() => { /* Publication is confirmed even if the latest headcount is unavailable. */ });
    return () => request.abort();
  }, [id, sessionId]));
  const myRounds = () => { onExit(); router.dismissTo({ pathname: '/(tabs)', params: { view: 'rounds' } }); };
  return <ScrollScreen accent="newRound" mainAccent>
    <GalleryBack onPress={myRounds} />
    <Bulletin title={receiptTitle} fill={bannerFills.newRound.main} art={
      <Animated.View entering={sentStar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Sticker kind="star" size={74} />
      </Animated.View>
    } />
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    {demoInvited !== undefined ? <Text style={styles.note}>{demoInvited} {demoInvited === 1 ? 'demo friend selected' : 'demo friends selected'}. Saved on this device.</Text>
      : invited !== undefined ? <Text style={styles.note}>{invited} {invited === 1 ? 'friend invited' : 'friends invited'}.</Text> : null}
    <Button label="Go to My rounds" onPress={myRounds} />
    <Button label="View round" variant="secondary" onPress={() => {
      onExit(); router.replace({ pathname: '/round/[id]', params: { id } });
    }} />
  </ScrollScreen>;
}

function MomentFields({ title, image, photoEditor, uploaded, photoFeedback, photoRequiredError, titleFeedback, titleRef, onTitleFocus, busy, preparing, setTitle, pickPhoto }: {
  title: string;
  image?: FramedPhoto;
  photoEditor?: ReactNode;
  uploaded: boolean;
  photoFeedback: ReactNode;
  photoRequiredError?: string;
  titleRef: Ref<ComponentRef<typeof TextInput>>;
  onTitleFocus: () => void;
  preparing: boolean;
  titleFeedback?: string;
  busy: boolean;
  setTitle: (value: string) => void;
  pickPhoto: (camera: boolean) => void;
}) {
  const styles = useStyles();
  return (
    <>
      <View style={styles.photoField}>
        {photoEditor ?? (image ? <View style={styles.photoChoice}>
          <DraftPhotoPreview photo={image} label="Selected round photo" compact
            progress={preparing ? { label: 'Saving photo to draft…' } : undefined} />
          <Text style={styles.photoLabel}>Round photo</Text>
        </View> : <Text style={styles.photoLabel}>Round photo (required)</Text>)}
        {photoFeedback}
        {!photoEditor && <View style={styles.photoActions}><ButtonRow>
          <Button testID={testIds.draft.choosePhoto} label={image || uploaded ? 'Change photo' : 'Choose photo'}
            icon="images-outline" variant="ghost" disabled={busy} onPress={() => pickPhoto(false)} />
          <Button label="Take photo" icon="camera-outline" variant="ghost" disabled={busy} onPress={() => pickPhoto(true)} />
        </ButtonRow></View>}
        {photoRequiredError && <FieldError message={photoRequiredError} />}
      </View>
      <TextField ref={titleRef} onFocus={onTitleFocus} testID={testIds.draft.title} label="What are we rating?" required value={title} onChangeText={setTitle}
        placeholder="Friday pizza night" maxLength={80} editable={!busy} error={titleFeedback} spaceAfter={false} />
    </>
  );
}

function DraftPhotoPreview({ photo: { uri, frame, overlays }, label, compact = false, progress, sendProgress }: {
  photo: FramedPhoto; label: string; compact?: boolean; progress?: PhotoProgress; sendProgress?: RoundPhotoProgress;
}) {
  const styles = useStyles();
  const { dimensions } = usePhotoSize(uri);
  const [availableWidth, setAvailableWidth] = useState(0);
  const aspect = compact ? 1 : roundPhotoAspectRatio;
  const oriented = dimensions && frame && photoSizeAfterRotation(dimensions, frame.rotation);
  const crops = oriented && frame && frameRectangles(oriented.width, oriented.height, frame);
  const crop = crops ? (compact ? crops.thumb : crops.detail) : dimensions && { x: 0, y: 0, ...dimensions };
  const width = crop && Math.min(availableWidth, availableWidth / aspect * crop.width / crop.height);
  return <View style={compact ? styles.selectedPhoto : styles.previewPhoto}
    onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)}>
    {dimensions && crop && width ? <CropPreview uri={uri} dimensions={dimensions} crop={crop} detail={crops?.detail}
      frame={frame} overlays={overlays} width={width} cornerRadius={compact ? radius.control : radius.surface} label={label} />
      : <Image source={{ uri }} accessible accessibilityLabel={label} resizeMode="contain" style={styles.loadingPhoto} />}
    {progress && <View pointerEvents="none" style={styles.photoProgressOverlay}>
      <PhotoProgressBar {...progress} overlay />
    </View>}
    {sendProgress && <View pointerEvents="none" style={styles.photoProgressOverlay}>
      <RoundProgressRing {...sendProgress} overlay />
    </View>}
  </View>;
}

function MomentPreview({ title, image, questions, closesAt, votingDurationMinutes, uploaded, progress, sendProgress, momentActions, questionsAction }: {
  title: string;
  image?: FramedPhoto;
  questions: Question[];
  closesAt?: string;
  votingDurationMinutes?: number;
  uploaded?: boolean;
  progress?: PhotoProgress;
  sendProgress?: RoundPhotoProgress;
  momentActions?: ReactNode;
  questionsAction?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.previewSections}>
      <View style={styles.previewMedia}>
        {image ? <DraftPhotoPreview photo={image} label={`Photo for ${title}`} sendProgress={sendProgress} />
          : sendProgress ? <RoundProgressRing {...sendProgress} />
            : !progress && <Text style={styles.caption}>{uploaded ? 'Photo is ready to send.' : 'Choose your photo again to send this round.'}</Text>}
        {sendProgress && <PhotoProgressSummary {...sendProgress} />}
        {progress && <PhotoProgressSummary {...progress} />}
        <Text style={styles.caption}>Voting closes {closesAt ? 'on ' : ''}{deadlineLabel(closesAt, votingDurationMinutes)}</Text>
        {momentActions}
      </View>
      <View>
        <SectionHeading title="Questions" action={questionsAction} divided />
        <View style={styles.previewQuestions}>
          {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
        </View>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  previewSections: { gap: spacing.sm },
  previewMedia: { gap: spacing.sm },
  previewQuestions: { gap: spacing.sm },
  previewMediaActions: { alignItems: 'flex-start' },
  sendActions: { marginTop: spacing.lg },
  photoProgressOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  loadingPhoto: { width: '100%', height: '100%', borderRadius: radius.surface },
  previewPhoto: { width: '100%', aspectRatio: roundPhotoAspectRatio, alignItems: 'center', justifyContent: 'center' },
  momentSections: { gap: spacing.md, marginBottom: spacing.sm },
  photoActions: { backgroundColor: colors.inset, borderRadius: radius.control, padding: spacing.xs },
  photoField: { gap: spacing.sm },
  photoChoice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  photoLabel: { ...typography.caption, fontWeight: '700', color: colors.ink },
  selectedPhoto: { width: 76, height: 76, borderRadius: radius.control, overflow: 'hidden', backgroundColor: colors.inset, alignItems: 'center', justifyContent: 'center' },
  heading: { ...typography.heading, color: colors.ink },
  questionsSection: { gap: spacing.sm },
  audienceTitle: { ...typography.heading, flex: 1, color: colors.ink },
  audiencePhoto: { marginBottom: spacing.md },
  audienceLayout: { flex: 1 },
  measuredFooter: { flexShrink: 0 },
  audienceHeading: { ...typography.body, color: colors.ink, marginTop: spacing.sm },
  caption: { ...typography.caption, color: colors.muted },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink },
}));
