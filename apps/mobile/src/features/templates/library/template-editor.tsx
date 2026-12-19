import { createApiConfiguration } from '@/api';
import { TemplatesApi } from '@howuliking/api-client';
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useFocusEffect, usePreventRemove, useRouter } from 'expo-router';
import { BackHandler, Text, View, Keyboard, type TextInput } from 'react-native';
import { Button, ChoiceRow, Dialog, FormSection, Notice, RowGroup, Screen, ScreenHeader, TextField } from '@/design-system/ui';
import { TermsRecovery } from '@/features/account/terms-consent';
import { TagPicker } from '@/features/templates/template-tags';
import { QuestionEditor, type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { useStyles } from './styles';
import { destinations, retryAfterBackup, type TemplateDraft, TemplateBackupError, type TemplateRow } from './model';
import { useSession, setDemoTemplates } from '@/state';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { type useTemplateRecovery } from './use-template-recovery';
import { randomUUID } from 'expo-crypto';
import { changeVisibility } from '../template-edits';
import { templateRow as mapTemplate } from '@/use-directory';
import { describeApiError } from '@/api-errors';
import { syncReceipt, writePhoneTemplate, type PhoneTemplate } from '@/features/templates/phone-templates';
import { appendPendingQuestion, questionDraftError } from '@/features/rounds/question-draft';
import { createOrRetryTemplate, TemplateEditConflict } from '@/features/templates/save-template';

export function TemplateEditor({ draft, recovery, previewModal, setDraft, error, setError, termsRequired, refresh, showSavedPreview, openOnlinePreview }: {
  draft: TemplateDraft;
  recovery: ReturnType<typeof useTemplateRecovery>;
  previewModal: ReactNode;
  setDraft: Dispatch<SetStateAction<TemplateDraft | null>>;
  error?: string;
  setError: (message?: string) => void;
  termsRequired?: boolean;
  refresh: () => void;
  showSavedPreview: (saved: TemplateRow | string, removePhoneId?: string) => void;
  openOnlinePreview: (mode: 'latest', id: string) => void;
}) {
  const styles = useStyles();
  const router = useRouter();
  const { sessionId, demoMode, user } = useSession();
  const owner = user?.id;
  const { capture } = useFocusedActionScope();
  const { autosave, checkpoint, recovered, finishDraft, recoveryError, attemptRef, previousAudience } = recovery;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [showDetails, setShowDetails] = useState(Boolean(draft.description || draft.tags.length));
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descriptionInput = useRef<ComponentRef<typeof TextInput>>(null);
  const editorFocus = useRef<QuestionEditorFocus>(null);

  async function saveDraft() {
    const current = capture();
    if (busy.current || !current()) return;
    const title = draft.title.trim();
    setShowErrors(true);
    if (!title) {
      editorFocus.current?.revealHeader();
      requestAnimationFrame(() => nameInput.current?.focus());
      return;
    }
    if (questionDraftError(draft)) { editorFocus.current?.focusInvalid(); return; }
    if (draft.destination === 'LISTED' && !draft.description.trim()) {
      editorFocus.current?.revealFooter();
      requestAnimationFrame(() => descriptionInput.current?.focus());
      return;
    }
    const ready = appendPendingQuestion(draft, randomUUID);
    if (!ready) return;
    const rows = ready.questions.map((q, position) => ({ ...q, prompt: q.prompt.trim(), position }));
    const questions = rows.map(q => q.prompt);
    if (!demoMode && !sessionId) { router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/templates' } }); return; }
    Keyboard.dismiss();
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      if (demoMode) {
        const saved: TemplateRow = {
          ...draft.original,
          id: draft.original?.id ?? randomUUID(),
          title,
          questions: rows,
          builtIn: false, phone: true,
        };
        await setDemoTemplates(current => draft.original
          ? current.map(item => item.id === saved.id ? { ...item, ...saved } : item) : [...current, saved]);
        if (current()) showSavedPreview(saved);
        return;
      }
      if (!owner || !sessionId) return;
      const original = draft.original;
      const changedQuestions = !original || original.questions.length !== questions.length ||
        questions.some((prompt, index) => original.questions[index].prompt !== prompt);
      const changedMetadata = original && (title !== original.title || draft.description.trim() !== (original.description ?? '') ||
        [...draft.tags].sort().join() !== [...(original.tagIds ?? [])].sort().join());
      const fork = original?.borrowed || original?.everListed && changedQuestions;
      if (original?.borrowed && !changedQuestions && !changedMetadata) {
        setError('Change the title, description, tags or questions to create your own edition.');
        return;
      }
      const sourceId = original?.borrowed ? original.sourceId : fork ? original?.id : original?.sourceId ?? draft.sourceId;
      let saved: TemplateRow | string;
      if (draft.destination === 'PHONE') {
        const id = original?.phone && !fork ? original.id : 'phone-' + randomUUID();
        const item: PhoneTemplate = { id, title, phone: true, builtIn: false, sourceId, description: draft.description.trim(),
          sourceShareId: original?.borrowed ? original.sourceShareId : fork ? original?.shareId ?? undefined : original?.sourceShareId,
          tagIds: draft.tags, questions: rows };
        writePhoneTemplate(owner, item);
        saved = item;
      } else {
        const client = new TemplatesApi(createApiConfiguration({ sessionId }));
        if (original?.phone && original.borrowed) {
          await syncReceipt(owner, sessionId, original as PhoneTemplate);
          if (!current()) return;
        }
        const templateInput = { name: title, questions, description: draft.description.trim(), tagIds: new Set(draft.tags), sourceId, visibility: draft.destination };
        const updating = original && !original.phone && !fork;
        if (updating && !changedQuestions && !changedMetadata) {
          saved = mapTemplate(await changeVisibility(sessionId, original, draft.destination));
        } else {
          saved = updating ? mapTemplate(await client.saveTemplate({ id: original.id, templateInput, expectedRevision: original.editRevision }))
            : await createOrRetryTemplate(client, templateInput, attemptRef, async () => {
              await recovery.checkpoint(draft);
              if (!current()) throw new Error('The active session changed.');
            });
        }
        if (!current()) return;
      }
      showSavedPreview(saved, original?.phone && !fork && draft.destination !== 'PHONE' ? original.id : undefined);
    } catch (cause) {
      // Backup failures already have a local retry action in the editor.
      if (cause instanceof TemplateBackupError) {
        if (current()) setError(retryAfterBackup);
        return;
      }
      const failure = await describeApiError(cause, 'Couldn’t save the template. Try again.');
      if (!current()) return;
      recovery.setPreviousAudience(attemptRef.current?.id ? undefined : attemptRef.current?.input.visibility);
      const missingRevision = failure.code === 'TEMPLATE_REVISION_REQUIRED';
      if (cause instanceof TemplateEditConflict || failure.code === 'TEMPLATE_CHANGED' || missingRevision) {
        const source = attemptRef.current?.id ?? draft.original?.id;
        setDraft(current => current && { ...current, conflictSourceId: source });
        setError(missingRevision ? 'Review the latest version before saving. Your edits are still here.'
          : 'This template changed on another device. Your edits are still here.');
        refresh();
      } else if (failure.code === 'TEXT_FLAGGED' && draft.destination === 'LISTED') {
        setError('This wording can’t be listed in Discover. Check the name, description and questions for insults, threats or ratings of people’s looks.');
      } else if (failure.code === 'TEXT_FLAGGED' && draft.destination !== 'PHONE') {
        setError('Edit the template before saving. Avoid threats and abuse. Ask for scores on your looks only in a private round.');
      } else setError(failure.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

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

  const uncertainShare = previousAudience !== draft.destination &&
    (previousAudience === 'LISTED' || previousAudience === 'LINK' && draft.destination !== 'LISTED');
  const hasDetails = Boolean(draft.description.trim() || draft.tags.length);
  const showTemplateDetails = draft.destination === 'LISTED' || showDetails;
  const visibility = destinations.find(option => option.key === draft.destination)?.label;
  return (
    <Screen accent="templates">
      <QuestionEditor ref={editorFocus} templateMode titleInput={nameInput} footerInputRef={descriptionInput} footerFieldRef={descriptionField}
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
            recovery.setPreviousAudience(undefined);
            setDraft({ ...draft, original: undefined, sourceId: draft.conflictSourceId, conflictSourceId: undefined });
            setError(undefined);
          }} />}
          {termsRequired && draft.destination !== 'PHONE'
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
