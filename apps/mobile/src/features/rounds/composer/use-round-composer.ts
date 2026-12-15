import { useRoundDraft } from './use-round-draft';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { useProductAnalytics } from '@/product-analytics';
import { BackHandler, Image, type TextInput } from 'react-native';
import { type Round } from '@howuliking/api-client';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { clearPicker, pickForEditor, recoveredPhoto } from '@/picker-recovery';
import { samePrompts, useTemplateSelection } from './use-template-selection';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { useFooterLayout } from '@/design-system/ui';
import { isApiSessionCurrent } from '@/api';
import { type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { useAudience } from '@/features/rounds/recipient-picker';
import { useData, useSession } from '@/state';
import { copyDraftPhoto, deleteDraftPhoto, draftPhoto, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { type RoundDeliveryOutcome, type RoundDeliveryStage } from '@/features/rounds/round-delivery';
import { useRoundUpload } from '@/round-upload';
import { centeredPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { type RoundPhotoEditorHandle } from '@/features/rounds/round-photo-editor';
import type { PhotoOverlay } from '@/photo-overlays';

const noRecipients: string[] = [];
type SendError = { message: string; next: 'upload' | 'replace' | 'send'; outcome?: RoundDeliveryOutcome };
type PhotoError = { message: string; next?: 'retry' | 'settings' };

export function useRoundComposer(accountId: string) {
  const router = useRouter();
  const { resumePicker } = useLocalSearchParams<{ resumePicker?: string }>();
  const { publishDemoRound } = useData();
  const { sessionId, demoMode } = useSession();
  const background = useRoundUpload();
  const { record, currentGrant } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const {
    draft, getCurrentDraft, loadFailed, retryLoad, retrySave, saveFailed, setSaveFailed,
    saveEdits, commitDraft,
  } = useRoundDraft(accountId);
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
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const pickingPhoto = useRef(false);
  const editorVisit = useRef<object>(undefined);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const restoringPhoto = Boolean(resumePicker && sessionId && resumePicker !== handledPicker);
  const photoBusy = choosingPhoto || restoringPhoto || preparingPhoto;
  const draftLoaded = Boolean(draft);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.showReceipt);
  const revealDeadlineError = draft?.step === 'moment' && Boolean(deadlineError) && !backgroundBusy;
  useEffect(() => {
    if (!revealDeadlineError) return;
    const frame = requestAnimationFrame(() => editor.current?.revealFooter());
    return () => cancelAnimationFrame(frame);
  }, [revealDeadlineError]);

  useFocusEffect(useCallback(() => {
    editorVisit.current = {};
    return () => { editorVisit.current = undefined; };
  }, []));

  const editableDraft = useCallback(() => {
    const current = getCurrentDraft();
    if (!current || current.publishPending || restoringPhoto || publishingNow.current || pickingPhoto.current || finished.current) return;
    return current;
  }, [getCurrentDraft, restoringPhoto]);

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
    void saveEdits(next);
  }, [editableDraft, saveEdits]);

  const closeAudience = useCallback(() => {
    if (fromComposer.current) update({ step: 'moment' });
    setChoosingAudience(false);
  }, [update]);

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

  const isPhotoSessionCurrent = useCallback(
    () => demoMode || !sessionId || isApiSessionCurrent(sessionId),
    [demoMode, sessionId],
  );

  const updatePhotoEdits = useCallback((frame: PhotoFrame, overlays: PhotoOverlay[]) => {
    const current = getCurrentDraft();
    if (!current || !current.photoName || current.publishPending || publishingNow.current || pickingPhoto.current
      || finished.current || !isPhotoSessionCurrent()) return;
    const next = { ...current, photoFrame: frame, photoOverlays: overlays.length ? overlays : undefined,
      photoDetailName: undefined, photoThumbnailName: undefined, assetId: undefined, photoRejected: false };
    setSendError(undefined);
    void saveEdits(next).then(saved => {
      if (!saved) return;
      deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
    });
  }, [accountId, getCurrentDraft, isPhotoSessionCurrent, saveEdits]);

  const pickPhoto = useCallback(async (camera: boolean, retryUri?: string, restoreId?: string) => {
    const current = getCurrentDraft();
    const visit = editorVisit.current;
    if (!current || backgroundBusy || pickingPhoto.current || publishingNow.current || finished.current ||
        !visit || (restoringPhoto && !restoreId) || (current.publishPending && !restoreId)) return;
    pickingPhoto.current = true;
    setChoosingPhoto(true);
    const stillEditing = () => editorVisit.current === visit && isPhotoSessionCurrent();
    const canSave = () => {
      const latest = getCurrentDraft();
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
  }, [accountId, backgroundBusy, commitDraft, getCurrentDraft, restoringPhoto, isPhotoSessionCurrent, templateId, templateUnresolved]);

  useFocusEffect(useCallback(() => {
    if (!restoringPhoto || !resumePicker || !draftLoaded || backgroundBusy) return;
    let current = true;
    void Promise.resolve().then(() => { if (current) return pickPhoto(false, undefined, resumePicker); });
    return () => { current = false; };
  }, [restoringPhoto, resumePicker, draftLoaded, backgroundBusy, pickPhoto]));

  return {
    router, selection, publishDemoRound, sessionId, demoMode, background, record,
    currentGrant, draft, fromComposer, choosingAudience, setChoosingAudience,
    audienceFooterLayout, showMomentErrors, setShowMomentErrors, deadlineError,
    setDeadlineError, showQuestionErrors, setShowQuestionErrors, showAudienceError,
    setShowAudienceError, editor, titleField, captionField, audience, audienceState,
    audienceIssue, remaining, checkAudience, loadFailed, retryLoad, retrySave,
    saveFailed, setSaveFailed, stage, setStage, sendError, setSendError, directReceipt,
    setDirectReceipt, photoError, setPhotoError, unsavedPhoto, photoEditor, collapsePhoto,
    photoGesturing, setPhotoGesturing, preparingPhoto,
    getCurrentDraft, finished, publishingNow,
    pickingPhoto, returnFromQuestions, photoBusy, templateUnresolved,
    publishPending, saveEdits, commitDraft, update, closeAudience,
    updatePhotoEdits, pickPhoto, accountId,
  };
}

export type ComposerState = ReturnType<typeof useRoundComposer>;
