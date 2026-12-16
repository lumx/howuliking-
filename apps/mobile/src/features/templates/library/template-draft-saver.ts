import { Keyboard } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { templateRow as mapTemplate } from '@/use-directory';
import { describeApiError } from '@/api-errors';
import { deletePhoneTemplate, syncReceipt, writePhoneTemplate, type PhoneTemplate } from '@/features/templates/phone-templates';
import { appendPendingQuestion, questionDraftError } from '@/features/rounds/question-draft';
import { createOrRetryTemplate, TemplateEditConflict } from '@/features/templates/save-template';
import { type TemplateRow, templateClient } from './model';
import { type TemplateLibrary } from './use-template-library';

export function templateDraftSaver(library: TemplateLibrary, showSavedPreview: (item: TemplateRow | string) => void,
  goToSignIn: () => void) {
  const {
    setDemoTemplates, sessionId, demoMode, capture, search, tab,
    page, owner, reloadPhone, busy, setSaving, setError,
    attemptRef, draft, setDraft, setShowErrors, nameInput, descriptionInput,
    editorFocus,
  } = library;

  return async function saveDraft() {
    const current = capture();
    if (!draft || busy.current || !current()) return;
    const title = draft.title.trim();
    setShowErrors(true);
    if (!title) {
      editorFocus.current?.revealHeader();
      requestAnimationFrame(() => nameInput.current?.focus());
      return;
    }
    if (questionDraftError(draft)) { editorFocus.current?.focusInvalid(); return; }
    if (draft.destination === 'LISTED' && !draft.description.trim()) { descriptionInput.current?.focus(); return; }
    const ready = appendPendingQuestion(draft, randomUUID);
    if (!ready) return;
    const questions = ready.questions.map((question) => question.prompt.trim());
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    Keyboard.dismiss();
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const localCover = draft.cover === undefined ? draft.original?.localCover : draft.cover?.uri;
      if (demoMode) {
        const saved: TemplateRow = {
          ...draft.original, localCover, phone: true,
          id: draft.original?.id ?? randomUUID(),
          title,
          questions: ready.questions.map((question, position) => ({ ...question, prompt: questions[position], position })),
          builtIn: false,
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
      const changedMetadata = original && (draft.cover != null || title !== original.title || draft.description.trim() !== (original.description ?? '') ||
        [...draft.tags].sort().join() !== [...(original.tagIds ?? [])].sort().join());
      const fork = original?.borrowed || original?.everListed && changedQuestions;
      if (original?.borrowed && !changedQuestions && !changedMetadata) {
        setError('Change the title, description, cover, tags or questions to create your own edition.');
        return;
      }
      const sourceId = original?.borrowed ? original.sourceId : fork ? original?.id : original?.sourceId ?? draft.sourceId;
      let saved: TemplateRow | string;
      if (draft.destination === 'PHONE') {
        const id = original?.phone && !fork ? original.id : 'phone-' + randomUUID();
        const item: PhoneTemplate = { id, title, localCover, phone: true, builtIn: false, sourceId, description: draft.description.trim(),
          sourceShareId: original?.borrowed ? original.sourceShareId : fork ? original?.shareId ?? undefined : original?.sourceShareId,
          tagIds: draft.tags, questions: ready.questions.map((q, i) => ({ ...q, prompt: questions[i], position: i })) };
        writePhoneTemplate(owner, item);
        saved = item;
      } else {
        const client = templateClient(sessionId);
        if (original?.phone && original.borrowed) {
          await syncReceipt(owner, sessionId, original as PhoneTemplate);
          if (!current()) return;
        }
        let coverId = draft.cover === undefined && !original?.borrowed ? original?.coverId : undefined;
        if (localCover) {
          const { uploadTemplateCover, PhotoPendingError, PhotoProcessingError } = await import('@/photo-uploads');
          if (!current()) return;
          const key = draft.cover?.key ?? randomUUID();
          if (!draft.cover) setDraft(value => value && { ...value, cover: { uri: localCover, key } });
          try {
            coverId = await uploadTemplateCover(localCover, key, sessionId);
          } catch (cause) {
            if (!(cause instanceof PhotoPendingError || cause instanceof PhotoProcessingError)) throw cause;
            if (!current()) return;
            if (cause instanceof PhotoProcessingError) {
              const retryKey = randomUUID();
              setDraft(value => value && { ...value, cover: { uri: localCover, key: retryKey } });
            }
            setError(cause.message);
            return;
          }
          if (!current()) return;
        }
        const templateInput = {
          name: title, questions, description: draft.description.trim(), tagIds: new Set(draft.tags), sourceId,
          visibility: draft.destination, coverId, removeCover: draft.cover === null && !fork && original?.coverId ? true : undefined,
        };
        const updating = original && !original.phone && !fork;
        saved = updating ? mapTemplate(await client.saveTemplate({ id: original.id, templateInput, expectedRevision: original.editRevision }))
          : await createOrRetryTemplate(client, templateInput, attemptRef);
        if (!current()) return;
      }
      showSavedPreview(saved);
      try {
        if (draft.destination !== 'PHONE' && original?.phone && !fork) deletePhoneTemplate(owner, original.id);
        void reloadPhone('Couldn’t refresh the templates on this phone.');
      } catch {
        setError('Couldn’t refresh the templates on this phone.');
      }
      if (!search && tab === 'mine') void page.refresh();
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t save the template. Try again.');
      if (!current()) return;
      const missingRevision = failure.code === 'TEMPLATE_REVISION_REQUIRED';
      if (cause instanceof TemplateEditConflict || failure.code === 'TEMPLATE_CHANGED' || missingRevision) {
        const source = attemptRef.current?.id ?? draft.original?.id;
        setDraft(current => current && { ...current, conflictSourceId: source });
        setError(missingRevision ? 'Review the latest version before saving. Your edits are still here.'
          : 'This template changed on another device. Your edits are still here.');
        void page.refresh();
      } else if (failure.code === 'TEXT_FLAGGED' && draft.destination === 'LISTED') {
        setError('This wording can’t be listed in Discover. Check the name, description and questions for insults, threats or ratings of people’s looks.');
      } else if (failure.code === 'TEXT_FLAGGED' && draft.destination !== 'PHONE') {
        setError('Edit the template before saving. Avoid threats and abuse. Ask for scores on your looks only in a private round.');
      } else setError(failure.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
}
