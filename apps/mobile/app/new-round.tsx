import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useProductAnalytics } from '@/product-analytics';
import { Alert, FlatList, Image, Keyboard, Linking, Pressable, ScrollView, Share, Text, View, useWindowDimensions } from 'react-native';
import { ResponseError, type Round } from '@howuliking/api-client';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { clearPicker, pickForEditor, recoveredPhoto } from '@/picker-recovery';
import { useFocusEffect, Redirect, useRouter, useLocalSearchParams } from 'expo-router';
import { Button, ButtonRow, FormField, Header, Notice, Screen, ScrollScreen, SearchField, TextField } from '@/components/ui';
import { DoneButton } from '@/components/done-button';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { TemplatesApi } from '@howuliking/api-client';
import { createOrRetryTemplate, type TemplateAttempt } from '@/save-template';
import { api, createApiConfiguration, isApiSessionCurrent, newIdempotencyKey, type Question, type Template } from '@/api';
import { describeApiError } from '@/api-errors';
import { QuestionEditor } from '@/components/question-editor';
import { appendPendingQuestion, pendingQuestionError, questionDraftError } from '@/question-draft';
import { PageControls, templateRow, useDirectory } from '@/use-directory';
import { RecipientPicker, useAudience } from '@/components/recipient-picker';
import { RoundSendFooter } from '@/components/round-send-footer';
import { themedStyles, radius, roundPhotoAspectRatio, spacing, typography, useColors } from '@/theme';
import { useData, useSession } from '@/state';
import { clearRoundDraft, copyDraftPhoto, deleteDraftPhoto, draftPhoto, readRoundDraft, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { recipientsForRoundSend, sendRoundDraft, type RoundDeliveryStage } from '@/round-delivery';
import { testIds } from '@/test-ids';
import { useRoundUpload } from '@/round-upload';

const noRecipients: string[] = [];
type SendError = { message: string; next: 'upload' | 'replace' | 'send' };
type PhotoError = { message: string; next?: 'retry' | 'settings' };
type TemplateSave = { status: 'saving' | 'saved' } | { status: 'error'; message: string };
type TemplateRequest = { id: string; revision: number; status: 'resolved' | 'error' };
const rejectedTextMessage = 'Edit the title or questions to focus on things and experiences.';

function samePrompts(left: Question[], right: Question[]) {
  return left.length === right.length && left.every(({ prompt }, index) => prompt === right[index].prompt);
}

function blankDraft(): RoundDraft {
  return {
    title: '', questions: [], friendIds: [], groupIds: [], step: 'moment',
    idempotencyKey: newIdempotencyKey(),
  };
}

export default function NewRound() {
  const { user, loading } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/new-round' } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  return <RoundDraft key={user.id} accountId={user.id} />;
}

function RoundDraft({ accountId }: { accountId: string }) {
  const router = useRouter();
  const styles = useStyles();
  const { templateId, resumePicker } = useLocalSearchParams<{ templateId?: string; resumePicker?: string }>();
  const { templates: demoTemplates } = useData();
  const { sessionId, demoMode } = useSession();
  const background = useRoundUpload();
  const { record } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const [draft, setDraft] = useState<RoundDraft>();
  const [choosingAudience, setChoosingAudience] = useState(false);
  const { audience, remaining, issue: audienceIssue, retry: checkAudience } = useAudience(
    { friendIds: draft?.friendIds ?? noRecipients, groupIds: draft?.groupIds ?? noRecipients }, undefined, choosingAudience);
  const { fontScale } = useWindowDimensions();
  const composerScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [photoError, setPhotoError] = useState<PhotoError>();
  const [unsavedPhoto, setUnsavedPhoto] = useState<string>();
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [choosingPhoto, setChoosingPhoto] = useState(false);
  const [handledPicker, setHandledPicker] = useState<string>();
  const [dialog, setDialog] = useState<'choose' | 'save' | Template>();
  const [templateSearch, setTemplateSearch] = useState('');
  const templatePage = useDirectory('templates', templateSearch, dialog === 'choose');
  const [templateRequest, setTemplateRequest] = useState<TemplateRequest>();
  const [templateRevision, setTemplateRevision] = useState(0);
  const templateAttempt = useRef<TemplateAttempt | null>(null);
  const [templateSave, setTemplateSave] = useState<TemplateSave>();
  const currentDraft = useRef<RoundDraft>(undefined);
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const pickingPhoto = useRef(false);
  const editorVisit = useRef<object>(undefined);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const restoringPhoto = Boolean(resumePicker && sessionId && resumePicker !== handledPicker);
  const photoBusy = choosingPhoto || restoringPhoto;
  const templateSettled = templateRequest?.id === templateId && templateRequest?.revision === templateRevision;
  const templateUnresolved = Boolean(templateId && (!templateSettled || templateRequest?.status === 'error'));
  const draftLoaded = Boolean(draft);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.roundId);
  const saveEdits = useCallback((next: RoundDraft) =>
    saveRoundDraft(accountId, next).then(() => setSaveFailed(false), () => setSaveFailed(true)),
  [accountId]);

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
    if (next.title !== current.title || !samePrompts(next.questions, current.questions)) next.textRejected = false;
    showDraft(next);
    void saveEdits(next);
  }, [restoringPhoto, saveEdits, showDraft]);

  const chooseTemplate = useCallback((template: Template) => {
    const current = currentDraft.current;
    if (!current || current.publishPending || publishingNow.current || pickingPhoto.current || finished.current) return;
    if (!current.pendingPrompt?.trim() && samePrompts(current.questions, template.questions)) {
      setDialog(undefined);
    } else if (current.questions.length || current.pendingPrompt?.trim()) {
      setDialog(template);
    } else {
      record('TEMPLATE_APPLIED');
      update({ questions: template.questions });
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
        const template = demoMode ? demoTemplates.find(item => item.id === id)
          : templateRow(await api.clients(sessionId!).templates.getTemplate({ id }, { signal: request.signal }));
        if (request.signal.aborted || pickingPhoto.current || (sessionId && !isApiSessionCurrent(sessionId))) return;
        if (!template || template.id !== id) throw new Error('Template unavailable');
        chooseTemplate(template);
        setTemplateRequest({ id, revision: templateRevision, status: 'resolved' });
      } catch {
        if (!request.signal.aborted) setTemplateRequest({ id, revision: templateRevision, status: 'error' });
      }
    }
    void resolveTemplate();
    return () => request.abort();
  }, [backgroundBusy, chooseTemplate, draftLoaded, photoBusy, publishPending, stage, templateId, templateRevision,
    templateSettled, sessionId, demoMode, demoTemplates]);

  const pickPhoto = useCallback(async (camera: boolean, retryUri?: string, restoreId?: string) => {
    const current = currentDraft.current;
    const visit = editorVisit.current;
    if (!current || backgroundBusy || pickingPhoto.current || publishingNow.current || finished.current ||
        !visit || (restoringPhoto && !restoreId) || (current.publishPending && !restoreId)) return;
    pickingPhoto.current = true;
    setChoosingPhoto(true);
    const stillEditing = () => editorVisit.current === visit && (!sessionId || isApiSessionCurrent(sessionId));
    const canSave = () => stillEditing() && currentDraft.current === current;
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
        await commitDraft({ ...current, photoName: photo.name, assetId: undefined, photoRejected: false });
      } catch (cause) {
        deleteDraftPhoto(photo);
        throw cause;
      }
      deleteDraftPhoto(draftPhoto(accountId, current.photoName));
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
  }, [accountId, backgroundBusy, commitDraft, restoringPhoto, sessionId, templateId, templateUnresolved]);

  useFocusEffect(useCallback(() => {
    if (!restoringPhoto || !resumePicker || !draftLoaded || backgroundBusy) return;
    let current = true;
    void Promise.resolve().then(() => { if (current) return pickPhoto(false, undefined, resumePicker); });
    return () => { current = false; };
  }, [restoringPhoto, resumePicker, draftLoaded, backgroundBusy, pickPhoto]));

  if (!draft || background.loading) {
    return (
      <ScrollScreen>
        <Header title="New round" right={<DoneButton label="Close" />} />
        {background.loading && background.progress?.error ? <Notice tone="error" message={background.progress.error}
          action={{ label: 'Retry loading upload', onPress: background.retry }} />
          : loadFailed ? <Notice tone="error" message="Couldn’t open the saved draft."
          action={{ label: 'Retry loading draft', onPress: () => {
            setLoadFailed(false);
            setLoadAttempt((previous) => previous + 1);
          } }} /> : <Text accessibilityLiveRegion="polite" style={styles.note}>Loading draft…</Text>}
      </ScrollScreen>
    );
  }

  const { title, photoName, questions, friendIds, groupIds, step } = draft;
  const image = draftPhoto(accountId, photoName)?.uri;
  const questionIssue = questionDraftError(draft);
  const hasQuestions = !questionIssue;
  const pendingQuestionBlocked = Boolean(pendingQuestionError(draft));
  const canPreview = Boolean((image || draft.assetId) && title.trim());
  const busy = stage !== undefined || photoBusy;
  const replacePhoto = !draft.publishPending && (draft.photoRejected || sendError?.next === 'replace' || (!image && !draft.assetId));
  const retryUpload = sendError?.next === 'upload';
  const hasRecipients = Boolean(audience?.length);

  function editQuestions(from: 'moment' | 'send') {
    returnFromQuestions.current = from;
    update({ step: 'questions' });
  }

  function finishEditingQuestions(step: 'moment' | 'send') {
    const current = currentDraft.current;
    const ready = current && appendPendingQuestion(current, randomUUID);
    if (ready) update({ ...ready, step: step === 'send' && questionDraftError(ready) ? 'moment' : step });
  }

  async function saveTemplate(name: string) {
    const current = currentDraft.current;
    if (!sessionId || !current || questionDraftError(current) || templateSave?.status === 'saving') return;
    const ready = appendPendingQuestion(current, randomUUID);
    if (!ready) return;
    if (current.pendingPrompt !== undefined) update(ready);
    setDialog(undefined);
    setTemplateSave({ status: 'saving' });
    try {
      const client = new TemplatesApi(createApiConfiguration({ sessionId }));
      await createOrRetryTemplate(client, { name, questions: ready.questions.map(q => q.prompt.trim()) }, templateAttempt);
      setTemplateSave({ status: 'saved' });
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t save the template. Try again.');
      setTemplateSave({ status: 'error', message: problem.status === undefined
        ? 'Couldn’t confirm the template was saved. Try saving again.' : problem.message });
    }
  }

  async function showPublished(round: Round, share: boolean) {
    finished.current = true;
    await clearRoundDraft(accountId).catch(() => {});
    if (sessionId && isApiSessionCurrent(sessionId)) {
      router.replace({ pathname: '/round/[id]', params: { id: round.id } });
      if (share && round.shareUrl) {
        void Share.share({ message: round.shareUrl }).catch(() => {
          Alert.alert('Couldn’t open sharing', 'Use Share invite link from the round to try again.');
        });
      }
    }
  }

  async function publish() {
    const attempt = currentDraft.current;
    if (!sessionId || !attempt || attempt.textRejected || photoBusy || pickingPhoto.current || publishingNow.current || finished.current) return;
    const recipients = recipientsForRoundSend(attempt, audience);
    if (!recipients || (!attempt.publishPending && (replacePhoto || !canPreview || !hasQuestions || templateUnresolved))) return;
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
        save: (fields) => commitDraft({ ...attempt, ...recipients, ...fields }),
        publish: (assetId) => api.createRound({
          title: attempt.title.trim(), assetId, questions: attempt.questions,
          ...recipients, idempotencyKey: attempt.idempotencyKey,
        }, sessionId),
        setStage: (value) => {
          phase = value;
          setStage(value);
        },
      });
      await showPublished(result.round, !result.recovered);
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
    if (phase === 'sending' && problem.code === 'TEXT_FLAGGED') {
      const next = { ...current, publishPending: false, textRejected: true };
      showDraft(next);
      await saveEdits(next);
      return;
    }

    if (phase === 'sending' && problem.code === 'PHOTO_NOT_FOUND') {
      const next = { ...current, assetId: undefined, publishPending: false };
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
    if (phase === 'sending' && problem.code !== 'IDEMPOTENCY_MISMATCH'
      && problem.status !== undefined && problem.status >= 400 && problem.status < 500
      && ![401, 403, 408, 429].includes(problem.status)) {
      const next = { ...current, publishPending: false };
      if (problem.code === 'ROUND_UNAVAILABLE') next.idempotencyKey = newIdempotencyKey();
      showDraft(next);
      await saveEdits(next);
    }
    setSendError({ message: problem.code === 'IDEMPOTENCY_MISMATCH'
      ? 'An earlier version was already sent. Check delivery to open that round.'
      : currentDraft.current?.publishPending && problem.status === undefined
        ? 'Couldn’t confirm delivery. Your photo is uploaded. Check delivery to see whether the round was sent.'
      : problem.message, next: 'send' });
  }

  async function finishBackgroundDraft() {
    try {
      const code = background.progress?.code;
      if (code === 'TEXT_FLAGGED') await commitDraft({ ...draft!, textRejected: true });
      if (code === 'PHOTO_FLAGGED' || code === 'INVALID_PHOTO' || code === 'IMAGE_TOO_LARGE') {
        await commitDraft({ ...draft!, photoRejected: true });
      }
      if (code === 'IDEMPOTENCY_MISMATCH' && sessionId) {
        const sent = await api.publishedRound(draft!.idempotencyKey, sessionId);
        await background.cancel();
        await showPublished(sent, false);
        return;
      }
      await background.cancel();
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the saved send. Try again.');
      setSendError({ message: problem.message, next: 'send' });
    }
  }

  if (background.pending || background.roundId) {
    const progress = background.progress;
    return (
      <ScrollScreen>
        <Header title={background.roundId ? 'New round' : title || 'New round'} right={<DoneButton label="Close" />} />
        {background.roundId ? <>
          <Notice tone="success" message="Round sent." />
          <Button label="View round" onPress={() => {
            const id = background.roundId!;
            background.clearResult();
            router.replace({ pathname: '/round/[id]', params: { id } });
          }} />
          <Button label="Start another round" variant="secondary" onPress={() => {
            background.clearResult();
            currentDraft.current = blankDraft();
            setDraft(currentDraft.current);
          }} />
        </> : <>
          <MomentPreview title={title} image={image} questions={questions} uploaded={false} />
          {progress?.error ? <Notice tone="error" message={progress.error} /> : null}
          {progress?.message ? <Text accessibilityLiveRegion="polite" style={styles.note}>{progress.message}</Text> : null}
          {sendError?.message ? <Notice tone="error" message={sendError.message} /> : null}
          {progress?.error && !progress.terminal && !progress.retryScheduled
            ? <Button label={progress.cancelling ? 'Check cancellation' : 'Retry upload'}
                testID={testIds.draft.send} onPress={background.retry} /> : null}
          {!progress?.cancelling && <Button label={progress?.terminal ? 'Return to draft' : 'Cancel send'}
            variant="secondary" onPress={finishBackgroundDraft} />}
          {!progress?.terminal && !progress?.cancelling ? <Text style={styles.note}>You can leave this screen while your round sends.</Text> : null}
        </>}
      </ScrollScreen>
    );
  }

  const header = <Header title={step === 'send' ? title : 'New round'} right={<DoneButton label="Close" disabled={busy} />} />;
  const retryPhotoSave = photoError?.next === 'retry' ? unsavedPhoto : undefined;
  const photoNoticeAction = retryPhotoSave ? { label: 'Retry saving photo', onPress: () => pickPhoto(false, retryPhotoSave) }
    : photoError?.next === 'settings' ? { label: 'Open Settings', onPress: () => {
      void Linking.openSettings().catch(() => {
        setPhotoError({ message: 'Couldn’t open Settings. Open your device settings or choose a photo from your library.', next: 'settings' });
      });
    } } : undefined;
  const photoFeedback = preparingPhoto
    ? <Text accessibilityLiveRegion="polite" style={styles.note}>Saving photo to draft…</Text>
    : <Notice message={photoError?.message ?? (photoName && !image && !draft.assetId ? 'Choose your photo again to continue.' : '')}
      action={photoNoticeAction} />;
  const saveWarning = saveFailed ? <Notice message="Couldn’t save your latest edits. Keep this screen open and try again."
    action={busy ? undefined : { label: 'Retry saving draft', onPress: () => {
      if (currentDraft.current) void saveEdits(currentDraft.current);
    } }} /> : null;
  const templateDialog = dialog && (
    <Dialog scroll={dialog !== 'choose'} title={dialog === 'choose' ? 'Use a template' : dialog === 'save' ? 'Save as template' : 'Replace questions?'}
      onClose={() => setDialog(undefined)}>
      {dialog === 'choose' ? <>
        <SearchField label="Search templates" value={templateSearch} onChangeText={setTemplateSearch} maxLength={120} />
        <FlatList style={styles.templateList} data={templatePage.items}
          keyboardShouldPersistTaps="handled" keyExtractor={item => item.id} onEndReached={templatePage.more}
          renderItem={({ item }) => <Button label={item.name} variant="secondary" onPress={() => chooseTemplate(templateRow(item))} />}
          ListFooterComponent={<PageControls page={templatePage} />}
          ListEmptyComponent={!templatePage.loading && !templatePage.error ? <Text style={styles.note}>No matching templates.</Text> : undefined}
        />
      </> : dialog === 'save'
        ? <DialogPrompt label="Template name" submitLabel="Save template" maxLength={80} onSubmit={saveTemplate} />
        : <>
          <Text style={styles.note}>Use the questions from {dialog.title} in this draft?</Text>
          <Button label="Replace questions" onPress={() => {
            record('TEMPLATE_APPLIED');
            update({ questions: dialog.questions, pendingPrompt: undefined });
            setDialog(undefined);
          }} />
          <Button label="Keep draft questions" variant="secondary" onPress={() => setDialog(undefined)} />
        </>}
    </Dialog>
  );
  const templateStatus = templateId && templateUnresolved && !draft.publishPending ? templateSettled ? <>
    <Notice message="Couldn’t open this template."
      action={busy ? undefined : { label: 'Retry', onPress: () => setTemplateRevision(v => v + 1) }} />
    <Button label="Keep draft questions" variant="secondary" disabled={busy}
      onPress={() => setTemplateRequest({ id: templateId, revision: templateRevision, status: 'resolved' })} />
  </> : <Text accessibilityLiveRegion="polite" style={styles.note}>Loading template…</Text> : null;

  if (step === 'questions') {
    return <Screen>
      <QuestionEditor draft={draft} disabled={busy} contentStyle={styles.content} onChange={update}
        header={<>
          {header}
          {saveWarning}
          <Text accessibilityRole="header" style={styles.heading}>Questions</Text>
          {draft.textRejected ? <Notice message={rejectedTextMessage} /> : null}
          {templateStatus}
          <Button label="Use a template" disabled={busy} onPress={() => setDialog('choose')} variant="secondary" />
        </>}
        footer={<>
          {canPreview
            ? <Button label="Preview and send" disabled={busy || !hasQuestions} onPress={() => finishEditingQuestions('send')} />
            : <Button label="Back to moment" disabled={busy || pendingQuestionBlocked} onPress={() => finishEditingQuestions('moment')} />}
          {templateSave?.status === 'saved' ? <Notice tone="success" message="Template saved." /> : null}
          {templateSave?.status === 'error' ? <Notice message={templateSave.message} /> : null}
          <Button label={templateSave?.status === 'saving' ? 'Saving template…' : 'Save as template'} variant="secondary"
            disabled={busy || !sessionId || !hasQuestions || templateSave?.status === 'saving'} onPress={() => setDialog('save')} />
          {canPreview ? <Button label="Back" icon="arrow-back" variant="ghost" disabled={busy || pendingQuestionBlocked}
            onPress={() => finishEditingQuestions(returnFromQuestions.current)} /> : null}
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery'
    : retryUpload ? 'Retry upload' : sendError ? 'Retry send' : 'Send to friends';
  const audienceDetail = !audience ? 'Audience unverified' : hasRecipients || draft.publishPending
    ? `${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}` : 'Choose friends';
  const audienceHint = draft.publishPending ? 'View your audience.' : 'Choose who can see this round.';
  const photoAction = retryPhotoSave
    ? { label: 'Retry saving photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false, retryPhotoSave) }
    : { label: 'Choose a replacement photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false) };
  const footer = step === 'send' ? <RoundSendFooter
    audience={<ComposerRow icon="lock-closed-outline" label={`Private · ${audienceDetail}`}
      action={hasRecipients && !draft.publishPending ? 'Change' : undefined} hint={audienceHint}
      onPress={() => setChoosingAudience(true)} disabled={busy} />}
    action={draft.textRejected ? { label: 'Edit title', testID: testIds.draft.editMoment, onPress: () => update({ step: 'moment' }) }
      : replacePhoto || retryPhotoSave ? photoAction : { label: sendLabel, testID: testIds.draft.send, onPress: publish }}
    disabled={busy || (!draft.textRejected && !replacePhoto && !retryPhotoSave && !draft.publishPending &&
      (!canPreview || !hasQuestions || !hasRecipients || templateUnresolved))}
    stage={stage} savingPhoto={preparingPhoto} photoUploaded={Boolean(draft.assetId)}
    onRecoveryLayout={fontScale >= 1.6 ? () => composerScroll.current?.scrollToEnd({ animated: false }) : undefined}
    error={draft.textRejected ? rejectedTextMessage
      : photoError?.message || sendError?.message || (draft.photoRejected ? 'This photo couldn’t be used. Choose a different photo.' : undefined)}
    hint={draft.publishPending ? 'Your photo is uploaded. Check whether your round was sent.'
      : replacePhoto ? 'Your questions and recipients are saved.'
      : !audience ? 'Open your audience to check the recipient lists.'
      : !hasRecipients ? 'Choose at least one friend.'
      : retryUpload ? 'Your photo and draft are saved. You can retry here.' : undefined}
  /> : undefined;

  return (
    <ScrollScreen key={step} scrollRef={composerScroll} keyboard footer={fontScale < 1.6 ? footer : undefined}>
      {header}
      {saveWarning}
      {step === 'moment' ? (
        <>
          {templateStatus}
          <MomentForm title={title} image={image} uploaded={Boolean(draft.assetId)} photoFeedback={photoFeedback}
            titleFeedback={draft.textRejected ? rejectedTextMessage : undefined}
            busy={busy} canContinue={canPreview && hasQuestions && !templateUnresolved} setTitle={(value) => update({ title: value })} pickPhoto={pickPhoto}
            onContinue={() => finishEditingQuestions('send')}
            questionIssue={questions.length || draft.pendingPrompt?.trim() ? questionIssue : undefined}
            questionCount={questions.filter(({ prompt }) => prompt.trim()).length + (draft.pendingPrompt?.trim() ? 1 : 0)}
            onEditQuestions={() => editQuestions('moment')} />
        </>
      ) : (
        <>
          {templateStatus}
          <MomentPreview title={title} image={image} questions={questions} uploaded={Boolean(draft.assetId)} />
          <ButtonRow>
            {!draft.textRejected ? <Button testID={testIds.draft.editMoment} label="Edit moment" icon="pencil-outline" variant="ghost" onPress={() => update({ step: 'moment' })} disabled={busy || draft.publishPending} /> : null}
            <Button label="Edit questions" icon="list-outline" variant="ghost" disabled={busy || draft.publishPending} onPress={() => editQuestions('send')} />
          </ButtonRow>
          {(retryPhotoSave || (retryUpload && !replacePhoto)) && !draft.publishPending && !busy
            ? <Button label="Replace photo" variant="secondary" onPress={() => pickPhoto(false)} /> : null}
          {choosingAudience && <Dialog scroll={false} title="Private audience" closeLabel="Done" onClose={() => setChoosingAudience(false)}>
            {audienceIssue && <Notice message={audienceIssue} action={{ label: 'Check audience', onPress: checkAudience }} />}
            {audience && remaining !== undefined && <Text style={styles.note}>{audience.length} selected · {remaining} invitations available</Text>}
            <RecipientPicker friendIds={friendIds} groupIds={groupIds} disabled={busy || draft.publishPending}
              header={audience?.length ? <>
                <Text accessibilityRole="header" style={styles.audienceHeading}>Selected friends</Text>
                <Text style={styles.note}>{audience.map((friend) => `${friend.displayName} (@${friend.username})`).join(', ')}</Text>
              </> : undefined}
              onOpenFriends={() => setChoosingAudience(false)}
              setFriendIds={(value) => update({ friendIds: value })}
              setGroupIds={(value) => update({ groupIds: value })} />
          </Dialog>}
          {fontScale >= 1.6 ? footer : null}
        </>
      )}
      {templateDialog}
    </ScrollScreen>
  );
}

function MomentForm({ title, image, uploaded, photoFeedback, titleFeedback, busy, canContinue, setTitle, pickPhoto, onContinue, questionCount, questionIssue, onEditQuestions }: {
  title: string;
  image?: string;
  uploaded: boolean;
  photoFeedback: ReactNode;
  titleFeedback?: string;
  busy: boolean;
  canContinue: boolean;
  setTitle: (value: string) => void;
  pickPhoto: (camera: boolean) => void;
  onContinue: () => void;
  questionCount: number;
  questionIssue?: string;
  onEditQuestions: () => void;
}) {
  const styles = useStyles();
  return (
    <>
      <FormField label="Photo" required hint="Ask everyone pictured before sharing with your invited friends.">
        {image ? <Image source={{ uri: image }} accessibilityLabel="Selected round photo" style={styles.selectedPhoto} /> : null}
        {uploaded && !image ? <Text style={styles.note}>Photo is ready to send.</Text> : null}
        <ButtonRow>
          <Button testID={testIds.draft.choosePhoto} label={image || uploaded ? 'Change photo' : 'Choose photo'}
            icon="images-outline" variant="secondary" disabled={busy} onPress={() => pickPhoto(false)} />
          <Button label="Take photo" icon="camera-outline" variant="secondary" disabled={busy} onPress={() => pickPhoto(true)} />
        </ButtonRow>
        {photoFeedback}
      </FormField>
      <TextField testID={testIds.draft.title} label="Title" required value={title} onChangeText={setTitle}
        placeholder="Friday pizza night" maxLength={80} editable={!busy} />
      {titleFeedback ? <Notice message={titleFeedback} /> : null}
      <FormField label="Questions (at least one required)" hint={questionIssue}>
        <ComposerRow label={questionCount ? `${questionCount} ${questionCount === 1 ? 'question' : 'questions'}` : 'Add a question'}
          onPress={onEditQuestions} disabled={busy} />
      </FormField>
      <Button testID={testIds.draft.continue} label="Continue" disabled={busy || !canContinue} onPress={onContinue} />
    </>
  );
}

function MomentPreview({ title, image, questions, uploaded }: {
  title: string;
  image?: string;
  questions: Question[];
  uploaded: boolean;
}) {
  const styles = useStyles();
  return (
    <View>
      {image ? <Image source={{ uri: image }} accessible accessibilityLabel={`Photo for ${title}`} style={[styles.photo, styles.previewPhoto]} />
        : <Text style={styles.note}>{uploaded ? 'Photo is ready to send.' : 'Choose your photo again to send this round.'}</Text>}
      <Text accessibilityRole="header" style={styles.heading}>Questions</Text>
      {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
    </View>
  );
}

function ComposerRow({ label, icon, action, hint, onPress, disabled }: {
  label: string;
  icon?: 'lock-closed-outline';
  action?: string;
  hint?: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={action ? `${label}, ${action}` : label} accessibilityHint={hint}
    accessibilityState={{ disabled }} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.disclosure, pressed && styles.pressed, disabled && styles.disabled]}>
    {icon ? <Ionicons accessible={false} name={icon} color={colors.action} size={18} /> : null}
    <Text style={styles.disclosureLabel}>{label}</Text>
    {action ? <Text style={styles.disclosureAction}>{action}</Text>
      : <Ionicons accessible={false} name="chevron-forward" color={colors.action} size={16} />}
  </Pressable>;
}

const useStyles = themedStyles((colors) => ({
  templateList: { maxHeight: 360, flexGrow: 0 },
  content: { paddingBottom: spacing.lg },
  photo: { width: '100%', borderRadius: radius.surface },
  previewPhoto: { aspectRatio: roundPhotoAspectRatio, marginBottom: spacing.lg },
  selectedPhoto: { width: '100%', aspectRatio: roundPhotoAspectRatio, borderRadius: radius.surface, marginBottom: spacing.sm },
  disclosure: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  disclosureLabel: { ...typography.button, color: colors.action, flex: 1 },
  disclosureAction: { ...typography.button, color: colors.action },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  heading: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  audienceHeading: { ...typography.body, color: colors.ink, marginTop: spacing.sm },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
}));
