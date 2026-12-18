import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { ActionFooter, Button, Dialog, Divider, ErrorState, LoadingState, Header, KeyboardLayout, Notice, Screen, ScreenHeader, ScrollScreen, SectionHeading } from '@/design-system/ui';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { DoneButton, exitScreen } from '@/features/navigation/done-button';
import { QuestionEditor } from '@/features/rounds/question-editor';
import { AudienceCount, RecipientPicker } from '@/features/rounds/recipient-picker';
import { RoundSendFooter } from '@/features/rounds/round-send-footer';
import { useSession } from '@/state';
import { audienceChanged, deliveryUnconfirmed } from '@/features/rounds/round-delivery';
import { testIds } from '@/test-ids';
import { RoundPhotoEditor } from '@/features/rounds/round-photo-editor';
import { RoundDeadlineField } from '@/features/rounds/round-deadline-field';
import { useStyles } from './styles';
import { ReturnToRounds, SentRound } from './sent-round';
import { MomentFields, MomentPreview, DraftPhotoPreview } from './moment';
import { useRoundComposer } from './use-round-composer';
import { reviewDraft } from './draft-review';
import { roundActions } from './round-actions';
import { PendingSend } from './pending-send';

const rejectedTextMessage = 'Edit the title or questions. Avoid threats, abuse and ranking people by their looks.';

export default function NewRound() {
  const { user, loading, sessionError } = useSession();
  if (loading) return <AccountLoadingScreen />;
  if (sessionError) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/new-round' } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/new-round' } }} />;
  return <RoundComposer key={user.id} accountId={user.id} />;
}

function RoundComposer({ accountId }: { accountId: string }) {
  const styles = useStyles();
  const state = useRoundComposer(accountId);
  const [editingPhoto, setEditingPhoto] = useState(false);
  const {
    router, selection, sessionId, demoMode, background, draft,
    choosingAudience, setChoosingAudience, audienceFooterLayout, showMomentErrors,
    deadlineError, setDeadlineError, showQuestionErrors, reviewingFriends,
    setReviewingFriends, editor, titleField, audience, audienceState,
    audienceIssue, remaining, checkAudience, loadFailed, retryLoad, retrySave,
    saveFailed, stage, sendError, sent, observedUpload, photoError, setPhotoError,
    unsavedPhoto, photoEditor, collapsePhoto, photoGesturing, setPhotoGesturing,
    preparingPhoto, returnFromQuestions,
    templateUnresolved, publishPending, update, closeAudience, updatePhotoEdits,
    pickPhoto,
  } = state;

  if (!draft || background.loading) {
    return (
      <ScrollScreen accent="newRound" mainAccent>
        <Header mainBanner banner="newRound" title="New round" right={<DoneButton label="Close" />} />
        {background.loading && background.progress?.error ? <ErrorState message={background.progress.error}
          action={{ label: 'Retry loading upload', onPress: background.retry }} />
          : loadFailed ? <ErrorState message="Couldn’t open the saved draft."
          action={{ label: 'Retry loading draft', onPress: retryLoad }} /> : <LoadingState message="Loading draft…" />}
      </ScrollScreen>
    );
  }

  const review = reviewDraft(draft, state);
  const {
    title, questions, friendIds, groupIds, step, sourcePhoto, displayedPhoto, displayedThumb,
    missingSavedPhoto, photoIssue, titleIssue, closingIssue, canPreview, busy, replacePhoto,
    retryUpload, hasRecipients,
  } = review;
  const {
    validateMoment, editQuestions, finishEditingQuestions, editAsTemplate, openAudience, publish,
    finishBackgroundDraft,
  } = roundActions(draft, state, review);

  const receipt = background.showReceipt && background.roundId;
  if (sent || (receipt && observedUpload)) return <ReturnToRounds />;
  if (receipt) return <SentRound key={receipt} id={receipt} title={background.roundTitle}
    sessionId={demoMode ? undefined : sessionId} onExit={background.clearResult} />;
  if (background.pending) return <PendingSend draft={draft} state={state} review={review}
    finishBackgroundDraft={finishBackgroundDraft} />;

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
          {canPreview && returnFromQuestions.current === 'moment' && <Button label="Back to round details"
            variant="ghost" disabled={busy} onPress={() => finishEditingQuestions('moment')} />}
          <Button label="Save as template" variant="secondary" disabled={busy || !sessionId} onPress={editAsTemplate} />
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  const sendLabel = draft.publishPending ? 'Check delivery' : draft.audienceReviewRequired ? 'Review friends'
    : hasRecipients ? 'Review friends' : 'Choose friends';
  const sendFromPreview = () => {
    if (draft.publishPending) void publish();
    else if (validateMoment()) openAudience();
  };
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

  if (step === 'moment' && !choosingAudience) return (
    <Screen accent="newRound" mainAccent>
      <QuestionEditor ref={editor} showErrors={showQuestionErrors} draft={draft} disabled={busy} scrollEnabled={!photoGesturing} onChange={update}
        pinFooter selectStarter={draft.untouchedStarter} headerInputRefs={[titleField]} onQuestionFocus={collapsePhoto}
        header={<>
          {header}
          {saveWarning}
          {templateStatus}
          <View style={styles.momentSections}>
            <MomentFields title={title} image={displayedThumb}
              photoEditor={sourcePhoto && !publishPending ? <RoundPhotoEditor key={sourcePhoto.frame.sourceRevision}
                ref={photoEditor} initiallyCollapsed uri={sourcePhoto.uri} initialFrame={sourcePhoto.frame} initialOverlays={sourcePhoto.overlays}
                onRestorePhoto={state.restorePhoto} onEditingChange={setEditingPhoto}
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
            onPress={() => {
              if (!validateMoment()) return;
              finishEditingQuestions('moment');
              openAudience();
            }} />}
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
            disabled={busy} onToggle={friendIds.length || groupIds.length ? () => setReviewingFriends(true) : undefined} />}
          {reviewingFriends && <Button label={audienceState === 'checking' ? 'Checking friends…' : audience?.length
            ? `Send to ${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}` : 'Send round'} testID={testIds.draft.send}
            disabled={busy || !audience?.length || Boolean(audienceIssue) || templateUnresolved || draft.textRejected}
            onPress={() => {
              if (audienceIssue || !audience?.length) return;
              if (!validateMoment()) { setChoosingAudience(false); return; }
              setChoosingAudience(false);
              if (step === 'moment') update({ step: 'send' });
              void publish(true);
            }} />}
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
          disabled={busy || draft.publishPending} onPress={() => editQuestions('send')} />} />
      {templateDialog}
    </ScrollScreen>
  );
}
