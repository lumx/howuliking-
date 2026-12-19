import { useState, type ComponentRef, useCallback, useEffect, useRef } from 'react';
import { Linking, Text, View, BackHandler, type TextInput } from 'react-native';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { ActionFooter, Button, Dialog, Divider, ErrorState, LoadingState, Header, KeyboardLayout, Notice, Screen, ScreenHeader, ScrollScreen, SectionHeading, useFooterLayout } from '@/design-system/ui';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { QuestionEditor, type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { AudienceCount, RecipientPicker, useAudience } from '@/features/rounds/recipient-picker';
import { RoundSendFooter } from '@/features/rounds/round-send-footer';
import { useSession } from '@/state';
import { audienceChanged, deliveryUnconfirmed, recipientsForRoundSend } from '@/features/rounds/round-delivery';
import { testIds } from '@/test-ids';
import { RoundPhotoEditor, type RoundPhotoEditorHandle } from '@/features/rounds/round-photo-editor';
import { RoundDeadlineField } from '@/features/rounds/round-deadline-field';
import { useStyles } from './styles';
import { ReturnToRounds, SentRound } from './sent-round';
import { MomentFields, MomentPreview, DraftPhotoPreview } from './moment';
import { PendingSend } from './pending-send';
import { useDraftPhoto } from './use-draft-photo';
import { useRoundDraft } from './use-round-draft';
import { useProductAnalytics } from '@/product-analytics';
import { samePrompts, useTemplateSelection } from './use-template-selection';
import { type RoundDraft, draftPhoto } from '@/features/rounds/round-draft';
import { useRoundSend } from './use-round-send';
import { randomUUID } from 'expo-crypto';
import { appendPendingQuestion, questionDraftError, pendingQuestionError } from '@/features/rounds/question-draft';
import { deadlineIssue, deadlinePassedMessage } from '@/features/rounds/round-deadline';
import { centeredPhotoFrame } from '@/photo-framing';

const noRecipients: string[] = [];
const rejectedTextMessage = 'Edit the title or questions. Avoid threats, abuse and ranking people by their looks.';

export default function NewRound() {
  const { user, loading, sessionError } = useSession();
  if (loading) return <AccountLoadingScreen />;
  if (sessionError || (user && !user.username)) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/new-round' } }} />;
  return <RoundComposer key={user.id} accountId={user.id} />;
}

function RoundComposer({ accountId }: { accountId: string }) {
  const styles = useStyles();
  const [editingPhoto, setEditingPhoto] = useState(false);
  const router = useRouter();
  const { sessionId, demoMode } = useSession();
  const { record } = useProductAnalytics();
  useFocusEffect(useCallback(() => { record('COMPOSER_OPEN'); }, [record]));
  const drafts = useRoundDraft(accountId);
  const {
    draft, operationRef, getCurrentDraft, loadFailed, retryLoad, retrySave, saveFailed, setSaveFailed,
    saveEdits, commitDraft,
  } = drafts;
  const [audienceStep, setAudienceStep] = useState<'choose' | 'review'>();
  const choosingAudience = audienceStep !== undefined;
  const reviewingFriends = audienceStep === 'review';
  const audienceFooterLayout = useFooterLayout({ minimumContentHeight: 300, scrollWithKeyboard: choosingAudience });
  const [showMomentErrors, setShowMomentErrors] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string>();
  const { background, stage, sendError, setSendError, sent, send, finishBackgroundDraft } =
    useRoundSend(accountId, drafts, setDeadlineError);
  const [showQuestionErrors, setShowQuestionErrors] = useState(false);
  const editor = useRef<QuestionEditorFocus>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const pendingIds = draft?.publishPending ? draft.publishRecipientIds : undefined;
  const { audience, state: audienceState, issue: audienceIssue, remaining, retry: checkAudience } = useAudience(
    { friendIds: pendingIds ?? draft?.friendIds ?? noRecipients, groupIds: pendingIds ? noRecipients : draft?.groupIds ?? noRecipients }, undefined, choosingAudience);
  const [observedUpload, setObservedUpload] = useState(false);
  // A receipt already present on entry belongs to a previous send.
  if (background.pending && !observedUpload) setObservedUpload(true);
  const photoEditor = useRef<RoundPhotoEditorHandle>(null);
  const collapsePhoto = useCallback(() => photoEditor.current?.collapse(), []);
  const [photoGesturing, setPhotoGesturing] = useState(false);
  const [editingFromPreview, setEditingFromPreview] = useState(false);
  const publishPending = Boolean(draft?.publishPending);
  const backgroundBusy = Boolean(background.loading || background.pending || background.showReceipt);
  const revealDeadlineError = draft?.step === 'moment' && Boolean(deadlineError) && !backgroundBusy;
  useEffect(() => {
    if (!revealDeadlineError) return;
    const frame = requestAnimationFrame(() => editor.current?.revealFooter());
    return () => cancelAnimationFrame(frame);
  }, [revealDeadlineError]);

  const { pickPhoto: selectPhoto, restoringPhoto, photoBusy, preparingPhoto, unsavedPhoto,
    photoError, setPhotoError, restorePhoto, updatePhotoEdits } = useDraftPhoto({
    accountId, backgroundBusy, titleField, setSendError, drafts,
  });
  const editableDraft = useCallback(() => {
    const current = getCurrentDraft();
    if (!current || current.publishPending || restoringPhoto || operationRef.current) return;
    return current;
  }, [getCurrentDraft, operationRef, restoringPhoto]);

  const update = useCallback((change: Partial<RoundDraft>) => {
    const current = editableDraft();
    if (!current) return;
    setSendError(undefined);
    const next = { ...current, ...change };
    const promptsChanged = !samePrompts(next.questions, current.questions);
    if (next.title !== current.title || promptsChanged) next.textRejected = false;
    if (promptsChanged || change.selectedTemplateId) delete next.untouchedStarter;
    // Custom questions keep the template origin for editing, but no longer count as an exact use.
    if (promptsChanged && !change.selectedTemplateId) {
      next.sourceEditionId = undefined;
      next.measurementRevision = undefined;
    }
    void saveEdits(next, 'edit');
  }, [editableDraft, saveEdits, setSendError]);

  const closeAudience = useCallback(() => {
    setAudienceStep(reviewingFriends ? 'choose' : undefined);
  }, [reviewingFriends]);

  useFocusEffect(useCallback(() => {
    if (!choosingAudience) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeAudience(); return true; });
    return () => sub.remove();
  }, [choosingAudience, closeAudience]));

  const selection = useTemplateSelection({
    accountId, editableDraft, update,
    enabled: !!draft && !backgroundBusy && !publishPending && !stage && !photoBusy,
  });
  const { templateId, templateUnresolved } = selection;
  function pickPhoto(camera: boolean, retryUri?: string) {
    return selectPhoto({ camera, retryUri, templateId: templateUnresolved ? templateId : undefined });
  }

  if (!draft || background.loading) {
    return (
      <ScrollScreen accent="newRound" mainAccent>
        <Header mainBanner banner="newRound" title="New round" right={<Button label="Close" variant="ghost" onPress={() => exitScreen(router)} />} />
        {background.loading && background.progress?.error ? <ErrorState message={background.progress.error}
          action={{ label: 'Retry loading upload', onPress: background.retry }} />
          : loadFailed ? <ErrorState message="Couldn’t open the saved draft."
          action={{ label: 'Retry loading draft', onPress: retryLoad }} /> : <LoadingState message="Loading draft…" />}
      </ScrollScreen>
    );
  }

  const { title, photoName, photoDetailName, questions, friendIds, groupIds, step } = draft;
  const source = draftPhoto(accountId, photoName);
  const sourcePhoto = source && { uri: source.uri, frame: draft.photoFrame ?? centeredPhotoFrame('legacy'), overlays: draft.photoOverlays };
  const detail = draftPhoto(accountId, photoDetailName);
  const thumb = draftPhoto(accountId, draft.photoThumbnailName);
  const image = detail ? { uri: detail.uri } : sourcePhoto;
  const savingPhoto = preparingPhoto && unsavedPhoto ? { uri: unsavedPhoto } : undefined;
  const displayedPhoto = savingPhoto ?? image;
  const displayedThumb = savingPhoto ?? (thumb ? { uri: thumb.uri } : sourcePhoto ?? image);
  const hasLocalPhoto = Boolean(sourcePhoto || (detail && thumb));
  const canSendPhoto = Boolean(draft.assetId || hasLocalPhoto);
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

  function validateQuestions(issue: string | undefined) {
    if (!issue) return true;
    setShowQuestionErrors(true);
    editor.current?.focusInvalid();
    return false;
  }

  function validateMoment() {
    setShowMomentErrors(true);
    if (!momentIssue) {
      if (questionIssue && step === 'send') editQuestions();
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

  function editQuestions() {
    setEditingFromPreview(true);
    update({ step: 'questions' });
  }

  function finishEditingQuestions(step: 'moment' | 'send') {
    if (!validateQuestions(step === 'send' ? questionIssue : pendingIssue)) return;
    const current = getCurrentDraft();
    const ready = current && appendPendingQuestion(current, randomUUID);
    if (ready) update({ ...ready, step });
  }

  async function editAsTemplate() {
    const current = getCurrentDraft();
    if (!current || !validateQuestions(questionDraftError(current))) return;
    const ready = appendPendingQuestion(current, randomUUID);
    if (!ready) return;
    try {
      await commitDraft({ ...current, ...ready });
      router.push({ pathname: '/templates', params: { fromDraft: '1' } });
    } catch { setSaveFailed(true); }
  }

  function openAudience() {
    const current = getCurrentDraft();
    if (!current) return;
    const review = !current.publishPending && (current.audienceReviewRequired || current.friendIds.length || current.groupIds.length);
    checkAudience();
    setAudienceStep(review ? 'review' : 'choose');
  }

  function continueToFriends() {
    if (!validateMoment()) return;
    if (step === 'moment') finishEditingQuestions('moment');
    openAudience();
  }

  function confirmSend() {
    if (audienceIssue || !audience?.length) return;
    setAudienceStep(undefined);
    if (!validateMoment()) return;
    if (step === 'moment') update({ step: 'send' });
    void publish(true);
  }

  function publish(reviewed = false) {
    const current = getCurrentDraft();
    const attempt = current && { ...current };
    if (!attempt || attempt.photoRejected || attempt.textRejected || photoBusy || operationRef.current) return;
    if (!reviewed && !attempt.publishPending && attempt.audienceReviewRequired) return openAudience();
    const recipients = recipientsForRoundSend(attempt, audience);
    if (!recipients || (!attempt.publishPending && (replacePhoto || !canPreview || Boolean(questionIssue) || templateUnresolved))) return;
    if (!attempt.publishPending && deadlineIssue(attempt.closesAt)) {
      setDeadlineError(deadlinePassedMessage);
      update({ step: 'moment' });
      return;
    }
    return send(attempt, recipients, hasLocalPhoto);
  }

  const receipt = background.showReceipt && background.roundId;
  if (sent || (receipt && observedUpload)) return <ReturnToRounds />;
  if (receipt) return <SentRound key={receipt} id={receipt} title={background.roundTitle}
    sessionId={demoMode ? undefined : sessionId} onExit={background.clearResult} />;
  if (background.pending) return <PendingSend draft={draft} background={background} image={image} error={sendError?.message}
    onError={message => setSendError({ message, next: 'send' })}
    finishBackgroundDraft={() => finishBackgroundDraft(openAudience)} />;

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
    action={busy ? undefined : { label: 'Retry saving draft', onPress: retrySave }} /> : null;
  const { dialog, keepQuestions, replaceQuestions, retryTemplate, templateFailed } = selection;
  const templateDialog = dialog && (
    <Dialog title="Replace questions?" closeLabel="Keep draft questions" onClose={keepQuestions}>
      <Text style={styles.note}>Use the questions from {dialog.title} in this draft?</Text>
      <Button label="Replace questions" onPress={replaceQuestions} />
    </Dialog>
  );
  const templateStatus = templateUnresolved && !draft.publishPending ? templateFailed ? <>
    <Notice message="Couldn’t open this template."
      action={busy ? undefined : { label: 'Retry', onPress: retryTemplate }} />
    <Button label="Keep draft questions" variant="secondary" disabled={busy} onPress={keepQuestions} />
  </> : <LoadingState message="Loading template…" /> : null;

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
            <Button label="Use template" compact variant="ghost" disabled={busy} onPress={() => router.push({ pathname: '/templates', params: { picker: '1' } })} />
          </View>
        </>}
        footer={<>
          {canPreview
            ? <Button label="Preview and send" disabled={busy} onPress={() => finishEditingQuestions('send')} />
            : <Button label="Back to round details" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          {canPreview && !editingFromPreview && <Button label="Back to round details"
            variant="ghost" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          <Button label="Save as template" variant="secondary" disabled={busy || !sessionId} onPress={editAsTemplate} />
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery' : draft.audienceReviewRequired || hasRecipients ? 'Review friends' : 'Choose friends';
  const audienceDetail = !audience ? 'Friends not confirmed'
    : hasRecipients ? `${audience.length} ${audience.length === 1 ? 'friend' : 'friends'} selected`
      : 'No friends selected';
  const canReplacePhoto = (retryPhotoSave || (retryUpload && !replacePhoto)) && !draft.publishPending && !busy;
  const photoAction = retryPhotoSave
    ? { label: 'Retry saving photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false, retryPhotoSave) }
    : { label: 'Choose a replacement photo', testID: testIds.draft.choosePhoto, onPress: () => pickPhoto(false) };
  const footer = step === 'send' ? <RoundSendFooter
    audience={draft.publishPending
      ? <Button label="View selected friends" icon="lock-closed-outline" variant="ghost" disabled={busy} onPress={() => openAudience()} />
      : <Text style={styles.caption}>Private · {audienceDetail}</Text>}
    action={draft.textRejected ? { label: 'Edit title or questions', testID: testIds.draft.editMoment, onPress: () => update({ step: 'moment' }) }
      : replacePhoto || retryPhotoSave ? photoAction : { label: sendLabel, testID: testIds.draft.send, onPress: publishPending ? () => publish() : continueToFriends }}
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

  if (step === 'moment' && !choosingAudience) return (
    <Screen accent="newRound" mainAccent>
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} scrollEnabled={!photoGesturing} onChange={update}
        selectStarter={draft.untouchedStarter} titleInput={titleField} onQuestionFocus={collapsePhoto}
        header={<>
          {header}
          {saveWarning}
          {templateStatus}
          <View style={styles.momentSections}>
            <MomentFields title={title} image={displayedThumb}
              photoEditor={sourcePhoto && !publishPending ? <RoundPhotoEditor key={sourcePhoto.frame.sourceRevision}
                ref={photoEditor} initiallyCollapsed uri={sourcePhoto.uri} initialFrame={sourcePhoto.frame} initialOverlays={sourcePhoto.overlays}
                onRestorePhoto={restorePhoto} onEditingChange={setEditingPhoto}
                disabled={busy} onChange={updatePhotoEdits} onInteracting={setPhotoGesturing}
                onChangePhoto={() => pickPhoto(false)} onTakePhoto={() => void pickPhoto(true)} /> : undefined}
              uploaded={Boolean(draft.assetId)} photoFeedback={photoFeedback} preparing={preparingPhoto}
              titleRef={titleField} onTitleFocus={collapsePhoto} photoRequiredError={!preparingPhoto && !photoError && (showMomentErrors || missingSavedPhoto)
                ? photoIssue : undefined}
              titleFeedback={draft.textRejected ? rejectedTextMessage : showMomentErrors ? titleIssue : undefined} busy={busy}
              setTitle={(value) => update({ title: value })} pickPhoto={pickPhoto} />
          </View>
          <SectionHeading title="Questions" divided action={
            <Button label="Use template" compact variant="ghost" disabled={busy || publishPending}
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
        footer={editingPhoto ? <Button label="Done editing" disabled={busy || photoGesturing} onPress={collapsePhoto} /> :
          <Button label={friendIds.length || groupIds.length ? 'Review friends' : 'Choose friends'} testID={testIds.draft.continue} disabled={busy || templateUnresolved}
            onPress={continueToFriends} />}
      />
      {templateDialog}
    </Screen>
  );

  if (choosingAudience && draft.publishPending) {
    // A group may change after sending. Only show names from the original invitation.
    const original = draft.publishRecipientIds ?? (!groupIds.length ? friendIds : undefined);
    const known = audience?.filter(friend => original?.includes(friend.id)) ?? [];
    return <ScrollScreen accent="audience">
      <ScreenHeader banner="audience" title="Selected friends" back={{ onPress: closeAudience }} />
      <Text style={styles.note}>{original ? `${original.length} selected for the original invitation.` : 'The original list of friends is unavailable.'}</Text>
      {audienceState === 'checking' ? <LoadingState message="Checking friends…" />
        : audienceIssue ? <Notice message={audienceIssue} action={{ label: 'Check friends again', onPress: checkAudience }} />
        : original && known.length < original.length ? <Text style={styles.note}>Some names are no longer available.</Text> : null}
      {known.map(friend => <Text style={styles.note} key={friend.id}>{friend.displayName} · @{friend.username}</Text>)}
      <Button label="Back to delivery" onPress={closeAudience} />
    </ScrollScreen>;
  }

  if (choosingAudience) {
    const { scrollFooter, measureViewport, measureFooter } = audienceFooterLayout;
    const actions = (
      <View onLayout={measureFooter} style={styles.measuredFooter}>
        <ActionFooter pinned>
          {!reviewingFriends && <AudienceCount count={audience?.length} remaining={remaining} reviewing={reviewingFriends} checking={audienceState === 'checking'}
            disabled={busy} onToggle={friendIds.length || groupIds.length ? () => setAudienceStep('review') : undefined} />}
          {reviewingFriends && <Button label={audienceState === 'checking' ? 'Checking friends…' : audience?.length
            ? `Send to ${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}` : 'Send round'} testID={testIds.draft.send}
            disabled={busy || !audience?.length || Boolean(audienceIssue) || templateUnresolved || draft.textRejected}
            onPress={confirmSend} />}
        </ActionFooter>
      </View>
    );
    return <Screen accent="audience">
      <KeyboardLayout>
        <View style={styles.audienceLayout} onLayout={measureViewport}>
          <RecipientPicker expanded reviewing={reviewingFriends} audience={audience} friendIds={friendIds} groupIds={groupIds} disabled={busy}
            intro={<>
              <ScreenHeader banner="audience" title={reviewingFriends ? 'Review friends' : 'Choose friends'}
                back={{ onPress: closeAudience }} />
              {reviewingFriends ? (
                <Text style={styles.reviewSummary}>
                  {title}{!!audience?.length && ` · ${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}`}
                </Text>
              ) : (
                <View style={[styles.photoChoice, styles.audiencePhoto]}>
                  {displayedThumb && <DraftPhotoPreview photo={displayedThumb} compact label="Selected round photo" />}
                  <Text style={styles.audienceTitle}>{title}</Text>
                </View>
              )}
            </>}
            header={<>
              {audienceIssue && <Notice message={audienceIssue}
                action={audienceState === 'failed' ? { label: 'Check friends again', onPress: checkAudience } : undefined} />}
              {draft.audienceReviewRequired && <Notice message={audienceChanged} />}
            </>}
            footer={scrollFooter ? actions : undefined}
            chooseIndividually={ids => update({ friendIds: ids, groupIds: [] })}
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
          disabled={busy || draft.publishPending} onPress={() => editQuestions()} />} />
      {templateDialog}
    </ScrollScreen>
  );
}
