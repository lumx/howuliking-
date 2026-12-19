import { UnfinishedTemplates } from './unfinished-templates';
import { TermsRecovery } from '@/features/account/terms-consent';
import { AccountScreen } from '@/features/account/account-screen';
import { useState, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { FlatList, Keyboard, Text, View, BackHandler, Platform, Share } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect, useNavigation, useCanGoBack, type NativeStackNavigationProp } from 'expo-router';
import { PageControls, templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { ActionFooter, Button, ChoiceRow, EmptyState, LoadingState, Dialog, Divider, Header, KeyboardLayout, Notice, Screen, ScreenHeader, ScreenToolbar, SearchEmpty, SearchField, Segments } from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { DirectoryBrowser, useDirectoryView } from '../discovery/directory-browser';
import { DirectorySkeleton } from '../discovery/directory-skeleton';
import { type ListPosition, useTemplateListScroll } from '../template-list-scroll';
import { OwnedTemplateFavourite } from '@/features/templates/template-favourite';
import { useSession, useDemoData, setDemoTemplates } from '@/state';
import { useStyles } from './styles';
import { tabs, deletionMessage, libraryDetail, type TemplateRow, type TemplateDraft, type PreviewState, emptyDraft, deletionNotice, shareUrl } from './model';
import { TemplateCard } from './template-card';
import { SourceCredit, TemplatePreview } from './template-preview';
import { TemplateEditor } from './template-editor';
import { type TemplateRecovery } from './template-recovery';
import { useTemplateRecovery } from './use-template-recovery';
import { usePhoneLibrary } from './use-phone-library';
import { randomUUID } from 'expo-crypto';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { phoneTemplate, sameSnapshot, deletePhoneTemplate } from '@/features/templates/phone-templates';
import { readRoundDraft } from '@/features/rounds/round-draft';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { changeVisibility } from '../template-edits';
import { ResponseError, TemplatesApi } from '@howuliking/api-client';
import { copyOrRetryTemplate } from '@/features/templates/save-template';

export default function Templates() {
  const { user, sessionId, demoMode } = useSession();
  const { author, editPhone, fromDraft, picker } = useLocalSearchParams();
  return <AccountScreen mainBanner={!picker && !editPhone && !fromDraft} banner="templates" destination="/templates" title="Templates" signInMessage="Sign in to manage templates and save your own question sets."
    exitLabel="Back" exitFallback="/(tabs)/profile">
    <Library key={JSON.stringify([sessionId, user?.id, demoMode, author, editPhone, fromDraft, picker])} />
  </AccountScreen>;
}

function Library() {
  const styles = useStyles();
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const { templates: demoTemplates } = useDemoData();
  const { sessionId, user, demoMode } = useSession();
  const client = useMemo(() => new TemplatesApi(createApiConfiguration({ sessionId })), [sessionId]);
  const { capture } = useFocusedActionScope();
  const [search, setSearch] = useState('');
  const params = useLocalSearchParams<{ picker?: string; author?: string; editPhone?: string; fromDraft?: string }>();
  const [tab, setTab] = useState<'mine' | 'discover' | 'favourites'>(params.author ? 'discover' : 'mine');
  const canGoBack = useCanGoBack();
  const [rowsReady, setRowsReady] = useState(Platform.OS === 'web' || !canGoBack);
  useLayoutEffect(() => {
    if (rowsReady) return;
    const unsubscribe = navigation.addListener('transitionEnd', ({ data }) => {
      if (!data.closing) setRowsReady(true);
    });
    // Restored and unanimated routes can appear without sending a transition event.
    const fallback = setTimeout(() => setRowsReady(true), 500);
    return () => { unsubscribe(); clearTimeout(fallback); };
  }, [navigation, rowsReady]);
  const page = useDirectory('templates', search, tab === 'mine' && !demoMode, undefined, { restorePageDepth: true });
  const [error, setError] = useState<string>();
  const owner = user?.id;
  const { local, setLocal, unreadable, phoneLoading, phoneError, phoneRead, reloadPhone } = usePhoneLibrary({
    owner, sessionId, demoMode, enabled: tab === 'mine' && rowsReady,
  });
  // An explicit editor choice takes precedence over a delayed route draft.
  const editorStarted = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!owner || demoMode || !sessionId || editorStarted.current || (!params.editPhone && !params.fromDraft)) return;
    const request = new AbortController();
    const current = () => !editorStarted.current && !request.signal.aborted && isApiSessionCurrent(sessionId);
    try {
      if (params.editPhone) {
        const source = phoneTemplate(owner, params.editPhone);
        if (source) startEdit(source);
        else setError('This copy is no longer on this phone.');
      } else void readRoundDraft(owner).then(async value => {
        if (!current()) return;
        if (!value) { setError('This round draft is no longer available.'); return; }
        const selected = value.selectedTemplateId;
        let original: TemplateRow | undefined;
        if (selected?.startsWith('phone-')) original = phoneTemplate(owner, selected);
        else if (selected) {
          try { original = mapTemplate(await client.getTemplate({ id: selected }, { signal: request.signal })); }
          catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
        }
        if (!current()) return;
        editorStarted.current = true;
        if (original?.borrowed) {
          setDraft({ ...emptyDraft, original, questions: value.questions, title: original.title,
            description: original.description ?? '', tags: original.tagIds ?? [] });
        } else setDraft({ ...emptyDraft, questions: value.questions, title: value.title, sourceId: value.templateOriginId ?? value.sourceEditionId });
      }).catch(() => { if (current()) setError('Couldn’t open your draft.'); });
    } catch { setError('Couldn’t open the templates on this phone.'); }
    return () => request.abort();
  }, [client, owner, sessionId, demoMode, params.editPhone, params.fromDraft]));
  const items = useMemo<TemplateRow[]>(() => {
    if (!rowsReady) return [];
    const needle = search.trim().toLowerCase();
    const matchesSearch = (t: Pick<TemplateRow, 'title' | 'questions'>) => t.title.toLowerCase().includes(needle)
      || t.questions.some(q => q.prompt.toLowerCase().includes(needle));
    if (demoMode) return demoTemplates.filter(matchesSearch).map(t => ({ ...t, builtIn: false, phone: true }));
    const online = page.items.filter(item => !item.builtIn).map(mapTemplate);
    const borrowed = new Map(online.filter(t => t.borrowed && t.sourceId).map(t => [t.sourceId, t]));
    const merged = new Set<string>();
    const matches = needle ? local.filter(matchesSearch) : local;
    const phone = matches.map(t => {
      const copy = t.borrowed && t.sourceId ? borrowed.get(t.sourceId) : undefined;
      if (!copy || !sameSnapshot(t, copy)) return t;
      merged.add(copy.id);
      return { ...t, alsoOnline: true };
    });
    return [...phone, ...online.filter(t => !merged.has(t.id))];
  }, [rowsReady, demoMode, demoTemplates, search, page.items, local]);
  const loading = !rowsReady || page.loading || phoneLoading;
  const loadError = page.error || phoneError || unreadable.length > 0;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'info' }>();
  const recovery = useTemplateRecovery(owner, setError);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const [selectedIds, setSelected] = useState<string[]>();
  const selecting = selectedIds !== undefined;
  const selected = items.filter(item => selectedIds?.includes(item.id));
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
    setSelected(undefined);
    setError(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!selecting) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy.current) endSelection();
      return true;
    });
    return () => back.remove();
  }, [selecting, endSelection]));

  function resume(entry: TemplateRecovery & { id: string }) {
    editorStarted.current = true;
    recovery.restore(entry);
    setError(entry.draft.conflictSourceId ? 'Review the latest version before saving.' : undefined);
    setDraft(entry.draft);
  }

  function startNew() {
    editorStarted.current = true;
    setNotice(undefined);
    setError(undefined);
    setDraft({ ...emptyDraft, questions: [{ id: randomUUID(), prompt: '', position: 0 }] });
  }

  function startEdit(item: TemplateRow) {
    editorStarted.current = true;
    setNotice(undefined);
    setError(undefined);
    setDraft({ original: item, title: item.title, description: item.description ?? '', tags: item.tagIds ?? [],
      destination: item.phone || item.borrowed ? 'PHONE' : item.listed ? 'LISTED' : item.isPublic ? 'LINK' : 'PRIVATE',
      questions: item.questions.map(question => ({ ...question })) });
  }

  function showSavedPreview(saved: TemplateRow | string, removePhoneId?: string) {
    recovery.finishDraft();
    setDraft(null);
    setTab('mine');
    setSearch('');
    if (typeof saved === 'string') void openOnlinePreview('saved', saved);
    else setPreviewState({ mode: 'saved', id: saved.id, item: saved });
    if (demoMode || !owner) return;
    try {
      if (removePhoneId) deletePhoneTemplate(owner, removePhoneId);
      void reloadPhone('Couldn’t refresh the templates on this phone.');
    } catch {
      setError('Couldn’t refresh the templates on this phone.');
    }
    if (!search && tab === 'mine') void page.refresh();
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
      const latest = await client.getTemplate({ id }, { signal: request.signal });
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
    recovery.attemptRef.current = null;
    recovery.setPreviousAudience(undefined);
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

  async function manage(item: TemplateRow, action: 'unpublish' | 'share' | 'online') {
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
      if (action === 'online') {
        if (!owner || !item.sourceShareId) {
          setError('Couldn’t save this copy online. Reopen the template and try again.');
          return;
        }
        const online = mapTemplate(await copyOrRetryTemplate(client, owner, item.sourceShareId));
        if (!current()) return;
        const matches = sameSnapshot(item, online);
        if (matches) deletePhoneTemplate(owner, item.id);
        void reloadPhone('Couldn’t refresh the templates on this phone.');
        setManagedId(undefined);
        setNotice(matches ? { message: 'Saved privately online.', tone: 'success' }
          : { message: 'The online copy differs. Your original copy is still on this phone.', tone: 'info' });
      } else if (action === 'unpublish') {
        if (demoMode) await setDemoTemplates(current => current.map(value => value.id === item.id ? { ...value, isPublic: false, shareId: null } : value));
        else await changeVisibility(sessionId, item, 'PRIVATE');
        if (!current()) return;
        setNotice({ message: 'Template unpublished.', tone: 'success' });
      }
      if (!demoMode) void page.refresh();
    } catch (cause) {
      const failure = await describeApiError(cause, `Couldn’t ${action} the template. Try again.`);
      if (!current()) return;
      if (action === 'unpublish' && failure.code === 'TEMPLATE_CHANGED') {
        try {
          const latest = await client.getTemplate({ id: item.id });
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

  async function deleteTemplates(single?: TemplateRow) {
    const targets = single ? [single] : selected;
    const current = capture();
    if (busy.current || !targets.length || !current()) return;
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    busy.current = true;
    setSaving(true);
    setError(undefined);
    if (single) setNotice(undefined);
    try {
      for (const { id, phone } of targets) {
        try {
          if (!demoMode && phone && owner) deletePhoneTemplate(owner, id);
          else if (!demoMode) await client.deleteTemplate({ id });
        } catch (failure) {
          if (single || !(failure instanceof ResponseError && failure.response.status === 404)) throw failure;
        }
        if (!current()) return;
        await removeLocal(id);
        if (!current()) return;
        if (!single) setSelected(current => current?.filter(value => value !== id));
      }
      if (single) setManagedId(undefined);
      else endSelection();
      setNotice({ message: deletionNotice(targets), tone: 'success' });
    } catch (failure) {
      const problem = await describeApiError(failure, single ? 'Couldn’t delete the template. Try again.' : 'Couldn’t finish deleting the selection.');
      if (current()) setError(problem.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function confirmDelete() {
    const current = capture();
    if (busy.current || !current()) return;
    if (selecting && selected.length) setLibraryDialog({ kind: 'selection', current });
    else if (managed) setLibraryDialog({ kind: 'item', id: managed.id, current });
  }

  const picker = params.picker || params.fromDraft;
  const phoneOnly = page.termsRequired && !items.length && !search.trim();
  const emptyLibrary = !selecting && !items.length && !search.trim() && !loading && !loadError && !page.restoring && !page.hasMore;
  const mine = useRef<ListPosition>({ offset: 0 });
  const selection = useRef<ListPosition>({ offset: 0 });
  const discover = useDirectoryView(params.author);
  const favourites = useDirectoryView();
  const scroll = useTemplateListScroll<TemplateRow>(selecting ? selection : mine, search.trim(),
    tab === 'mine' && !draft && rowsReady && !page.restoring && (!loading || items.length > 0));
  const copiesOnly = selected.length > 0 && selected.every(item => item.alsoOnline);
  const selectionLabel = !selected.length ? 'Delete selected' : copiesOnly
    ? `Remove ${selected.length} phone ${selected.length === 1 ? 'copy' : 'copies'}`
    : `Delete ${selected.length} ${selected.length === 1 ? 'template' : 'templates'}`;
  const closeLibrary = () => exitScreen(router, '/(tabs)/profile');
  const selectAction = tab === 'mine' && !phoneOnly && !emptyLibrary && (picker || items.length > 1 || page.hasMore) ? <View style={styles.toolbarAction}>
    {picker ? <Button label="New template" variant="ghost" onPress={startNew} /> :
    <Button label="Select" accessibilityLabel="Select templates for deletion"
      variant="ghost" onPress={() => { Keyboard.dismiss(); setSelected([]); setNotice(undefined); }} />}
  </View> : undefined;
  const latestPreview = previewState?.mode === 'latest';
  const previewModal = previewState && (preview || previewState.mode !== 'library') && <TemplatePreview
    item={preview} sessionId={sessionId} latest={latestPreview}
    saved={previewState.mode === 'saved'}
    error={previewState.mode === 'library' ? undefined : previewState.error}
    onRetry={previewState.mode !== 'library' && previewState.retryable ? () => void openOnlinePreview(previewState.mode, previewState.id) : undefined}
    onClose={closePreview}
    onSource={id => { closePreview(); router.push({ pathname: '/t/[id]', params: { id, picker } }); }}
    onUse={() => {
      if (latestPreview) applyEditsToLatest();
      else if (preview) { closePreview(); openRound(preview.id); }
    }} />;
  if (draft) return <TemplateEditor draft={draft} recovery={recovery} setDraft={setDraft} error={error} setError={setError}
    termsRequired={page.termsRequired} refresh={page.refresh} previewModal={previewModal}
    showSavedPreview={showSavedPreview} openOnlinePreview={openOnlinePreview} />;

  const tabBar = !selecting && sessionId && owner && !demoMode ? <>
    <ScreenToolbar back={{ onPress: closeLibrary }} actions={selectAction} />
    <View style={styles.segments}>
      <Segments options={tabs} value={tab} minOptionWidth={80}
        onChange={value => { Keyboard.dismiss(); setTab(value); setManagedId(undefined); setError(undefined); }} />
    </View>
  </> : undefined;
  const header = selecting ? <ScreenHeader banner="templates" title="Select templates to delete"
    back={{ label: 'Cancel selection', onPress: endSelection, disabled: saving }} />
    : tabBar ? <Header mainBanner={!picker} banner="templates" title="Templates" />
    : <ScreenHeader mainBanner={!picker} banner="templates" title="Templates" back={{ onPress: closeLibrary }} actions={selectAction} />;
  if (tab !== 'mine' && sessionId && owner) return (
    <Screen accent="templates" mainAccent={!picker}>
      {tabBar}
      {rowsReady ? <DirectoryBrowser key={tab} header={header} favourites={tab === 'favourites'}
        sessionId={sessionId} owner={owner} picker={picker} onUse={openRound} view={tab === 'discover' ? discover : favourites} />
        : <KeyboardLayout>{header}{tab === 'discover' ? <DirectorySkeleton /> : <LoadingState message="Loading templates" />}</KeyboardLayout>}
      {previewModal}
    </Screen>
  );

  return (
    <Screen accent="templates" mainAccent={!selecting && !picker}>
      {tabBar}
      <KeyboardLayout>
        <FlatList
          {...scroll}
          key={selecting ? 'selection' : 'mine'}
          onEndReached={page.more} ListFooterComponent={page.termsRequired ? <View style={styles.terms}>
            <TermsRecovery secondary message="Review the updated terms to use online templates." />
          </View> : <PageControls page={page} placement="footer" />}
          data={items}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <>
              {header}
              {!managed && !selecting && <Notice message={error ?? ''} />}
              {phoneError && <Notice message={phoneError} action={{ label: 'Retry', onPress: () => void reloadPhone() }} />}
              {!phoneError && unreadable.length > 0 && <>
                <Notice message={unreadable.length === 1 ? 'One saved template couldn’t be opened on this phone.'
                : `${unreadable.length} saved templates couldn’t be opened on this phone.`}
                action={{ label: 'Check again', onPress: () => {
                  void reloadPhone();
                } }} />
                <Button variant="ghost" label="View affected copies" onPress={() => setLibraryDialog({ kind: 'copies' })} />
              </>}
              {picker && !selecting && items.length > 0 && <Text style={styles.pickerHint}>Tap a template to preview its questions.</Text>}
              {!phoneOnly && !selecting && !emptyLibrary && <SearchField wrapLabel label="Search names or questions" value={search} onChangeText={setSearch} />}
              {selecting && !!search.trim() && <Text style={styles.pickerHint}>Matching “{search.trim()}”</Text>}
              {!selecting && owner && !search.trim() && <UnfinishedTemplates owner={owner} resume={resume} />}
              {emptyLibrary && <Text style={styles.pickerHint}>No saved templates yet. Create one to reuse questions across rounds.</Text>}
              {!selecting && !search.trim() && (!picker || emptyLibrary || phoneOnly) && <View style={!emptyLibrary && !phoneOnly && styles.createAction}>
                <Button label="New template" icon="add-outline" onPress={startNew} />
              </View>}
              {!page.termsRequired && <PageControls page={page} placement="header" />}
              {!managed && notice && <Notice {...notice} />}
            </>
          }
          ItemSeparatorComponent={selecting ? Divider : undefined}
          renderItem={({ item }) => selecting ? <ChoiceRow label={item.title}
            detail={libraryDetail(item, search, true)} checked={selectedIds.includes(item.id)} disabled={saving}
            onPress={() => setSelected((current = []) => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} />
            : <TemplateCard item={item} search={search}
                onPreview={() => { Keyboard.dismiss(); setPreviewState({ mode: 'library', id: item.id }); }}
                onManage={picker ? undefined : () => {
                  Keyboard.dismiss();
                  setError(undefined);
                  setNotice(undefined);
                  setLibraryDialog(undefined);
                  setManagedId(item.id);
                }} />}
          ListEmptyComponent={loading ? <LoadingState message="Loading templates" />
            : loadError || emptyLibrary || page.restoring ? undefined
            : search.trim() && !selecting ? <SearchEmpty message="No matching templates." onClear={() => setSearch('')} />
            : selecting ? <EmptyState message="No templates to select." /> : undefined}
        />
      </KeyboardLayout>
      {selecting && <ActionFooter pinned>
        <Notice message={error ?? ''} />
        <Button label={saving ? 'Removing…' : selectionLabel} icon="trash-outline" variant="danger"
          busy={saving} disabled={saving || !selected.length} onPress={confirmDelete} />
      </ActionFooter>}
      {previewModal}
      {libraryDialog?.kind === 'copies' && <Dialog title="Affected phone copies" message={unreadable.join('\n')}
        closeLabel="Done" onClose={() => setLibraryDialog(undefined)} />}
      {libraryDialog?.kind === 'selection' && selected.length > 0 && <Dialog
        title={copiesOnly ? `Remove ${selected.length} phone ${selected.length === 1 ? 'copy' : 'copies'}?`
          : `Delete ${selected.length} ${selected.length === 1 ? 'template' : 'templates'}?`}
        message={deletionMessage(selected)}
        onClose={() => setLibraryDialog(undefined)}>
        <Button label={selectionLabel} variant="danger" onPress={() => {
          setLibraryDialog(undefined);
          if (libraryDialog.current()) void deleteTemplates();
        }} />
      </Dialog>}
      {managed ? (
        <Dialog title={deleteItem ? `${deleteLabel}?` : managed.title}
          titleAction={!deleteItem && sessionId && managed.listed && managed.shareId ? <OwnedTemplateFavourite
            key={managed.shareId} name={managed.title} shareId={managed.shareId} sessionId={sessionId} disabled={saving} /> : undefined}
          message={deleteItem ? deletionMessage([managed]) : undefined}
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
            if (deleteItem.current()) void deleteTemplates(managed);
          }} /> : <>
            <Button label="Edit template" icon="pencil-outline" onPress={() => { setManagedId(undefined); startEdit(managed); }} disabled={saving} />
            {managed.phone && managed.borrowed && managed.sourceShareId && !managed.alsoOnline && <Button label="Save to my account" variant="secondary"
              disabled={saving} onPress={() => void manage(managed, 'online')} />}
            {managed.sourceId && sessionId && <SourceCredit key={`${sessionId}:${managed.sourceId}`} sourceId={managed.sourceId} sessionId={sessionId}
              onOpen={id => { setManagedId(undefined); router.push({ pathname: '/t/[id]', params: { id, picker } }); }} />}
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
