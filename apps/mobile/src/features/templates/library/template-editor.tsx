import { Text, View } from 'react-native';
import { Button, ChoiceRow, FormSection, Notice, RowGroup, Screen, ScreenHeader, TextField } from '@/design-system/ui';
import { TagPicker } from '@/features/templates/template-tags';
import { QuestionEditor } from '@/features/rounds/question-editor';
import { useStyles } from './styles';
import { destinations, type TemplateDraft } from './model';
import type { libraryActions } from './library-actions';
import { type TemplateLibrary } from './use-template-library';
import type { ReactNode } from 'react';

export function TemplateEditor({ draft, library, previewModal, saveDraft, openOnlinePreview }: {
  draft: TemplateDraft;
  library: TemplateLibrary;
  previewModal: ReactNode;
} & Pick<ReturnType<typeof libraryActions>, 'saveDraft' | 'openOnlinePreview'>) {
  const styles = useStyles();
  const {
    sessionId, demoMode, saving, error, setError, attemptRef, setDraft, showErrors,
    showDetails, setShowDetails, nameInput, descriptionInput, editorFocus,
  } = library;

  const hasDetails = Boolean(draft.description.trim() || draft.tags.length);
  const showTemplateDetails = draft.destination === 'LISTED' || showDetails;
  return (
    <Screen accent="templates">
      <QuestionEditor ref={editorFocus} headerInputRefs={[nameInput]} showErrors={showErrors} disabled={saving} draft={draft}
        onChange={(change) => setDraft((current) => current ? { ...current, ...change } : current)}
        header={<>
          <ScreenHeader banner="templates" title={draft.original?.borrowed ? 'Customize a copy' : draft.original ? 'Edit template' : 'New template'}
            back={{ label: 'Cancel editing', disabled: saving, onPress: () => { setDraft(null); setError(undefined); } }} />
          <View style={styles.editorIntro}>
            <TextField ref={nameInput} label="Name" required spaceAfter={false} editable={!saving} value={draft.title}
              multiline scrollEnabled={false} submitBehavior="blurAndSubmit" style={styles.wrappingField}
              onChangeText={title => setDraft(current => current ? { ...current, title: title.replace(/[\r\n]+/g, ' ') } : current)}
              placeholder="A night out" maxLength={80} error={showErrors && !draft.title.trim() ? 'Give your template a name.' : undefined} />
            <FormSection title="Questions" />
          </View>
        </>}
        afterQuestions={!demoMode && <>
          <FormSection title="Save location and visibility">
            <RowGroup>{destinations.map(d =>
              <ChoiceRow role="radio" key={d.key} label={d.key === 'PHONE' && draft.original && !draft.original.phone ? 'Save a separate phone copy' : d.label}
                detail={draft.destination === d.key ? d.detail : undefined}
                checked={draft.destination === d.key} disabled={saving}
                onPress={() => {
                  if (draft.destination === 'LISTED' && hasDetails) setShowDetails(true);
                  setDraft({ ...draft, destination: d.key });
                }} />)}</RowGroup>
            {draft.original?.everListed && <Text style={styles.count}>Changing the questions creates a new edition with its own ratings.</Text>}
          </FormSection>
          <FormSection title={showTemplateDetails ? 'Description and tags' : undefined}>
            {showTemplateDetails && <>
              <TextField ref={descriptionInput} label="Short description" required={draft.destination === 'LISTED'} value={draft.description} maxLength={160} editable={!saving}
                spaceAfter={false} multiline scrollEnabled={false} submitBehavior="blurAndSubmit" style={styles.wrappingField}
                onChangeText={description => setDraft(current => current ? { ...current, description: description.replace(/[\r\n]+/g, ' ') } : current)}
                error={showErrors && draft.destination === 'LISTED' && !draft.description.trim() ? 'Add a short description to list your template.' : undefined} />
              {sessionId && <TagPicker value={draft.tags} sessionId={sessionId} disabled={saving}
                onChange={update => setDraft(current => current ? { ...current, tags: update(current.tags) } : current)} />}
            </>}
            {draft.destination !== 'LISTED' && <Button label={showDetails ? 'Hide description and tags' : hasDetails ? 'Show description and tags' : 'Add description or tags'}
              icon={showDetails ? 'chevron-up' : hasDetails ? 'chevron-down' : 'add-outline'} variant={showDetails ? 'ghost' : 'secondary'}
              disabled={saving} onPress={() => setShowDetails(!showDetails)} />}
          </FormSection>
        </>}
        footer={<>
          <Notice transient message={error ?? ''} action={draft.conflictSourceId ? { label: 'Review latest version', onPress: () => {
            if (draft.conflictSourceId) void openOnlinePreview('latest', draft.conflictSourceId);
          } } : undefined} />
          {draft.conflictSourceId && <Button label="Keep as a new draft" variant="ghost" onPress={() => {
            attemptRef.current = null;
            setDraft({ ...draft, original: undefined, sourceId: draft.conflictSourceId, conflictSourceId: undefined });
            setError(undefined);
          }} />}
          <Button label={saving ? 'Saving…' : draft.destination === 'LISTED' ? 'Save to public directory' : 'Save template'} icon="checkmark" busy={saving}
            onPress={saveDraft} disabled={saving || Boolean(draft.conflictSourceId)} />
        </>}
      />
      {previewModal}
    </Screen>
  );
}
