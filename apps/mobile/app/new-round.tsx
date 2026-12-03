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
import { ActionFooter, Button, ButtonRow, ErrorState, FieldError, Header, KeyboardLayout, Notice, Screen, ScrollScreen, SectionHeading, TextField, useFooterLayout } from '@/components/ui';
import { AccountLoadingScreen } from '@/components/account-loading-screen';
import { TemplatePickerButton } from '@/components/template-art';
import { ComposerTabBar } from '@/components/main-tab-bar';
import { Bulletin, GalleryBack, Sticker } from '@/components/gallery-art';
import { DoneButton, exitScreen } from '@/components/done-button';
import { Dialog } from '@/components/dialog';
import { api, createApiConfiguration, isApiSessionCurrent, newIdempotencyKey, type Question, type Template } from '@/api';
import { describeApiError } from '@/api-errors';
import { QuestionEditor, type QuestionEditorFocus } from '@/components/question-editor';
import { appendPendingQuestion, pendingQuestionError, questionDraftError } from '@/question-draft';
import { templateRow } from '@/use-directory';
import { AudienceCount, RecipientPicker, useAudience } from '@/components/recipient-picker';
import { RoundSendFooter } from '@/components/round-send-footer';
import { bannerFills, themedStyles, radius, roundPhotoAspectRatio, spacing, typography } from '@/theme';
import { useData, useSession } from '@/state';
import { clearRoundDraft, copyDraftPhoto, copyDraftPhotoVariant, deleteDraftPhoto, draftPhoto, readRoundDraft, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { audienceChanged, deliveryOutcome, deliveryUnconfirmed, recipientsForRoundSend, requiresAudienceReview, sendRoundDraft, type RoundDeliveryOutcome, type RoundDeliveryStage } from '@/round-delivery';
import { testIds } from '@/test-ids';
import { roundPhotoProgress, useRoundUpload } from '@/round-upload';
import { centeredPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { CropPreview, PhotoFramingEditor, usePhotoSize } from '@/components/photo-framing-editor';
import { uploadDraftPhoto, PhotoProcessingError } from '@/photo-uploads';
import { deletePhotoFile, PhotoPreparationError, preparePhoto } from '@/prepare-photo';
import { PhotoProgressBar, PhotoProgressSummary, PhotoUploadedStatus, type PhotoProgress } from '@/components/photo-progress-bar';
import { RoundDeadlineField } from '@/components/round-deadline-field';
import { deadlineIssue, deadlineLabel, deadlinePassedMessage } from '@/round-deadline';
import type { PhotoOverlay } from '@/photo-overlays';

const noRecipients: string[] = [];
const framingStepCount = 6; // Decode, encode both sizes, copy both files, then save the draft.
type SendError = { message: string; next: 'upload' | 'replace' | 'send'; outcome?: RoundDeliveryOutcome };
type PhotoError = { message: string; next?: 'retry' | 'settings' };
type FramingPhoto = { uri: string; name: string; temporary: boolean; frame: PhotoFrame; overlays?: PhotoOverlay[] };
type TemplateRequest = { id: string; revision: number; status: 'resolved' | 'error' };
const rejectedTextMessage = 'Edit the title or questions to focus on things and experiences.';
const sentStar = new Keyframe({
  0: { transform: [{ scale: 0.9 }, { rotate: '-6deg' }] },
  100: { transform: [{ scale: 1 }, { rotate: '0deg' }], easing: Easing.out(Easing.ease) },
}).duration(220).reduceMotion(ReduceMotion.System);

function samePrompts(left: Question[], right: Question[]) {
  return left.length === right.length && left.every(({ prompt }, index) => prompt === right[index].prompt);
}

function sameDraftPhoto(left: RoundDraft, right: RoundDraft) {
  return left.idempotencyKey === right.idempotencyKey && left.photoName === right.photoName
    && left.photoUploadKey === right.photoUploadKey;
}

function blankDraft(): RoundDraft {
  return {
    title: '', questions: [], friendIds: [], groupIds: [], step: 'moment',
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
  const { templates: demoTemplates } = useData();
  const { sessionId, demoMode } = useSession();
  const background = useRoundUpload();
  const { record, currentGrant } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const [draft, setDraft] = useState<RoundDraft>();
  const [choosingAudience, setChoosingAudience] = useState(false);
  const audienceFooterLayout = useFooterLayout();
  const [showMomentErrors, setShowMomentErrors] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string>();
  const [showQuestionErrors, setShowQuestionErrors] = useState(false);
  const [showAudienceError, setShowAudienceError] = useState(false);
  const editor = useRef<QuestionEditorFocus>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const { audience, state: audienceState, issue: audienceIssue, remaining, retry: checkAudience } = useAudience(
    { friendIds: draft?.friendIds ?? noRecipients, groupIds: draft?.groupIds ?? noRecipients }, undefined, choosingAudience);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [directReceipt, setDirectReceipt] = useState<Round>();
  const [photoError, setPhotoError] = useState<PhotoError>();
  const [unsavedPhoto, setUnsavedPhoto] = useState<string>();
  const [framingPhoto, setFramingPhoto] = useState<FramingPhoto>();
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [uploadAttempt, setUploadAttempt] = useState(0);
  const [draftTransfer, setDraftTransfer] = useState<{
    key: string; label: string; percent?: number; failed?: boolean; renew?: boolean; replace?: boolean;
  }>();
  const [framingSteps, setFramingSteps] = useState(0);
  const [choosingPhoto, setChoosingPhoto] = useState(false);
  const [handledPicker, setHandledPicker] = useState<string>();
  const [dialog, setDialog] = useState<Template>();
  const [templateRequest, setTemplateRequest] = useState<TemplateRequest>();
  const [templateRevision, setTemplateRevision] = useState(0);

  const currentDraft = useRef<RoundDraft>(undefined);
  const pendingCommit = useRef<Promise<void>>(undefined);
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const pickingPhoto = useRef(false);
  const applyingFrame = useRef(false);
  const editorVisit = useRef<object>(undefined);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const framingPhotoRef = useRef<FramingPhoto | undefined>(undefined);
  const restoringPhoto = Boolean(resumePicker && sessionId && resumePicker !== handledPicker);
  const photoBusy = choosingPhoto || restoringPhoto || Boolean(framingPhoto);
  const templateSettled = templateRequest?.id === selectedKey && templateRequest?.revision === templateRevision;
  const templateUnresolved = Boolean(templateId && (!templateSettled || templateRequest?.status === 'error'));
  const draftLoaded = Boolean(draft);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.showReceipt);
  const saveEdits = useCallback((next: RoundDraft) =>
    saveRoundDraft(accountId, next).then(() => setSaveFailed(false), () => setSaveFailed(true)),
  [accountId]);

  useFocusEffect(useCallback(() => {
    editorVisit.current = {};
    return () => { editorVisit.current = undefined; };
  }, []));

  const showFraming = useCallback((photo?: FramingPhoto) => {
    framingPhotoRef.current = photo;
    setFramingPhoto(photo);
  }, []);

  const cancelFraming = useCallback(() => {
    const pending = framingPhotoRef.current;
    if (pending?.temporary && pending.name !== currentDraft.current?.photoName) deleteDraftPhoto(draftPhoto(accountId, pending.name));
    showFraming();
    setPhotoError(undefined);
  }, [accountId, showFraming]);

  useEffect(() => () => {
    const pending = framingPhotoRef.current;
    if (pending?.temporary && pending.name !== currentDraft.current?.photoName) deleteDraftPhoto(draftPhoto(accountId, pending.name));
  }, [accountId]);

  useFocusEffect(useCallback(() => {
    if (!choosingAudience) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setChoosingAudience(false); return true; });
    return () => sub.remove();
  }, [choosingAudience]));

  useFocusEffect(useCallback(() => {
    if (!framingPhoto) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!preparingPhoto && !applyingFrame.current) cancelFraming();
      return true;
    });
    return () => sub.remove();
  }, [cancelFraming, framingPhoto, preparingPhoto]));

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

  const commitDraft = useCallback((next: RoundDraft) => {
    const saved = saveRoundDraft(accountId, next).then(() => {
      showDraft(next);
      setSaveFailed(false);
    });
    pendingCommit.current = saved;
    return saved.finally(() => {
      if (pendingCommit.current === saved) pendingCommit.current = undefined;
    });
  }, [accountId, showDraft]);

  const update = useCallback((change: Partial<RoundDraft>) => {
    const current = currentDraft.current;
    if (!current || current.publishPending || restoringPhoto || publishingNow.current || pickingPhoto.current || finished.current) return;
    setSendError(undefined);
    const next = { ...current, ...change };
    const promptsChanged = !samePrompts(next.questions, current.questions);
    if (next.title !== current.title || promptsChanged) next.textRejected = false;
    if (promptsChanged && !('sourceEditionId' in change)) {
      next.sourceEditionId = undefined;
      next.measurementRevision = undefined;
    }
    showDraft(next);
    void saveEdits(next);
  }, [restoringPhoto, saveEdits, showDraft]);

  const uploadKey = !demoMode && !backgroundBusy && !draft?.assetId && !publishPending ? draft?.photoUploadKey : undefined;
  const detailName = draft?.photoDetailName;
  const thumbnailName = draft?.photoThumbnailName;
  useEffect(() => {
    if (!uploadKey || !sessionId) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isApiSessionCurrent(sessionId)
      && currentDraft.current?.photoUploadKey === uploadKey;
    async function run(key: string, session: string) {
      const detail = draftPhoto(accountId, detailName);
      const thumb = draftPhoto(accountId, thumbnailName);
      setDraftTransfer({ key, label: 'Preparing upload…' });
      try {
        if (!detail || !thumb) throw new PhotoPreparationError();
        const assetId = await uploadDraftPhoto(key, detail, thumb, session, controller.signal, (phase, percent) => {
          if (current()) setDraftTransfer({ key, label: phase === 'uploading' ? 'Uploading photo…' : 'Checking photo…', percent });
        });
        // A crop save can change the upload key after storage confirms the write.
        while (pendingCommit.current && current()) await pendingCommit.current.catch(() => {});
        if (!current() || finished.current || publishingNow.current) return;
        if (!assetId) {
          setDraftTransfer({ key, label: 'Couldn’t confirm the photo upload. Retry to check it.', failed: true });
          return;
        }
        // The host may have edited the questions or title during the transfer.
        const next = { ...currentDraft.current!, assetId };
        showDraft(next);
        await saveEdits(next);
      } catch (cause) {
        const processing = cause instanceof PhotoProcessingError;
        const problem = await describeApiError(cause, processing ? cause.message : 'Photo upload interrupted. Your draft is saved.');
        const code = processing ? cause.code : problem.code;
        const photoTextBlocked = code === 'TEXT_FLAGGED' || code === 'CONTENT_MODERATION_BLOCKED';
        if (current()) setDraftTransfer({
          key, label: photoTextBlocked ? 'This photo couldn’t be used. Your title and questions are saved.'
            : !processing && !problem.status && !(cause instanceof PhotoPreparationError)
              ? 'Couldn’t upload the photo. Check your connection.' : problem.message,
          failed: true, renew: processing,
          replace: cause instanceof PhotoPreparationError || photoTextBlocked
            || code === 'PHOTO_FLAGGED' || code === 'INVALID_PHOTO' || code === 'IMAGE_TOO_LARGE',
        });
      }
    }
    void run(uploadKey, sessionId);
    return () => controller.abort();
  }, [accountId, detailName, saveEdits, sessionId, showDraft, thumbnailName, uploadAttempt, uploadKey]);

  const chooseTemplate = useCallback((template: Template) => {
    const current = currentDraft.current;
    if (!current || current.publishPending || publishingNow.current || pickingPhoto.current || finished.current) return;
    const sourceEditionId = template.borrowed ? template.sourceId : template.listed ? template.id : undefined;
    if (!current.pendingPrompt?.trim() && samePrompts(current.questions, template.questions)) {
      update({ sourceEditionId, templateOriginId: sourceEditionId, selectedTemplateId: template.id });
      setDialog(undefined);
    } else if (current.questions.length || current.pendingPrompt?.trim()) {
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

  const applyFraming = useCallback(async (frame: PhotoFrame, overlays?: PhotoOverlay[]) => {
    const current = currentDraft.current;
    const pending = framingPhotoRef.current;
    const visit = editorVisit.current;
    if (!current || !pending || !visit || current.publishPending || publishingNow.current || finished.current
      || applyingFrame.current || !isPhotoSessionCurrent()) return;
    applyingFrame.current = true;
    setFramingSteps(0);
    const advance = () => setFramingSteps(completed => completed + 1);
    setPreparingPhoto(true);
    let prepared: Awaited<ReturnType<typeof preparePhoto>> | undefined;
    let detailPhoto: ReturnType<typeof draftPhoto>;
    let thumbnailPhoto: ReturnType<typeof draftPhoto>;
    try {
      prepared = await preparePhoto(pending.uri, 'ROUND', frame, advance, overlays);
      detailPhoto = await copyDraftPhotoVariant(accountId, prepared.file.uri, randomUUID(), 'detail');
      advance();
      thumbnailPhoto = await copyDraftPhotoVariant(accountId, prepared.thumbnail!.uri, randomUUID(), 'thumbnail');
      advance();
      const latest = currentDraft.current;
      if (editorVisit.current !== visit || framingPhotoRef.current !== pending || !isPhotoSessionCurrent()
        || !latest || !sameDraftPhoto(latest, current) || latest.publishPending || finished.current) {
        deleteDraftPhoto(detailPhoto);
        deleteDraftPhoto(thumbnailPhoto);
        return;
      }
      await commitDraft({ ...latest, photoName: pending.name, photoDetailName: detailPhoto.name,
        photoThumbnailName: thumbnailPhoto.name, photoFrame: frame, photoOverlays: overlays?.length ? overlays : undefined,
        photoUploadKey: randomUUID(), assetId: undefined, photoRejected: false });
      advance();
      if (pending.temporary && pending.name !== current.photoName) deleteDraftPhoto(draftPhoto(accountId, current.photoName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
      showFraming();
      setUnsavedPhoto(undefined);
      setSendError(undefined);
      setPhotoError(undefined);
    } catch (cause) {
      deleteDraftPhoto(detailPhoto);
      deleteDraftPhoto(thumbnailPhoto);
      if (editorVisit.current === visit) setPhotoError({ message: cause instanceof PhotoPreparationError
        ? cause.message
        : 'Couldn’t save this frame on your device. Free some space and try again.' });
    } finally {
      deletePhotoFile(prepared?.file);
      deletePhotoFile(prepared?.thumbnail);
      applyingFrame.current = false;
      setPreparingPhoto(false);
    }
  }, [accountId, commitDraft, isPhotoSessionCurrent, showFraming]);

  const editCurrentPhoto = useCallback(() => {
    const current = currentDraft.current;
    const photo = current && draftPhoto(accountId, current.photoName);
    if (!current || !photo || current.publishPending || pickingPhoto.current || publishingNow.current || finished.current) return;
    const frame = current.photoFrame ?? centeredPhotoFrame('legacy');
    setPhotoError(undefined);
    showFraming({ uri: photo.uri, name: photo.name, temporary: false, frame, overlays: current.photoOverlays });
  }, [accountId, showFraming]);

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
      return stillEditing() && latest && sameDraftPhoto(latest, current) && !latest.publishPending && !finished.current;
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
        if (!canSave()) {
          deleteDraftPhoto(photo);
          return;
        }
        showFraming({ uri: photo.uri, name: photo.name, temporary: true, frame: centeredPhotoFrame(randomUUID(), 'wide') });
      } catch (cause) {
        deleteDraftPhoto(photo);
        throw cause;
      }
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
  }, [accountId, backgroundBusy, restoringPhoto, isPhotoSessionCurrent, showFraming, templateId, templateUnresolved]);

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
  const sourceImage = draftPhoto(accountId, photoName)?.uri;
  const image = draftPhoto(accountId, photoDetailName)?.uri ?? sourceImage;
  const thumbnail = draftPhoto(accountId, draft.photoThumbnailName)?.uri ?? image;
  const questionIssue = questionDraftError(draft);
  const pendingIssue = pendingQuestionError(draft);
  const missingSavedPhoto = Boolean(photoName && !image && !draft.assetId);
  const photoIssue = draft.photoRejected ? 'Choose a different photo.' : missingSavedPhoto ? 'Choose your photo again to continue.'
    : image || draft.assetId ? undefined : 'Choose or take a photo.';
  const titleIssue = title.trim() ? undefined : 'Enter a round title.';
  const closingIssue = draft.publishPending ? undefined : deadlineIssue(draft.closesAt);
  const momentIssue = photoIssue ?? titleIssue ?? closingIssue;
  const canPreview = !momentIssue;
  const busy = stage !== undefined || photoBusy;
  const replacePhoto = !draft.publishPending && (draft.photoRejected || sendError?.next === 'replace' || (!image && !draft.assetId));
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
      editor.current?.revealHeader();
      if (!photoIssue && titleIssue) requestAnimationFrame(() => titleField.current?.focus());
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

  function openAudience() {
    setShowAudienceError(false);
    checkAudience();
    setChoosingAudience(true);
  }

  async function publish(reviewedAudience = false) {
    const attempt = currentDraft.current && { ...currentDraft.current };
    if (!sessionId || !attempt || (uploadKey && !attempt.assetId) || attempt.textRejected || photoBusy || pickingPhoto.current || publishingNow.current || finished.current) return;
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
      await showSendError(cause, phase);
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

    if (phase === 'sending' && problem.code === 'PHOTO_NOT_FOUND') {
      const next = { ...current, assetId: undefined, photoUploadKey: current.photoUploadKey ? randomUUID() : undefined, publishPending: false, publishRecipientIds: undefined };
      showDraft(next);
      await saveEdits(next);
      const stillAvailable = Boolean(draftPhoto(accountId, next.photoName));
      setSendError({
        message: stillAvailable ? 'The upload expired. Retry using the saved photo.'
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
  if (sentId) return <SentRound key={sentId} id={sentId} title={directReceipt?.title ?? background.roundTitle} sessionId={sessionId}
    onExit={() => { setDirectReceipt(undefined); background.clearResult(); }} />;
  if (background.pending) {
    const progress = background.progress;
    const reviewRequired = requiresAudienceReview(progress?.code);
    const replayRequired = progress?.code === 'IDEMPOTENCY_MISMATCH';
    const photoProgress = roundPhotoProgress(progress);
    return (
      <ScrollScreen accent="newRound">
        <GalleryBack onPress={() => exitScreen(router)} />
        <Header title={title || 'Sending round'} />
        <MomentPreview title={title} image={image} questions={questions} closesAt={draft.closesAt}
          uploaded={false} progress={photoProgress} />
        {progress?.error ? <Notice persistent transient tone={progress.outcome === 'unknown' ? 'info' : 'error'} message={progress.error} /> : null}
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
        {!progress?.terminal && !progress?.cancelling ? <Text style={styles.note}>You can leave this screen while your round sends.</Text> : null}
      </ScrollScreen>
    );
  }

  const header = <>
    <GalleryBack disabled={busy} onPress={() => exitScreen(router)} />
    <Header mainBanner={step === 'moment'} banner={step === 'send' || draft.publishPending ? undefined : 'newRound'} title={draft.publishPending ? 'Delivery unconfirmed' : step === 'send' ? title : 'New round'} />
  </>;
  const retryPhotoSave = photoError?.next === 'retry' ? unsavedPhoto : undefined;
  const photoNoticeAction = retryPhotoSave ? { label: 'Retry saving photo', onPress: () => pickPhoto(false, retryPhotoSave) }
    : photoError?.next === 'settings' ? { label: 'Open Settings', onPress: () => {
      void Linking.openSettings().catch(() => {
        setPhotoError({ message: 'Couldn’t open Settings. Open your device settings or choose a photo from your library.', next: 'settings' });
      });
    } } : undefined;
  const activeTransfer = uploadKey && draftTransfer?.key === uploadKey ? draftTransfer : undefined;
  const retryDraftPhoto = () => {
    if (activeTransfer?.renew) update({ photoUploadKey: randomUUID() });
    else setUploadAttempt(previous => previous + 1);
  };
  const uploadFeedback = activeTransfer?.failed ? <Notice message={activeTransfer.label}
    action={activeTransfer.replace ? { label: 'Choose a different photo', onPress: () => pickPhoto(false) }
      : { label: 'Retry upload', onPress: retryDraftPhoto }} />
    : draft.assetId ? <PhotoUploadedStatus /> : uploadKey ? <View style={styles.uploadStatus}>
      <Text accessibilityLiveRegion="polite" style={styles.caption}>{activeTransfer?.label ?? 'Preparing upload…'}</Text>
      <PhotoProgressBar label={activeTransfer?.label ?? 'Preparing upload…'} percent={activeTransfer?.percent} showPercent />
    </View> : null;
  const photoFeedback = preparingPhoto
    ? <Text accessibilityLiveRegion="polite" style={styles.note}>Saving photo to draft…</Text>
    : photoError ? <Notice message={photoError.message} action={photoNoticeAction} /> : uploadFeedback;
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

  if (framingPhoto) return <PhotoFramingEditor uri={framingPhoto.uri} initialFrame={framingPhoto.frame} initialOverlays={framingPhoto.overlays}
    busy={preparingPhoto} percentPrepared={Math.floor(framingSteps * 100 / framingStepCount)} error={photoError?.message} onCancel={cancelFraming} onApply={applyFraming} />;

  if (step === 'questions') {
    return <Screen accent="newRound">
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} onChange={update}
        header={<>
          {header}
          {saveWarning}
          <Text accessibilityRole="header" style={styles.heading}>Questions</Text>
          {draft.textRejected ? <Notice message={rejectedTextMessage} /> : null}
          {templateStatus}
          <TemplatePickerButton disabled={busy} onPress={() => router.push({ pathname: '/templates', params: { picker: '1' } })} />
        </>}
        footer={<>
          {canPreview
            ? <Button label="Preview and send" disabled={busy} onPress={() => finishEditingQuestions('send')} />
            : <Button label="Back to moment" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          <Button label="Save as template" variant="secondary" disabled={busy || !sessionId} onPress={editAsTemplate} />
          {canPreview ? <Button label="Back" icon="arrow-back" variant="ghost" disabled={busy}
            onPress={() => finishEditingQuestions(returnFromQuestions.current)} /> : null}
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery' : draft.audienceReviewRequired ? 'Review audience'
    : hasRecipients ? 'Review and send' : 'Choose friends';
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
      ? <Button label="View audience" icon="lock-closed-outline" variant="ghost" disabled={busy} onPress={openAudience} />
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

  if (step === 'moment') return <>
    <Screen tab accent="newRound" mainAccent>
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} onChange={update}
        header={<>
          {header}
          {saveWarning}
          {templateStatus}
          <MomentFields title={title} image={preparingPhoto ? unsavedPhoto ?? thumbnail : thumbnail}
            uploaded={Boolean(draft.assetId)} photoFeedback={photoFeedback} preparing={preparingPhoto}
            titleRef={titleField} photoRequiredError={!preparingPhoto && !photoError && (showMomentErrors || missingSavedPhoto)
              ? photoIssue : undefined}
            titleFeedback={draft.textRejected ? rejectedTextMessage : showMomentErrors ? titleIssue : undefined} busy={busy}
            setTitle={(value) => update({ title: value })} pickPhoto={pickPhoto} onAdjust={editCurrentPhoto} />
          <RoundDeadlineField value={draft.closesAt} error={deadlineError ?? (showMomentErrors ? closingIssue : undefined)}
            disabled={busy || publishPending} onChange={(closesAt) => {
              setDeadlineError(undefined);
              update({ closesAt });
            }} />
          <View style={styles.questionsHeading}>
            <Text accessibilityRole="header" style={styles.heading}>Questions</Text>
            {!questions.length && !draft.pendingPrompt && <Text style={styles.caption}>Choose a set of prompts or write your own.</Text>}
          </View>
          <TemplatePickerButton disabled={busy || publishPending}
            onPress={() => router.push({ pathname: '/templates', params: { picker: '1' } })} />
        </>}
        footer={<>
          <Button label="Choose friends" testID={testIds.draft.continue} disabled={busy || templateUnresolved}
            onPress={() => {
              if (!validateMoment()) return;
              finishEditingQuestions('send');
              openAudience();
            }} />
        </>}
      />
      {templateDialog}
    </Screen>
    <ComposerTabBar disabled={busy} />
  </>;

  if (choosingAudience) {
    const { scrollFooter, measureViewport, measureFooter } = audienceFooterLayout;
    const actions = (
      <View onLayout={measureFooter} style={styles.measuredFooter}>
        <ActionFooter pinned>
          {audience ? <AudienceCount count={audience.length} remaining={remaining} /> : audienceState === 'checking'
            ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Checking audience…</Text> : null}
          {showAudienceError && !audienceIssue && !hasRecipients && <FieldError message="Choose at least one friend." />}
          {uploadKey ? uploadFeedback : null}
          <Button label={draft.publishPending ? 'Back to delivery' : 'Send round'} testID={testIds.draft.send}
            disabled={busy || Boolean(uploadKey) || (!draft.publishPending && (audienceState === 'checking' || templateUnresolved || draft.textRejected))}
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
              <GalleryBack onPress={() => setChoosingAudience(false)} />
              <Header banner="audience" title={draft.audienceReviewRequired ? 'Review audience' : 'Send to'} />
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
      <MomentPreview title={title} image={preparingPhoto ? unsavedPhoto ?? image : image} questions={questions}
        closesAt={draft.closesAt}
        uploaded={Boolean(draft.assetId)} progress={preparingPhoto ? { label: 'Saving photo to draft…' } : undefined}
        momentActions={<View style={styles.previewMediaActions}>
          {uploadFeedback}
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

function SentRound({ id, title, sessionId, onExit }: { id: string; title?: string; sessionId?: string | null; onExit: () => void }) {
  const router = useRouter();
  const styles = useStyles();
  const [invited, setInvited] = useState<number>();
  useEffect(() => { AccessibilityInfo.announceForAccessibility('Round sent'); }, []);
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
    <Bulletin title="Round sent" fill={bannerFills.newRound.main} art={
      <Animated.View entering={sentStar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Sticker kind="star" size={74} />
      </Animated.View>
    } />
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    {invited !== undefined ? <Text style={styles.note}>{invited} {invited === 1 ? 'friend invited' : 'friends invited'}.</Text> : null}
    <Button label="Go to My rounds" onPress={myRounds} />
    <Button label="View round" variant="secondary" onPress={() => {
      onExit(); router.replace({ pathname: '/round/[id]', params: { id } });
    }} />
  </ScrollScreen>;
}

function MomentFields({ title, image, uploaded, photoFeedback, photoRequiredError, titleFeedback, titleRef, busy, preparing, setTitle, pickPhoto, onAdjust }: {
  title: string;
  image?: string;
  uploaded: boolean;
  photoFeedback: ReactNode;
  photoRequiredError?: string;
  titleRef: Ref<ComponentRef<typeof TextInput>>;
  preparing: boolean;
  titleFeedback?: string;
  busy: boolean;
  setTitle: (value: string) => void;
  pickPhoto: (camera: boolean) => void;
  onAdjust: () => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.momentFields}>
      <View style={styles.photoField}>
        {image ? <View style={styles.photoChoice}>
          <DraftPhotoPreview uri={image} label="Selected round photo" compact
            progress={preparing ? { label: 'Saving photo to draft…' } : undefined} />
          <View style={styles.photoChoiceLabel}><Text style={styles.photoLabel}>Round photo</Text>
            <Button label="Edit photo" icon="crop-outline" variant="ghost" disabled={busy} onPress={onAdjust} />
          </View>
        </View> : <Text style={styles.photoLabel}>Round photo (required)</Text>}
        {photoFeedback}
        <ButtonRow>
          <Button testID={testIds.draft.choosePhoto} label={image || uploaded ? 'Change photo' : 'Choose photo'}
            icon="images-outline" variant="secondary" disabled={busy} onPress={() => pickPhoto(false)} />
          <Button label="Take photo" icon="camera-outline" variant="secondary" disabled={busy} onPress={() => pickPhoto(true)} />
        </ButtonRow>
        <View style={styles.photoHelp}>
          {photoRequiredError && <FieldError message={photoRequiredError} />}
          <Text style={styles.caption}>Ask everyone pictured before sharing with your invited friends.</Text>
        </View>
      </View>
      <TextField ref={titleRef} testID={testIds.draft.title} label="Round title" required value={title} onChangeText={setTitle}
        placeholder="Friday pizza night" maxLength={80} editable={!busy} error={titleFeedback} />
    </View>
  );
}

function DraftPhotoPreview({ uri, label, compact = false, progress }: {
  uri: string; label: string; compact?: boolean; progress?: PhotoProgress;
}) {
  const styles = useStyles();
  const { dimensions } = usePhotoSize(uri);
  const [availableWidth, setAvailableWidth] = useState(0);
  const aspect = compact ? 1 : roundPhotoAspectRatio;
  const width = dimensions && Math.min(availableWidth, availableWidth / aspect * dimensions.width / dimensions.height);
  return <View style={compact ? styles.selectedPhoto : styles.previewPhoto}
    onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)}>
    {dimensions && width ? <CropPreview uri={uri} dimensions={dimensions} crop={{ x: 0, y: 0, ...dimensions }}
      width={width} cornerRadius={compact ? radius.control : radius.surface} label={label} />
      : <Image source={{ uri }} accessible accessibilityLabel={label} resizeMode="contain" style={styles.loadingPhoto} />}
    {progress && <View pointerEvents="none" style={styles.photoProgressOverlay}>
      <PhotoProgressBar {...progress} overlay />
    </View>}
  </View>;
}

function MomentPreview({ title, image, questions, closesAt, uploaded, progress, momentActions, questionsAction }: {
  title: string;
  image?: string;
  questions: Question[];
  closesAt?: string;
  uploaded: boolean;
  progress?: PhotoProgress;
  momentActions?: ReactNode;
  questionsAction?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.previewSections}>
      <View style={styles.previewMedia}>
        {image ? <DraftPhotoPreview uri={image} label={`Photo for ${title}`} />
          : !progress && <Text style={styles.caption}>{uploaded ? 'Photo is ready to send.' : 'Choose your photo again to send this round.'}</Text>}
        {progress && <PhotoProgressSummary {...progress} />}
        <Text style={styles.note}>Voting closes {closesAt ? `on ${deadlineLabel(closesAt)}` : deadlineLabel()}</Text>
        {momentActions}
      </View>
      <View style={styles.previewQuestions}>
        <SectionHeading title="Questions" action={questionsAction} />
        {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  previewSections: { gap: spacing.lg },
  previewMedia: { gap: spacing.sm },
  previewQuestions: { gap: spacing.sm },
  previewMediaActions: { alignItems: 'flex-start' },
  photoProgressOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  loadingPhoto: { width: '100%', height: '100%', borderRadius: radius.surface },
  previewPhoto: { width: '100%', aspectRatio: roundPhotoAspectRatio, alignItems: 'center', justifyContent: 'center' },
  momentFields: { gap: spacing.md, marginBottom: spacing.sm },
  photoField: { gap: spacing.sm },
  photoHelp: { gap: spacing.xs },
  photoChoice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  uploadStatus: { gap: spacing.xs },
  photoChoiceLabel: { flex: 1, alignItems: 'flex-start' },
  photoLabel: { ...typography.item, color: colors.ink },
  selectedPhoto: { width: 76, height: 76, borderRadius: radius.control, overflow: 'hidden', backgroundColor: colors.inset, alignItems: 'center', justifyContent: 'center' },
  heading: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  questionsHeading: { gap: spacing.xs, marginBottom: spacing.sm },
  audienceLayout: { flex: 1 },
  measuredFooter: { flexShrink: 0 },
  audienceHeading: { ...typography.body, color: colors.ink, marginTop: spacing.sm },
  caption: { ...typography.caption, color: colors.muted },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink },
}));
