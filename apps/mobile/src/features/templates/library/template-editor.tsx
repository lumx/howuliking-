import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, usePreventRemove } from 'expo-router';
import { BackHandler, Text, View } from 'react-native';
import { Button, ChoiceRow, Dialog, FormSection, Notice, RowGroup, Screen, ScreenHeader, TextField } from '@/design-system/ui';
import { TermsRecovery } from '@/features/account/terms-consent';
import { TagPicker } from '@/features/templates/template-tags';
import { QuestionEditor } from '@/features/rounds/question-editor';
import { useStyles } from './styles';
import { destinations, retryAfterBackup, type TemplateDraft } from './model';
import type { libraryActions } from './library-actions';
import { type TemplateLibrary } from './use-template-library';

export function TemplateEditor({ draft, library, previewModal, saveDraft, openOnlinePreview }: {
  draft: TemplateDraft;
  library: TemplateLibrary;
  previewModal: ReactNode;
} & Pick<ReturnType<typeof libraryActions>, 'saveDraft' | 'openOnlinePreview'>) {
  const styles = useStyles();
  const {
    autosave, checkpoint, recovered, finishDraft, recoveryError, sessionId, demoMode, saving, error, setError, attemptRef, setDraft, showErrors,
    showDetails, setShowDetails, nameInput, descriptionInput, editorFocus,
  } = library;

  const descriptionField = useRef<ComponentRef<typeof View>>(null);
  const [original] = useState(draft);
  const [showVisibility, setShowVisibility] = useState(false);
  const [discard, setDiscard] = useState<{ repeat?: () => void }>();
  const changed = recovered || draft.title !== original.title || draft.description !== original.description
    || draft.destination !== original.destination || draft.pendingPrompt !== original.pendingPrompt
    || draft.tags.join(',') !== original.tags.join(',') || draft.questions.length !== original.questions.length
    || draft.questions.some((question, index) => question.prompt !== original.questions[index].prompt);
  useEffect(() => {
    if (saving) return;
    if (changed) autosave(draft);
    else finishDraft();
  }, [autosave, changed, draft, finishDraft, saving]);
  const close = useCallback(() => {
    finishDraft();
    setDraft(null);
    setError(undefined);
  }, [finishDraft, setDraft, setError]);
  const cancel = useCallback(() => {
    if (saving) return;
    if (changed) setDiscard({});
    else close();
  }, [changed, close, saving]);
  usePreventRemove(changed || saving, ({ repeat }) => {
    if (!saving) setDiscard({ repeat });
  });
  useFocusEffect(useCallback(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => back.remove();
  }, [cancel]));

  const { previousAudience } = library;
  const uncertainShare = previousAudience !== draft.destination &&
    (previousAudience === 'LISTED' || previousAudience === 'LINK' && draft.destination !== 'LISTED');
  const hasDetails = Boolean(draft.description.trim() || draft.tags.length);
  const showTemplateDetails = draft.destination === 'LISTED' || showDetails;
  const visibility = destinations.find(option => option.key === draft.destination)?.label;
  return (
    <Screen accent="templates">
      <QuestionEditor ref={editorFocus} pinFooter templateMode headerInputRefs={[nameInput]} footerInputRef={descriptionInput} footerFieldRef={descriptionField}
        showErrors={showErrors} disabled={saving} draft={draft}
        onChange={(change) => setDraft((current) => current ? { ...current, ...change } : current)}
        header={<>
          <ScreenHeader banner="templates" title={draft.original?.borrowed ? 'Customize a copy' : draft.original ? 'Edit template' : 'New template'}
            back={{ label: 'Cancel editing', disabled: saving, onPress: cancel }} />
          <View style={styles.editorIntro}>
            <TextField ref={nameInput} label="Template name" required spaceAfter={false} editable={!saving} value={draft.title}
              multiline scrollEnabled={false} submitBehavior="blurAndSubmit" style={styles.wrappingField}
              onChangeText={title => setDraft(current => current ? { ...current, title: title.replace(/[\r\n]+/g, ' ') } : current)}
              placeholder="A night out" maxLength={80} error={showErrors && !draft.title.trim() ? 'Give your template a name.' : undefined} />
            <FormSection title="Questions (1–10)">
              {draft.questions.length > 1 && <Text style={styles.count}>Tap the arrows to move or remove a question. Hold to drag.</Text>}
            </FormSection>
          </View>
        </>}
        afterQuestions={!demoMode && <>
          <FormSection>
            <Button label="Template visibility" accessibilityLabel={`Template visibility, ${visibility}`}
              icon={showVisibility ? 'chevron-up' : 'chevron-down'} variant="secondary" disabled={saving}
              onPress={() => setShowVisibility(!showVisibility)} />
            {showVisibility ? <View accessibilityRole="radiogroup" accessibilityLabel="Template visibility">
              <RowGroup>{destinations.map(d =>
                <ChoiceRow role="radio" key={d.key} label={d.key === 'PHONE' && draft.original && !draft.original.phone ? 'Save a separate phone copy' : d.label}
                  detail={d.detail}
                  checked={draft.destination === d.key} disabled={saving}
                  onPress={() => {
                    if (draft.destination === 'LISTED' && hasDetails) setShowDetails(true);
                    setDraft({ ...draft, destination: d.key });
                  }} />)}</RowGroup>
            </View> : <Text style={styles.count}>{visibility}</Text>}
            {draft.original?.everListed && <Text style={styles.count}>Changing the questions creates a new edition with its own ratings.</Text>}
          </FormSection>
          <FormSection title={showTemplateDetails ? 'Description and tags' : undefined}>
            {showTemplateDetails && <>
              <View ref={descriptionField} collapsable={false}>
                <TextField ref={descriptionInput} label="Short description" required={draft.destination === 'LISTED'} value={draft.description} maxLength={160} editable={!saving}
                  spaceAfter={false} multiline scrollEnabled={false} submitBehavior="blurAndSubmit" style={styles.wrappingField}
                  onChangeText={description => setDraft(current => current ? { ...current, description: description.replace(/[\r\n]+/g, ' ') } : current)}
                  error={showErrors && draft.destination === 'LISTED' && !draft.description.trim() ? 'Describe this template to publish it.' : undefined} />
              </View>
              {sessionId && <TagPicker value={draft.tags} sessionId={sessionId} disabled={saving}
                onChange={update => setDraft(current => current ? { ...current, tags: update(current.tags) } : current)} />}
            </>}
            {draft.destination !== 'LISTED' && <Button label={showDetails ? 'Hide description and tags' : hasDetails ? 'Show description and tags' : 'Add description or tags'}
              icon={showDetails ? 'chevron-up' : hasDetails ? 'chevron-down' : 'add-outline'} variant={showDetails ? 'ghost' : 'secondary'}
              disabled={saving} onPress={() => setShowDetails(!showDetails)} />}
          </FormSection>
        </>}
        footer={<>
          {uncertainShare && <Notice tone="info" message="An earlier save may already be shared. Check My templates to change its access. This saves a separate copy." />}
          {recoveryError && <Notice message={recoveryError}
            action={{ label: 'Retry backup', disabled: saving, onPress: () => void checkpoint(draft).catch(() => {}) }} />}
          <Notice transient message={recoveryError && error === retryAfterBackup ? '' : error ?? ''} action={draft.conflictSourceId ? { label: 'Review latest version', onPress: () => {
            if (draft.conflictSourceId) void openOnlinePreview('latest', draft.conflictSourceId);
          } } : undefined} />
          {draft.conflictSourceId && <Button label="Keep as a new draft" variant="ghost" onPress={() => {
            attemptRef.current = null;
            library.setPreviousAudience(undefined);
            setDraft({ ...draft, original: undefined, sourceId: draft.conflictSourceId, conflictSourceId: undefined });
            setError(undefined);
          }} />}
          {library.page.termsRequired && draft.destination !== 'PHONE'
            ? <TermsRecovery message="Review the updated terms to save online, or choose On this phone." />
            : <Button label={saving ? 'Saving…' : draft.destination === 'LISTED' ? 'Publish to Discover' : 'Save template'} icon="checkmark" busy={saving}
            onPress={saveDraft} disabled={saving || Boolean(draft.conflictSourceId)} />}
        </>}
      />
      {discard && <Dialog title="Discard changes?" message="Your edits to this template will be lost."
        closeLabel="Keep editing" onClose={() => setDiscard(undefined)}>
        <Button label="Discard changes" variant="danger" onPress={() => {
          close();
          discard.repeat?.();
        }} />
      </Dialog>}
      {previewModal}
    </Screen>
  );
}
