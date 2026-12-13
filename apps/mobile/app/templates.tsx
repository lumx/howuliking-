import { AccountScreen } from '@/components/account-screen';
import { GalleryIcon } from '@/components/gallery-icon';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Keyboard, Platform, Pressable, SectionList, Share, StyleSheet, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useRouter, useLocalSearchParams, useFocusEffect, useNavigation, type NativeStackNavigationProp } from 'expo-router';
import { PageControls, templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { ResponseError, TemplatesApi } from '@howuliking/api-client';
import { ChoiceRow } from '@/components/action-row';
import { TemplateCover, TemplateThumbnail, isFeaturedStarter } from '@/components/template-art';
import { TemplateHighlight, templatePositions, type TemplatePosition } from '@/components/listing-podium';
import { ActionFooter, Button, Divider, ErrorState, FieldError, FormSection, iconButtonSize, KeyboardLayout, Notice, OptionsButton, RowGroup, Screen, ScreenHeader, ScreenModal, ScrollScreen, Segments, SearchEmpty, SearchField, TextField } from '@/components/ui';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { DirectoryBrowser } from '@/components/template-discovery';
import { OwnedTemplateFavourite } from '@/components/template-favourite';
import { TagPicker, TemplateTags, templateTagLabel } from '@/components/template-tags';
import { deletePhoneTemplate, loadPhoneLibrary, phoneTemplate, sameSnapshot, syncReceipt, writePhoneTemplate, type PhoneTemplate } from '@/phone-templates';
import { readRoundDraft } from '@/round-draft';
import { Dialog } from '@/components/dialog';
import { QuestionEditor, type QuestionEditorFocus } from '@/components/question-editor';
import { appendPendingQuestion, questionDraftError, type QuestionDraft } from '@/question-draft';
import { copyOrRetryTemplate, createOrRetryTemplate, TemplateEditConflict, type TemplateAttempt } from '@/save-template';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { listRowInsets, themedStyles, useColors, spacing, typography } from '@/theme';

type TemplateRow = Template & { builtIn: boolean; alsoOnline?: boolean };
type Destination = 'PHONE' | 'PRIVATE' | 'LINK' | 'LISTED';
type TemplateDraft = QuestionDraft & { original?: TemplateRow; title: string; description: string; tags: string[]; destination: Destination; sourceId?: string; conflictSourceId?: string };
type PreviewState = { mode: 'library'; id: string } | {
  mode: 'saved' | 'latest'; id: string; item?: TemplateRow; error?: string; retryable?: boolean;
};
const destinations = [
  { key: 'PHONE', label: 'On this phone', detail: 'Only on this device.' }, { key: 'PRIVATE', label: 'Private online', detail: 'Only you, on any signed-in device.' },
  { key: 'LINK', label: 'Anyone signed in with the link', detail: 'Hidden from the public directory.' }, { key: 'LISTED', label: 'Public directory', detail: 'Anyone signed in can find this in Discover. Keep the wording respectful.' },
] as const;
const tabs = [{ key: 'mine', label: 'My templates' }, { key: 'discover', label: 'Discover' }, { key: 'favourites', label: 'Favourites' }] as const;
const emptyDraft: TemplateDraft = { title: '', description: '', tags: [], destination: 'PHONE', questions: [] };
function libraryStatus(item: TemplateRow) {
  const storage = item.alsoOnline ? 'On this phone and private online' : item.phone ? 'On this phone' : item.listed ? 'Listed publicly' : item.isPublic ? 'Link access' : 'Private online';
  return item.borrowed ? 'Saved copy · ' + storage : storage;
}

function templateClient(sessionId?: string) {
  return new TemplatesApi(createApiConfiguration({ sessionId }));
}

function shareUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}

export default function Templates() {
  const { user, sessionId, demoMode } = useSession();
  const { author, editPhone, fromDraft, picker } = useLocalSearchParams();
  return <AccountScreen mainBanner={!picker && !editPhone && !fromDraft} banner="templates" destination="/templates" title="Templates" signInMessage="Sign in to manage templates and save your own question sets."
    exitLabel="Back" exitFallback="/(tabs)/profile">
    <Library key={JSON.stringify([sessionId ?? user?.id ?? (demoMode ? 'demo' : 'guest'), author, editPhone, fromDraft, picker])} />
  </AccountScreen>;
}

function Library() {
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const styles = useStyles();
  const colors = useColors();
  const { templates: demoTemplates, setDemoTemplates } = useData();
  const { sessionId, user, demoMode } = useSession();
  const { capture } = useFocusedActionScope();
  const [search, setSearch] = useState('');
  const params = useLocalSearchParams<{ picker?: string; author?: string; editPhone?: string; fromDraft?: string }>();
  const [tab, setTab] = useState<'mine' | 'discover' | 'favourites'>(params.author ? 'discover' : 'mine');
  const [rowsReady, setRowsReady] = useState(() => Platform.OS === 'web' || !navigation.canGoBack());
  useLayoutEffect(() => {
    if (rowsReady) return;
    const unsubscribe = navigation.addListener('transitionEnd', ({ data }) => {
      if (!data.closing) setRowsReady(true);
    });
    // Restored and unanimated routes can appear without sending a transition event.
    const fallback = setTimeout(() => setRowsReady(true), 500);
    return () => { unsubscribe(); clearTimeout(fallback); };
  }, [navigation, rowsReady]);
  const page = useDirectory('templates', search, tab === 'mine');
  const [local, setLocal] = useState<PhoneTemplate[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [phoneLoading, setPhoneLoading] = useState(false);
  const phoneRead = useRef<AbortController>(undefined);
  const owner = user?.id;
  const reloadPhone = useCallback(async (failureMessage = 'Couldn’t open the templates on this phone.') => {
    if (!owner || demoMode || !sessionId) return;
    phoneRead.current?.abort();
    const request = new AbortController();
    phoneRead.current = request;
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    setPhoneLoading(true);
    try {
      const library = await loadPhoneLibrary(owner, request.signal);
      if (!current() || !library) return;
      setLocal(library.items);
      setUnreadable(library.unreadable);
    } catch {
      if (current()) setError(failureMessage);
    } finally {
      if (phoneRead.current === request) phoneRead.current = undefined;
      if (current()) setPhoneLoading(false);
    }
  }, [owner, demoMode, sessionId]);
  useFocusEffect(useCallback(() => {
    if (tab !== 'mine' || !rowsReady) return;
    void reloadPhone();
    return () => phoneRead.current?.abort();
  }, [tab, rowsReady, reloadPhone]));
  const started = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!owner || demoMode || !sessionId) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    try {
      if (!started.current && (params.editPhone || params.fromDraft)) {
        if (params.editPhone) {
          const source = phoneTemplate(owner, params.editPhone);
          if (source) { started.current = true; startEdit(source); }
        } else void readRoundDraft(owner).then(async value => {
          if (!current() || !value) return;
          const selected = value.selectedTemplateId;
          let original: TemplateRow | undefined;
          if (selected?.startsWith('phone-')) original = phoneTemplate(owner, selected);
          else if (selected) {
            try { original = mapTemplate(await templateClient(sessionId).getTemplate({ id: selected }, { signal: request.signal })); }
            catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
          }
          if (!current()) return;
          started.current = true;
          if (original?.borrowed) {
            setDraft({ ...emptyDraft, original, questions: value.questions, title: original.title,
              description: original.description ?? '', tags: original.tagIds ?? [] });
          } else setDraft({ ...emptyDraft, questions: value.questions, title: value.title, sourceId: value.templateOriginId ?? value.sourceEditionId });
        }).catch(() => { if (current()) setError('Couldn’t open your draft.'); });
      }
    } catch { setError('Couldn’t open the templates on this phone.'); }
    return () => request.abort();
  }, [owner, sessionId, demoMode, params.editPhone, params.fromDraft]));
  const items = useMemo<TemplateRow[]>(() => {
    if (!rowsReady) return [];
    if (demoMode) return demoTemplates.filter(t => [t.title, ...t.questions.map(q => q.prompt)].join(' ').toLowerCase().includes(search.toLowerCase()))
      .map(t => ({ ...t, builtIn: t.id.startsWith('t-') }));
    const online = page.items.map(mapTemplate);
    const borrowed = new Map(online.filter(t => t.borrowed && t.sourceId).map(t => [t.sourceId, t]));
    const merged = new Set<string>();
    const needle = search.trim().toLowerCase();
    const matches = needle ? local.filter(t => t.title.toLowerCase().includes(needle)
      || t.questions.some(q => q.prompt.toLowerCase().includes(needle))) : local;
    const phone = matches.map(t => {
      const copy = t.borrowed && t.sourceId ? borrowed.get(t.sourceId) : undefined;
      if (!copy || !sameSnapshot(t, copy)) return t;
      merged.add(copy.id);
      return { ...t, alsoOnline: true };
    });
    return [...phone, ...online.filter(t => !merged.has(t.id))];
  }, [rowsReady, demoMode, demoTemplates, search, page.items, local]);
  const loading = !rowsReady || page.loading || phoneLoading;
  const loadError = page.error;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'info' }>();
  const attempt = useRef<TemplateAttempt | null>(null);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const [showErrors, setShowErrors] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descriptionInput = useRef<ComponentRef<typeof TextInput>>(null);
  const editorFocus = useRef<QuestionEditorFocus>(null);
  const editingTemplate = Boolean(draft);
  const [selecting, setSelecting] = useState(false);
  const [selectionAttempted, setSelectionAttempted] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [previewState, setPreviewState] = useState<PreviewState>();
  const previewRequest = useRef<AbortController | undefined>(undefined);
  const [managedId, setManagedId] = useState<string>();
  const [libraryDialog, setLibraryDialog] = useState<
    { kind: 'copies' } | { kind: 'selection'; current: () => boolean } | { kind: 'item'; id: string; current: () => boolean }
  >();
  const preview = previewState?.mode === 'library' ? items.find(({ id }) => id === previewState.id) : previewState?.item;
  const managed = items.find(({ id }) => id === managedId);
  const deleteItem = libraryDialog?.kind === 'item' && libraryDialog.id === managed?.id ? libraryDialog : undefined;
  const deleteLabel = managed?.alsoOnline ? 'Remove phone copy' : 'Delete template';
  if (previewState?.mode === 'library' && !preview && !loading) setPreviewState(undefined);
  useFocusEffect(useCallback(() => () => {
    previewRequest.current?.abort();
    setPreviewState(undefined);
    setManagedId(undefined);
    setLibraryDialog(undefined);
  }, []));

  const endSelection = useCallback(() => {
    setSelectionAttempted(false);
    setSelecting(false);
    setSelected([]);
    setError(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!editingTemplate && !selecting) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy.current) {
        if (editingTemplate) {
          setDraft(null);
          setError(undefined);
        } else endSelection();
      }
      return true;
    });
    return () => back.remove();
  }, [editingTemplate, selecting, endSelection]));

  const sections = useMemo(() => {
    const personal = items.filter(item => !item.builtIn);
    const starters = selecting ? [] : items.filter(item => item.builtIn);
    return [
      { key: 'personal', data: personal },
      { key: 'starters', data: [...starters.filter(item => isFeaturedStarter(item.id)), ...starters.filter(item => !isFeaturedStarter(item.id))] },
    ].filter(({ data }) => data.length);
  }, [items, selecting]);

  function startNew() {
    setShowErrors(false);
    setShowDetails(false);
    setNotice(undefined);
    setError(undefined);
    attempt.current = null;
    setDraft({ ...emptyDraft, questions: [{ id: randomUUID(), prompt: '', position: 0 }] });
  }

  function startEdit(item: TemplateRow) {
    setShowErrors(false);
    setShowDetails(Boolean(item.description || item.tagIds?.length));
    setNotice(undefined);
    setError(undefined);
    attempt.current = null;
    setDraft({ original: item, title: item.title, description: item.description ?? '', tags: item.tagIds ?? [],
      destination: item.phone || item.borrowed ? 'PHONE' : item.listed ? 'LISTED' : item.isPublic ? 'LINK' : 'PRIVATE',
      questions: item.questions.map(question => ({ ...question })) });
  }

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
      if (demoMode) {
        const saved: TemplateRow = {
          ...draft.original,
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
        saved = updating ? mapTemplate(await client.saveTemplate({ id: original.id, templateInput, expectedRevision: original.editRevision }))
          : await createOrRetryTemplate(client, templateInput, attempt);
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
        const source = attempt.current?.id ?? draft.original?.id;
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
    attempt.current = null;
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
      if (action === 'online' && owner && item.sourceShareId) {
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
        if (item.phone && owner) deletePhoneTemplate(owner, item.id);
        else if (!demoMode) await client.deleteTemplate({ id: item.id });
        if (!current()) return;
        await removeLocal(item.id);
        if (!current()) return;
        setManagedId(undefined);
        setNotice({ message: 'Template deleted.', tone: 'success' });
      } else {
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

  const closeLibrary = () => exitScreen(router, '/(tabs)/profile');
  const libraryHeading = <ScreenHeader mainBanner={!params.picker} banner="templates" title="Templates" back={{ onPress: closeLibrary }} />;
  const latestPreview = previewState?.mode === 'latest';
  const previewModal = previewState && (preview || previewState.mode !== 'library') && <TemplatePreview
    item={preview} sessionId={sessionId} latest={latestPreview}
    saved={previewState.mode === 'saved'}
    error={previewState.mode === 'library' ? undefined : previewState.error}
    onRetry={previewState.mode !== 'library' && previewState.retryable ? () => void openOnlinePreview(previewState.mode, previewState.id) : undefined}
    onClose={closePreview}
    onSource={id => { closePreview(); router.push({ pathname: '/t/[id]', params: { id } }); }}
    onUse={() => {
      if (latestPreview) applyEditsToLatest();
      else if (preview) { closePreview(); openRound(preview.id); }
    }} />;
  if (draft) {
    const showTemplateDetails = draft.destination === 'LISTED' || showDetails;
    return (
      <Screen accent="templates">
        <QuestionEditor ref={editorFocus} showErrors={showErrors} disabled={saving} draft={draft}
          onChange={(change) => setDraft((current) => current ? { ...current, ...change } : current)}
          header={<>
            <ScreenHeader banner="templates" title={draft.original?.borrowed ? 'Customize a copy' : draft.original ? 'Edit template' : 'New template'}
              back={{ label: 'Cancel editing', disabled: saving, onPress: () => { setDraft(null); setError(undefined); } }} />
            <View style={styles.editorIntro}>
              <TextField ref={nameInput} label="Name" required spaceAfter={false} editable={!saving} value={draft.title} onChangeText={(title) => setDraft((current) => current ? { ...current, title } : current)}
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
                  onPress={() => setDraft({ ...draft, destination: d.key })} />)}</RowGroup>
              {draft.original?.everListed && <Text style={styles.count}>Changing the questions creates a new edition with its own ratings.</Text>}
            </FormSection>
            <FormSection title="Description and tags">
              {showTemplateDetails && <>
                <TextField ref={descriptionInput} label="Short description" required={draft.destination === 'LISTED'} value={draft.description} maxLength={160} editable={!saving}
                  spaceAfter={false}
                  onChangeText={description => setDraft({ ...draft, description })}
                  error={showErrors && draft.destination === 'LISTED' && !draft.description.trim() ? 'Add a short description to list your template.' : undefined} />
                {sessionId && <TagPicker value={draft.tags} sessionId={sessionId} disabled={saving}
                  onChange={update => setDraft(current => current ? { ...current, tags: update(current.tags) } : current)} />}
              </>}
              {draft.destination !== 'LISTED' && <Button label={showDetails ? 'Hide description and tags' : 'Add description or tags'}
                icon={showDetails ? 'chevron-up' : 'add-outline'} variant={showDetails ? 'ghost' : 'secondary'}
                disabled={saving} onPress={() => setShowDetails(!showDetails)} />}
            </FormSection>
          </>}
          footer={<>
            <Notice transient message={error ?? ''} action={draft.conflictSourceId ? { label: 'Review latest version', onPress: () => {
              if (draft.conflictSourceId) void openOnlinePreview('latest', draft.conflictSourceId);
            } } : undefined} />
            {draft.conflictSourceId && <Button label="Keep as a new draft" variant="ghost" onPress={() => {
              attempt.current = null;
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

  const header = selecting ? <ScreenHeader banner="templates" title="Select templates"
    back={{ label: 'Cancel selection', onPress: endSelection, disabled: saving }} /> : <>
    {libraryHeading}
    {sessionId && owner && !demoMode && <View style={styles.segments}>
      <Segments options={tabs} value={tab} minOptionWidth={98}
        onChange={value => { setTab(value); setManagedId(undefined); setError(undefined); }} />
    </View>}
  </>;
  if (tab !== 'mine' && sessionId && owner) return (
    <Screen accent="templates" mainAccent={!params.picker}>
      {rowsReady ? <DirectoryBrowser key={tab} header={header} favourites={tab === 'favourites'}
        sessionId={sessionId} owner={owner} picker={params.picker} onUse={openRound} initialAuthor={params.author} />
        : <KeyboardLayout>{header}<ActivityIndicator accessibilityLabel="Loading templates" color={colors.action} style={styles.loader} /></KeyboardLayout>}
      {previewModal}
    </Screen>
  );

  return (
    <Screen accent="templates" mainAccent={!selecting && !params.picker}>
      <KeyboardLayout>
        <SectionList
          onEndReached={page.more} ListFooterComponent={<PageControls page={page} placement="footer" />}
          sections={sections}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <>
              {header}
              {!managed && !selecting && <Notice message={error ?? ''} />}
              {unreadable.length > 0 && <>
                <Notice message={unreadable.length === 1 ? 'One saved template couldn’t be opened on this phone.'
                : `${unreadable.length} saved templates couldn’t be opened on this phone.`}
                action={{ label: 'Check again', onPress: () => {
                  void reloadPhone();
                } }} />
                <Button variant="ghost" label="View affected copies" onPress={() => setLibraryDialog({ kind: 'copies' })} />
              </>}
              <SearchField label="Search templates" value={search} onChangeText={setSearch} editable={!selecting} />
              {!selecting && <Button label="New template" onPress={startNew} />}
              <PageControls page={page} placement="header" />
              {!managed && notice && <Notice {...notice} />}
            </>
          }
          ItemSeparatorComponent={selecting || search.trim() ? Divider : undefined}
          renderSectionHeader={({ section }) => section.key === 'personal' && !selecting ? <View style={styles.selection}>
            <Button label="Select" variant="ghost" onPress={() => { Keyboard.dismiss(); setSelecting(true); setNotice(undefined); }} />
          </View> : section.key === 'starters' ? <View style={styles.startersHeader}>
            {sections[0]?.key === 'personal' && <Divider />}
            <Text accessibilityRole="header" dynamicTypeRamp="title3" style={styles.startersHeading}>Starter templates</Text>
          </View> : null}
          renderItem={({ item, index }) => selecting ? <ChoiceRow label={item.title}
            detail={libraryStatus(item)} checked={selected.includes(item.id)} disabled={saving}
            onPress={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} />
            : <>
              {!search.trim() && index > templatePositions.length && <Divider />}
              <TemplateCard item={item} position={search.trim() ? undefined : templatePositions[index]}
                onPreview={() => { Keyboard.dismiss(); setPreviewState({ mode: 'library', id: item.id }); }}
                onManage={() => {
                  Keyboard.dismiss();
                  setError(undefined);
                  setNotice(undefined);
                  setLibraryDialog(undefined);
                  setManagedId(item.id);
                }} />
            </>}
          ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Loading templates" color={colors.action} style={styles.loader} />
            : loadError ? undefined
            : search.trim() && !selecting ? <SearchEmpty message="No matching templates." onClear={() => setSearch('')} />
            : <Text style={styles.empty}>{selecting ? 'No templates to select.' : 'No templates yet.'}</Text>}
        />
      </KeyboardLayout>
      {selecting && <ActionFooter pinned>
        {selectionAttempted && !selected.length && <FieldError message="Select at least one template." />}
        <Notice message={error ?? ''} />
        <Button label={saving ? 'Deleting…' : `Delete selected (${selected.length})`} icon="trash-outline" variant="danger"
          busy={saving} disabled={saving} onPress={confirmSelection} />
      </ActionFooter>}
      {previewModal}
      {libraryDialog?.kind === 'copies' && <Dialog title="Affected phone copies" message={unreadable.join('\n')}
        closeLabel="Done" onClose={() => setLibraryDialog(undefined)} />}
      {libraryDialog?.kind === 'selection' && <Dialog
        title={`Delete ${selected.length} ${selected.length === 1 ? 'template' : 'templates'}?`}
        message="Public links to these templates will stop working. Existing rounds keep their questions."
        onClose={() => setLibraryDialog(undefined)}>
        <Button label="Delete selected" variant="danger" onPress={() => {
          setLibraryDialog(undefined);
          if (libraryDialog.current()) void deleteSelected();
        }} />
      </Dialog>}
      {managed ? (
        <Dialog title={deleteItem ? `${deleteLabel}?` : managed.title}
          titleAction={!deleteItem && sessionId && managed.listed && managed.shareId ? <OwnedTemplateFavourite
            key={managed.shareId} name={managed.title} shareId={managed.shareId} sessionId={sessionId} disabled={saving} /> : undefined}
          message={deleteItem ? managed.alsoOnline ? 'Your private online copy will still be in My templates.'
            : `“${managed.title}” will be removed from your templates.` : undefined}
          closeLabel={deleteItem ? 'Cancel' : 'Close options'} onClose={() => {
            if (saving) return;
            if (deleteItem) setLibraryDialog(undefined);
            else {
              setManagedId(undefined);
              setNotice(undefined);
              setError(undefined);
            }
          }}>
          {notice && <Notice {...notice} />}
          <Notice transient message={error ?? ''} />
          {deleteItem ? <Button label={deleteLabel} variant="danger" onPress={() => {
            setLibraryDialog(undefined);
            if (deleteItem.current()) void manage(managed, 'delete');
          }} /> : <>
            <Button label="Edit template" icon="pencil-outline" onPress={() => { setManagedId(undefined); startEdit(managed); }} disabled={saving} />
            {managed.phone && managed.borrowed && managed.sourceShareId && !managed.alsoOnline && <Button label="Save privately online" variant="secondary"
              disabled={saving} onPress={() => void manage(managed, 'online')} />}
            {managed.sourceId && sessionId && <SourceCredit key={`${sessionId}:${managed.sourceId}`} sourceId={managed.sourceId} sessionId={sessionId}
              onOpen={id => { setManagedId(undefined); router.push({ pathname: '/t/[id]', params: { id } }); }} />}
            {managed.isPublic && <>
              <Button label="Share link" icon="share-outline" onPress={() => void manage(managed, 'share')} variant="secondary" disabled={saving} />
              <Button label="Unpublish template" icon="eye-off-outline" onPress={() => void manage(managed, 'unpublish')} variant="secondary" disabled={saving} />
            </>}
            <View style={styles.manageDanger}>
              <Divider />
              <Button label={deleteLabel} icon="trash-outline" onPress={confirmDelete} variant="danger" disabled={saving} />
            </View>
          </>}
        </Dialog>
      ) : null}
    </Screen>
  );
}

function SourceCredit({ sourceId, sessionId, onOpen, rateOriginal = false }: {
  sourceId: string; sessionId: string; onOpen: (shareId: string) => void; rateOriginal?: boolean;
}) {
  const styles = useStyles();
  const [credit, setCredit] = useState<{ title: string; shareId: string }>();
  useEffect(() => {
    const request = new AbortController();
    templateClient(sessionId).getTemplate({ id: sourceId }, { signal: request.signal }).then(value => {
      if (!request.signal.aborted && isApiSessionCurrent(sessionId) && value.listed && value.shareId) {
        setCredit({ title: value.name, shareId: value.shareId });
      }
    }).catch(() => {});
    return () => request.abort();
  }, [sourceId, sessionId]);
  if (!credit) return null;
  if (rateOriginal) return <FormSection title="Rating">
    <Text style={styles.previewDetails}>{'Original template · ' + credit.title}</Text>
    <Button label="Rate original template" icon="star-outline" variant="secondary" onPress={() => onOpen(credit.shareId)} />
  </FormSection>;
  return <Button label={'Based on ' + credit.title} variant="ghost" onPress={() => onOpen(credit.shareId)} />;
}

function TemplateCard({ item, position, onPreview, onManage }: {
  item: TemplateRow;
  position?: TemplatePosition;
  onPreview: () => void;
  onManage: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { builtIn, questions } = item;
  const count = `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`;
  const detail = builtIn ? count : `${count} · ${libraryStatus(item)}`;
  const label = [item.title, detail, ...(item.tagIds ?? []).map(templateTagLabel)].join(', ');
  const options = builtIn ? undefined : { label: `Options for ${item.title}`, onPress: onManage };
  if (position) return <View style={styles.highlightRow}>
    <TemplateHighlight position={position} template={item} title={item.title} detail={detail} preview={{ label, onPress: onPreview, options }}>
      <TemplateTags ids={item.tagIds} />
    </TemplateHighlight>
  </View>;

  return (
    <View style={styles.templateRow}>
      <Pressable style={({ pressed }) => [styles.template, pressed && styles.pressed]}
        accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint="Preview questions" onPress={onPreview}>
        <View style={styles.templateSummary} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.copyColumn}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={styles.count}>{detail}</Text>
            <TemplateTags ids={item.tagIds} />
          </View>
          <TemplateThumbnail template={item} />
        </View>
        {builtIn && <View pointerEvents="none" style={styles.previewIndicator}>
          <GalleryIcon name="chevron-forward" size={16} color={colors.muted} />
        </View>}
      </Pressable>
      {options && <OptionsButton {...options} />}
    </View>
  );
}

function TemplatePreview({ item, sessionId, latest, saved, error, onRetry, onUse, onSource, onClose }: {
  item?: TemplateRow;
  sessionId?: string;
  latest: boolean;
  saved: boolean;
  error?: string;
  onRetry?: () => void;
  onUse: () => void;
  onSource: (id: string) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const title = useRef<ComponentRef<typeof Text>>(null);
  const [shown, setShown] = useState(false);
  return <ScreenModal onRequestClose={onClose} onShow={() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    setShown(true);
  }}>
    <ScrollScreen accent="templates" accessibilityViewIsModal>
      <View style={styles.previewContent}>
        <View style={styles.previewTop}>
          <GalleryBack label={latest ? 'Back to editing' : 'Back to Templates'} onPress={onClose} />
          <Text ref={title} accessible accessibilityRole="header" style={[styles.cardTitle, styles.previewHeading]}>{latest ? 'Latest version' : 'Template preview'}</Text>
          {!latest && sessionId && item?.listed && item.shareId && <OwnedTemplateFavourite key={item.shareId}
            name={item.title} shareId={item.shareId} sessionId={sessionId} />}
        </View>
        {saved && shown && <Notice tone="success" message="Template saved." />}
        {item ? <>
          <View style={styles.previewMetadata}>
            <TemplateCover template={item} title={item.title} count={item.questions.length} />
            {!item.builtIn && <Text style={styles.previewDetails}>{libraryStatus(item)}</Text>}
            {item.description ? <Text style={styles.previewDetails}>{item.description}</Text> : null}
            <TemplateTags ids={item.tagIds} />
          </View>
          <FormSection title="Questions in this set"><View>
            {item.questions.map((question, index) => <View key={question.id} style={[styles.prompt, index < item.questions.length - 1 && styles.promptDivider]}
              accessible accessibilityLabel={`Question ${index + 1}, ${question.prompt}`}>
              <Text style={styles.promptText}>{question.prompt}</Text><Text style={styles.promptNumber}>{index + 1}</Text>
            </View>)}
          </View></FormSection>
          {item.sourceId && sessionId && <SourceCredit key={`${sessionId}:${item.sourceId}`} sourceId={item.sourceId} sessionId={sessionId}
            rateOriginal={!latest && item.borrowed} onOpen={onSource} />}
          <Button label={latest ? 'Apply my edits to this version'
            : `Use ${item.questions.length} ${item.questions.length === 1 ? 'question' : 'questions'}`} onPress={onUse} />
        </> : error ? <ErrorState message={error} action={onRetry ? { label: 'Retry', onPress: onRetry } : undefined} />
          : <ActivityIndicator accessibilityLabel="Loading template" color={colors.action} />}
      </View>
    </ScrollScreen>
  </ScreenModal>;
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  loader: { marginVertical: spacing.lg },
  segments: { marginBottom: spacing.md },
  startersHeader: { marginTop: spacing.md, gap: spacing.sm, marginBottom: spacing.sm },
  startersHeading: { ...typography.section, color: colors.ink },
  selection: { alignItems: 'flex-end' },
  highlightRow: { paddingVertical: spacing.sm },
  template: { flex: 1, minHeight: iconButtonSize, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center' },
  templateSummary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewIndicator: { width: iconButtonSize, alignItems: 'center' },
  templateRow: { ...listRowInsets, flexDirection: 'row', alignItems: 'center' },
  pressed: { opacity: 0.7 },
  editorIntro: { gap: spacing.lg },
  manageDanger: { marginTop: spacing.sm, gap: spacing.sm },
  previewContent: { gap: spacing.lg },
  previewTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewHeading: { flex: 1, minWidth: 0 },
  previewMetadata: { gap: spacing.sm },
  previewDetails: { ...typography.caption, color: colors.muted },
  prompt: { flexDirection: 'row', alignItems: 'baseline', minHeight: 44, gap: spacing.sm, paddingVertical: spacing.sm },
  promptDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  promptText: { ...typography.body, flex: 1, color: colors.ink },
  promptNumber: { ...typography.body, color: colors.ink, fontWeight: '700' },
  copyColumn: { flex: 1, minWidth: 0, gap: spacing.xs },
  cardTitle: { color: colors.ink, ...typography.item },
  count: { ...typography.caption, color: colors.muted },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.xl },
}));
