import { Keyboard, Share } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { changeVisibility } from '../template-edits';
import { templateRow as mapTemplate } from '@/use-directory';
import { ResponseError } from '@howuliking/api-client';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { deletePhoneTemplate, sameSnapshot, syncReceipt, writePhoneTemplate, type PhoneTemplate } from '@/features/templates/phone-templates';
import { appendPendingQuestion, questionDraftError } from '@/features/rounds/question-draft';
import { copyOrRetryTemplate, createOrRetryTemplate, TemplateEditConflict } from '@/features/templates/save-template';
import { TemplateBackupError, retryAfterBackup, type TemplateRow, deletionNotice, templateClient, shareUrl } from './model';
import { type TemplateLibrary } from './use-template-library';

export function libraryActions(library: TemplateLibrary) {
  const {
    router, setDemoTemplates, sessionId, demoMode, capture, search, setSearch, params, tab,
    setTab, page, setLocal, phoneRead, owner, reloadPhone, busy, setSaving, setError,
    setNotice, attemptRef, draft, setDraft, setShowErrors, nameInput, descriptionInput,
    editorFocus, selected, setSelected, setPreviewState,
    previewRequest, setManagedId, setLibraryDialog, preview, managed, endSelection,
  } = library;

  async function saveDraft() {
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
    if (draft.destination === 'LISTED' && !draft.description.trim()) {
      editorFocus.current?.revealFooter();
      requestAnimationFrame(() => descriptionInput.current?.focus());
      return;
    }
    const ready = appendPendingQuestion(draft, randomUUID);
    if (!ready) return;
    const questions = ready.questions.map((question) => question.prompt.trim());
    if (!demoMode && !sessionId) { goToSignIn(); return; }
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
          questions: ready.questions.map((question, position) => ({ ...question, prompt: questions[position], position })),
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
          tagIds: draft.tags, questions: ready.questions.map((q, i) => ({ ...q, prompt: questions[i], position: i })) };
        writePhoneTemplate(owner, item);
        saved = item;
      } else {
        const client = templateClient(sessionId);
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
              await library.checkpoint(draft);
              if (!current()) throw new Error('The active session changed.');
            });
        }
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
      // Backup failures already have a local retry action in the editor.
      if (cause instanceof TemplateBackupError) {
        if (current()) setError(retryAfterBackup);
        return;
      }
      const failure = await describeApiError(cause, 'Couldn’t save the template. Try again.');
      if (!current()) return;
      library.setPreviousAudience(attemptRef.current?.id ? undefined : attemptRef.current?.input.visibility);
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
  }

  function showSavedPreview(saved: TemplateRow | string) {
    library.finishDraft();
    setDraft(null);
    setTab('mine');
    setSearch('');
    if (typeof saved === 'string') void openOnlinePreview('saved', saved);
    else setPreviewState({ mode: 'saved', id: saved.id, item: saved });
  }

  async function openOnlinePreview(mode: 'saved' | 'latest', id: string) {
    const current = capture();
    if (!sessionId || !current()) return;
    previewRequest.current?.abort();
    const request = new AbortController();
    previewRequest.current = request;
    Keyboard.dismiss();
    setPreviewState({ mode, id });
    try {
      const latest = await templateClient(sessionId).getTemplate({ id }, { signal: request.signal });
      if (!request.signal.aborted && current()) setPreviewState({ mode, id, item: mapTemplate(latest) });
    } catch (cause) {
      const denied = accessDenialStatus(cause);
      const failure = await describeApiError(cause, mode === 'latest' ? 'Couldn’t open the latest version.' : 'Couldn’t open this template.');
      if (!request.signal.aborted && current()) setPreviewState({ mode, id, error: denied === 403 || denied === 404
        ? 'This template is no longer available.' : failure.message, retryable: !denied });
    }
  }

  function closePreview() {
    previewRequest.current?.abort();
    setPreviewState(undefined);
  }

  function applyEditsToLatest() {
    if (!preview) return;
    attemptRef.current = null;
    library.setPreviousAudience(undefined);
    setDraft(current => current && { ...current, original: preview, conflictSourceId: undefined });
    setError(undefined);
    closePreview();
  }

  function goToSignIn() {
    router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/templates' } });
  }

  function openRound(templateId: string) {
    const current = capture();
    if (!current()) return;
    const route = { pathname: '/new-round' as const, params: { templateId, selection: randomUUID() } };
    if (params.picker || params.fromDraft) router.dismissTo(route);
    else router.push(route);
  }

  async function manage(item: TemplateRow, action: 'unpublish' | 'delete' | 'share' | 'online') {
    const current = capture();
    if (busy.current || !current()) return;
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    busy.current = true;
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (action === 'share') {
        if (item.shareId) await Share.share({ message: shareUrl(item.shareId) });
        return;
      }
      const client = templateClient(sessionId);
      if (action === 'online') {
        if (!owner || !item.sourceShareId) {
          setError('Couldn’t save this copy online. Reopen the template and try again.');
          return;
        }
        const id = await copyOrRetryTemplate(client, owner, item.sourceShareId);
        if (!current()) return;
        const online = mapTemplate(await client.getTemplate({ id }));
        if (!current()) return;
        const matches = sameSnapshot(item, online);
        if (matches) deletePhoneTemplate(owner, item.id);
        void reloadPhone('Couldn’t refresh the templates on this phone.');
        setManagedId(undefined);
        setNotice(matches ? { message: 'Saved privately online.', tone: 'success' }
          : { message: 'The online copy differs. Your original copy is still on this phone.', tone: 'info' });
      } else if (action === 'delete') {
        if (!demoMode && item.phone && owner) deletePhoneTemplate(owner, item.id);
        else if (!demoMode) await client.deleteTemplate({ id: item.id });
        if (!current()) return;
        await removeLocal(item.id);
        if (!current()) return;
        setManagedId(undefined);
        setNotice({ message: deletionNotice([item]), tone: 'success' });
      } else if (action === 'unpublish') {
        if (demoMode) await setDemoTemplates(current => current.map(value => value.id === item.id ? { ...value, isPublic: false, shareId: null } : value));
        else await changeVisibility(sessionId, item, 'PRIVATE');
        if (!current()) return;
        setNotice({ message: 'Template unpublished.', tone: 'success' });
      }
      if (!demoMode && action !== 'delete') void page.refresh();
    } catch (cause) {
      const failure = await describeApiError(cause, `Couldn’t ${action} the template. Try again.`);
      if (!current()) return;
      if (action === 'unpublish' && failure.code === 'TEMPLATE_CHANGED') {
        try {
          const latest = await templateClient(sessionId).getTemplate({ id: item.id });
          if (!current()) return;
          page.replace(latest);
          if (latest.shareId) setError('This template changed on another device. Review the latest version before trying Unpublish again.');
          else setNotice({ message: 'Template is already private.', tone: 'info' });
        } catch (refreshError) {
          if (!current()) return;
          if (accessDenialStatus(refreshError)) page.remove(item.id);
          setError('Couldn’t reload this template. Refresh your library before trying again.');
        }
      } else setError(failure.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function removeLocal(id: string) {
    if (demoMode) await setDemoTemplates(current => current.filter(item => item.id !== id));
    else {
      page.remove(id);
      setLocal(current => current.filter(item => item.id !== id));
      if (phoneRead.current && id.startsWith('phone-')) void reloadPhone();
    }
  }

  async function deleteSelected() {
    const current = capture();
    if (busy.current || !selected.length || !current()) return;
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    busy.current = true;
    setSaving(true);
    setError(undefined);
    const client = templateClient(sessionId);
    try {
      for (const { id, phone } of selected) {
        try {
          if (!demoMode && phone && owner) deletePhoneTemplate(owner, id);
          else if (!demoMode) await client.deleteTemplate({ id });
        } catch (failure) {
          if (!(failure instanceof ResponseError && failure.response.status === 404)) throw failure;
        }
        if (!current()) return;
        await removeLocal(id);
        if (!current()) return;
        setSelected(current => current.filter(value => value !== id));
      }
      endSelection();
      setNotice({ message: deletionNotice(selected), tone: 'success' });
    } catch (failure) {
      const problem = await describeApiError(failure, 'Couldn’t finish deleting the selection.');
      if (current()) setError(problem.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function confirmSelection() {
    const current = capture();
    if (busy.current || !current()) return;
    if (!selected.length) return;
    setLibraryDialog({ kind: 'selection', current });
  }

  function confirmDelete() {
    const current = capture();
    if (managed && !busy.current && current()) setLibraryDialog({ kind: 'item', id: managed.id, current });
  }

  return {
    saveDraft, openOnlinePreview, closePreview, applyEditsToLatest, openRound, manage,
    deleteSelected, confirmSelection, confirmDelete,
  };
}
