import { templateDraftSaver } from './template-draft-saver';
import { Keyboard, Share } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { templateRow as mapTemplate } from '@/use-directory';
import { ResponseError } from '@howuliking/api-client';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { deletePhoneTemplate, sameSnapshot } from '@/features/templates/phone-templates';
import { copyOrRetryTemplate } from '@/features/templates/save-template';
import { type TemplateRow, templateClient, shareUrl } from './model';
import { type TemplateLibrary } from './use-template-library';

export function libraryActions(library: TemplateLibrary) {
  const {
    router, setDemoTemplates, sessionId, demoMode, capture, setSearch,
    params, setTab, page, setLocal, phoneRead, owner,
    reloadPhone, busy, setSaving, setError, setNotice, attemptRef,
    setDraft, setSelectionAttempted, selected, setSelected, setPreviewState, previewRequest,
    setManagedId, setLibraryDialog, preview, managed, endSelection,
  } = library;

  const saveDraft = templateDraftSaver(library, showSavedPreview, goToSignIn);

  function showSavedPreview(saved: TemplateRow | string) {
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
        setNotice({ message: 'Template deleted.', tone: 'success' });
      } else if (action === 'unpublish') {
        if (demoMode) await setDemoTemplates(current => current.map(value => value.id === item.id ? { ...value, isPublic: false, shareId: null } : value));
        else await client.unpublishTemplate({ id: item.id });
        if (!current()) return;
        setNotice({ message: 'Template unpublished.', tone: 'success' });
      }
      if (!demoMode && action !== 'delete') void page.refresh();
    } catch (cause) {
      const failure = await describeApiError(cause, `Couldn’t ${action} the template. Try again.`);
      if (current()) setError(failure.message);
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
      for (const id of selected) {
        try {
          if (id.startsWith('phone-') && owner) deletePhoneTemplate(owner, id);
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
      setNotice({ message: selected.length === 1 ? 'Template deleted.' : `${selected.length} templates deleted.`, tone: 'success' });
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
    if (!selected.length) { setSelectionAttempted(true); return; }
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
