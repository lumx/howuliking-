import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, Share, Text, View } from 'react-native';
import { ResponseError, type Round } from '@howuliking/api-client';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { Redirect, useRouter, useLocalSearchParams } from 'expo-router';
import { Button, Card, ErrorText, Header, Screen, ScrollScreen, TextField } from '@/components/ui';
import { DoneButton } from '@/components/done-button';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { api, isApiSessionCurrent, newIdempotencyKey, uploadPhoto, type Question } from '@/api';
import { describeApiError } from '@/api-errors';
import { QuestionEditor } from '@/components/question-editor';
import { RecipientPicker } from '@/components/recipient-picker';
import { RoundSendFooter } from '@/components/round-send-footer';
import { themedStyles, spacing, typography } from '@/theme';
import { useData, useSession } from '@/state';
import { clearRoundDraft, copyDraftPhoto, deleteDraftPhoto, draftPhoto, readRoundDraft, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { sendRoundDraft, type RoundDeliveryStage } from '@/round-delivery';
import { testIds } from '@/test-ids';

const starters: Question[] = ['Overall vibe', 'Style points', 'Commitment to the bit'].map((prompt, position) => ({
  id: `default-${position}`, prompt, position,
}));
type SendError = { message: string; next: 'upload' | 'replace' | 'send' };

function blankDraft(): RoundDraft {
  return {
    title: '', questions: starters, friendIds: [], groupIds: [], step: 'moment',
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
  const { templateId } = useLocalSearchParams<{ templateId?: string }>();
  const { templates, refresh } = useData();
  const { sessionId } = useSession();
  const [draft, setDraft] = useState<RoundDraft>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [photoError, setPhotoError] = useState('');
  const [unsavedPhoto, setUnsavedPhoto] = useState<string>();
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [dialog, setDialog] = useState<'choose' | 'save'>();
  const currentDraft = useRef<RoundDraft>(undefined);
  const finished = useRef(false);
  const publishingNow = useRef(false);
  const pickingPhoto = useRef(false);
  const returnFromQuestions = useRef<'moment' | 'send'>('moment');
  const saveEdits = useCallback((next: RoundDraft) =>
    saveRoundDraft(accountId, next).then(() => setSaveFailed(false), () => setSaveFailed(true)),
  [accountId]);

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

  useEffect(() => {
    const current = currentDraft.current;
    if (!current || current.publishPending || stage || pickingPhoto.current || finished.current) return;
    const template = templates.find((item) => item.id === templateId);
    if (!template || current.appliedTemplateId === template.id) return;
    const next = { ...current, questions: template.questions, appliedTemplateId: template.id };
    currentDraft.current = next;
    setDraft(next);
    void saveEdits(next);
  }, [draft, preparingPhoto, saveEdits, stage, templateId, templates]);

  function showDraft(next: RoundDraft) {
    currentDraft.current = next;
    setDraft(next);
  }

  async function commitDraft(next: RoundDraft) {
    await saveRoundDraft(accountId, next);
    showDraft(next);
    setSaveFailed(false);
  }

  function update(change: Partial<RoundDraft>) {
    const current = currentDraft.current;
    if (!current || current.publishPending || publishingNow.current || pickingPhoto.current || finished.current) return;
    setSendError(undefined);
    const next = { ...current, ...change };
    showDraft(next);
    void saveEdits(next);
  }

  if (!draft) {
    return (
      <ScrollScreen>
        <Header title="New round" right={<DoneButton />} />
        {loadFailed ? <>
          <ErrorText>Couldn’t open the saved draft.</ErrorText>
          <Button label="Retry loading draft" onPress={() => {
            setLoadFailed(false);
            setLoadAttempt((previous) => previous + 1);
          }} />
        </> : <Text style={styles.note}>Loading draft…</Text>}
      </ScrollScreen>
    );
  }

  const { title, photoName, questions, friendIds, groupIds, step } = draft;
  const image = draftPhoto(accountId, photoName)?.uri;
  const hasQuestions = questions.length > 0 && questions.every(({ prompt }) => prompt.trim());
  const canPreview = Boolean((image || draft.assetId) && title.trim());
  const busy = stage !== undefined || preparingPhoto;
  const replacePhoto = !draft.publishPending && (draft.photoRejected || sendError?.next === 'replace' || (!image && !draft.assetId));
  const retryUpload = sendError?.next === 'upload' || (!draft.assetId && Boolean(draft.photoUploadKey));
  const hasRecipients = Boolean(friendIds.length || groupIds.length);

  function editQuestions(from: 'moment' | 'send') {
    returnFromQuestions.current = from;
    update({ step: 'questions' });
  }

  async function savePhoto(uri: string) {
    const current = currentDraft.current;
    if (!current || current.publishPending) return;
    setUnsavedPhoto(uri);
    const previous = draftPhoto(accountId, current.photoName);
    const photo = await copyDraftPhoto(accountId, uri, randomUUID());
    try {
      await commitDraft({ ...current, photoName: photo.name, photoUploadKey: undefined, assetId: undefined, photoRejected: false });
    } catch (cause) {
      deleteDraftPhoto(photo);
      throw cause;
    }
    deleteDraftPhoto(previous);
    setUnsavedPhoto(undefined);
    setSendError(undefined);
  }

  async function pickPhoto(camera: boolean, retryUri?: string) {
    if (pickingPhoto.current || publishingNow.current || finished.current) return;
    pickingPhoto.current = true;
    setPhotoError('');
    let selected = retryUri;
    try {
      if (retryUri) {
        setPreparingPhoto(true);
        await savePhoto(retryUri);
        return;
      }
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert('Camera access needed', 'You can choose a photo from your library.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8 };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      selected = result.assets[0].uri;
      setPreparingPhoto(true);
      await savePhoto(selected);
    } catch {
      setPhotoError(selected ? 'Couldn’t save the selected photo. Try saving it again or choose another photo.'
        : 'Couldn’t open the photo picker. Try again.');
    } finally {
      pickingPhoto.current = false;
      setPreparingPhoto(false);
    }
  }

  function chooseTemplate() {
    if (!templates.length) {
      router.push('/templates');
      return;
    }
    setDialog('choose');
  }

  function saveTemplate(name: string) {
    if (!sessionId || !hasQuestions) return;
    setDialog(undefined);
    void api.createTemplate(name, questions, sessionId).then(async () => {
      await refresh();
      Alert.alert('Template saved');
    }).catch(() => Alert.alert('Could not save template'));
  }

  async function showPublished(round: Round, share: boolean) {
    finished.current = true;
    await clearRoundDraft(accountId).catch(() => {});
    if (sessionId && isApiSessionCurrent(sessionId)) {
      router.replace({ pathname: '/round/[id]', params: { id: round.id } });
      if (share && round.shareUrl) {
        void Share.share({ message: round.shareUrl }).catch(() => Alert.alert('Open the round to share your link.'));
      }
    }
  }

  async function publish() {
    const attempt = currentDraft.current;
    if (!sessionId || !attempt || pickingPhoto.current || publishingNow.current || finished.current) return;
    if (!attempt.publishPending && (replacePhoto || !canPreview || !hasQuestions || !hasRecipients)) return;
    publishingNow.current = true;
    Keyboard.dismiss();
    setSendError(undefined);
    let phase: RoundDeliveryStage = 'saving';
    try {
      const result = await sendRoundDraft(attempt, {
        checkDelivery: async () => {
          try {
            return await api.publishedRound(attempt.idempotencyKey, sessionId);
          } catch (cause) {
            if (cause instanceof ResponseError && cause.response.status === 404) return undefined;
            throw cause;
          }
        },
        save: (fields) => commitDraft({ ...attempt, ...fields }),
        upload: async (uploadKey) => {
          if (!image) throw new Error('Photo missing');
          return (await uploadPhoto(image, sessionId, 1600, uploadKey)).id;
        },
        publish: (assetId) => api.createRound({
          title: attempt.title.trim(), assetId, questions: attempt.questions,
          friendIds: attempt.friendIds, groupIds: attempt.groupIds, idempotencyKey: attempt.idempotencyKey,
        }, sessionId),
        newUploadKey: randomUUID,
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
    const problem = await describeApiError(cause, phase === 'uploading'
      ? 'Couldn’t upload the photo. Try again.' : 'Couldn’t send the round. Try again.');
    const current = currentDraft.current;
    if (!current) return;
    if (phase === 'uploading') {
      const stillAvailable = Boolean(draftPhoto(accountId, current.photoName));
      const rejected = problem.status === 413 || problem.status === 415
        || ['INVALID_PHOTO', 'PHOTO_FLAGGED', 'IMAGE_TOO_LARGE'].includes(problem.code ?? '');
      if (rejected) {
        const next = { ...current, photoRejected: true };
        showDraft(next);
        await saveEdits(next);
      }
      const message = !stillAvailable ? 'The photo is no longer on this device. Choose a replacement to keep going.'
        : problem.status === 415 ? 'This photo format isn’t supported. Choose a different photo.'
        : problem.status === 413 ? 'This photo is too large. Choose a smaller photo.'
        : problem.message;
      setSendError({ message, next: rejected || !stillAvailable ? 'replace' : 'upload' });
      return;
    }

    if (phase === 'sending' && problem.code === 'PHOTO_NOT_FOUND') {
      const next = { ...current, assetId: undefined, photoUploadKey: undefined, publishPending: false };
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

  const header = <Header title="New round" right={<DoneButton disabled={busy} />} />;
  const photoFeedback = (
    <DraftPhotoFeedback error={photoError} busy={busy} preparing={preparingPhoto}
      retry={unsavedPhoto ? () => pickPhoto(false, unsavedPhoto) : undefined} />
  );
  const saveWarning = saveFailed ? <>
    <ErrorText>Couldn’t save your latest edits on this device.</ErrorText>
    <Button label="Retry saving draft" variant="secondary" disabled={busy} onPress={() => {
      if (currentDraft.current) void saveEdits(currentDraft.current);
    }} />
  </> : null;
  const templateDialog = dialog && (
    <Dialog title={dialog === 'choose' ? 'Use a template' : 'Save as template'} onClose={() => setDialog(undefined)}>
      {dialog === 'choose' ? templates.map((template) => (
        <Button key={template.id} label={template.title} variant="secondary" onPress={() => {
          update({ questions: template.questions });
          setDialog(undefined);
        }} />
      )) : <DialogPrompt label="Template name" submitLabel="Save template" maxLength={80} onSubmit={saveTemplate} />}
    </Dialog>
  );

  if (step === 'questions') {
    return <Screen>
      <QuestionEditor value={questions} contentStyle={styles.content} onChange={(value) => update({ questions: value })}
        header={<>
          {header}
          {saveWarning}
          <Button label="Use a template" onPress={chooseTemplate} variant="secondary" />
          <Text style={styles.heading}>Questions</Text>
          <Text style={styles.note}>Hold and drag to reorder.</Text>
        </>}
        footer={<>
          {canPreview ? <Button label="Preview and send" disabled={!hasQuestions} onPress={() => update({ step: 'send' })} /> : null}
          <Button label="Save as template" variant="secondary" disabled={!sessionId || !hasQuestions} onPress={() => setDialog('save')} />
          <Button label="Back" variant="ghost" onPress={() => update({ step: returnFromQuestions.current })} />
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery'
    : retryUpload ? 'Retry upload' : sendError ? 'Retry send' : 'Send to friends';
  const retryPhotoSave = photoError ? unsavedPhoto : undefined;
  const photoAction = retryPhotoSave
    ? { label: 'Retry saving photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false, retryPhotoSave) }
    : { label: 'Choose a replacement photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false) };
  const footer = step === 'send' ? (
    <RoundSendFooter
      action={replacePhoto || retryPhotoSave
        ? photoAction
        : { label: sendLabel, testID: testIds.draft.send, onPress: publish }}
      disabled={busy || (!replacePhoto && !retryPhotoSave && !draft.publishPending && (!canPreview || !hasQuestions || !hasRecipients))}
      stage={stage} savingPhoto={preparingPhoto} photoUploaded={Boolean(draft.assetId)}
      error={photoError || sendError?.message || (draft.photoRejected ? 'This photo couldn’t be used. Your questions and recipients are saved.' : undefined)}
      hint={draft.publishPending ? 'Your photo is uploaded. Check whether your round was sent.'
        : replacePhoto ? 'Your questions and recipients are saved.'
        : !hasRecipients ? 'Choose at least one recipient to send this round.'
        : retryUpload ? 'Your photo and draft are saved. You can retry here.' : undefined}
    />
  ) : undefined;

  return (
    <ScrollScreen key={step} keyboard footer={footer}>
      {header}
      {saveWarning}
      {step === 'moment' ? (
        <>
          {photoFeedback}
          <MomentForm title={title} image={image} missingPhoto={Boolean(photoName && !image && !draft.assetId)}
            busy={busy} canPreview={canPreview} setTitle={(value) => update({ title: value })} pickPhoto={pickPhoto}
            onContinue={() => hasQuestions ? update({ step: 'send' }) : editQuestions('moment')}
            onChooseTemplate={chooseTemplate} onEditQuestions={() => editQuestions('moment')} />
        </>
      ) : (
        <>
          <MomentPreview title={title} image={image} questions={questions} uploaded={Boolean(draft.assetId)} />
          <View style={styles.editActions}>
            <Button testID={testIds.draft.editMoment} label="Edit moment" variant="ghost" onPress={() => update({ step: 'moment' })} disabled={busy || draft.publishPending} />
            <Button label="Edit questions" variant="ghost" disabled={busy || draft.publishPending} onPress={() => editQuestions('send')} />
          </View>
          {(retryPhotoSave || (retryUpload && !replacePhoto)) && !draft.publishPending && !busy
            ? <Button label="Replace photo" variant="secondary" onPress={() => pickPhoto(false)} /> : null}
          <Text accessibilityRole="header" style={styles.heading}>Send to</Text>
          <RecipientPicker friendIds={friendIds} groupIds={groupIds} disabled={busy || draft.publishPending}
            setFriendIds={(value) => update({ friendIds: value })}
            setGroupIds={(value) => update({ groupIds: value })} />
        </>
      )}
      {templateDialog}
    </ScrollScreen>
  );
}

function DraftPhotoFeedback({ error, busy, preparing, retry }: {
  error: string;
  busy: boolean;
  preparing: boolean;
  retry?: () => void;
}) {
  const styles = useStyles();
  return <>
    {preparing ? <Text accessibilityLiveRegion="polite" style={styles.note}>Saving photo to draft…</Text> : null}
    <ErrorText>{error}</ErrorText>
    {error && retry ? <Button label="Retry saving photo" variant="secondary" disabled={busy} onPress={retry} /> : null}
  </>;
}

function MomentForm({ title, image, missingPhoto, busy, canPreview, setTitle, pickPhoto, onContinue, onChooseTemplate, onEditQuestions }: {
  title: string;
  image?: string;
  missingPhoto: boolean;
  busy: boolean;
  canPreview: boolean;
  setTitle: (value: string) => void;
  pickPhoto: (camera: boolean) => void;
  onContinue: () => void;
  onChooseTemplate: () => void;
  onEditQuestions: () => void;
}) {
  const styles = useStyles();
  return (
    <>
      {image ? <Image source={{ uri: image }} style={styles.photo} /> : null}
      {missingPhoto ? <Text style={styles.note}>Choose your photo again to continue.</Text> : null}
      <View style={styles.photoButtons}>
        <Button label="Take photo" icon="camera-outline" onPress={() => pickPhoto(true)} variant="secondary" disabled={busy} />
        <Button testID={testIds.draft.choosePhoto} label="Choose photo" icon="images-outline" onPress={() => pickPhoto(false)} variant="ghost" disabled={busy} />
      </View>
      <TextField testID={testIds.draft.title} label="Title" value={title} onChangeText={setTitle} placeholder="Jules’s karaoke comeback" maxLength={80} editable={!busy} />
      <Button testID={testIds.draft.continue} label="Continue" disabled={busy || !canPreview} onPress={onContinue} />
      <Button label="Use a template" variant="secondary" onPress={onChooseTemplate} disabled={busy} />
      <Button label="Edit questions" variant="ghost" onPress={onEditQuestions} disabled={busy} />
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
    <Card>
      {image ? <Image source={{ uri: image }} style={styles.preview} /> : null}
      {!image ? <Text style={styles.note}>{uploaded ? 'Photo is ready to send.' : 'Choose your photo again to send this round.'}</Text> : null}
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
      {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  photo: { width: '100%', height: 250, borderRadius: 22, marginBottom: spacing.sm },
  preview: { width: '100%', height: 180, borderRadius: 15, marginBottom: spacing.md },
  photoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  editActions: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.xs },
  heading: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
}));
