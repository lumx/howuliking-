import { UnfinishedTemplates } from './unfinished-templates';
import { TermsRecovery } from '@/features/account/terms-consent';
import { AccountScreen } from '@/features/account/account-screen';
import { useState } from 'react';
import { FlatList, Keyboard, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { PageControls } from '@/use-directory';
import { ActionFooter, Button, ChoiceRow, EmptyState, LoadingState, Dialog, Divider, Header, KeyboardLayout, Notice, Screen, ScreenHeader, ScreenToolbar, SearchEmpty, SearchField, Segments } from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { DirectoryBrowser } from '@/features/templates/template-discovery';
import { createDirectoryView } from '../discovery/directory-view';
import { DirectorySkeleton } from '../discovery/directory-skeleton';
import { createListPosition, useTemplateListScroll } from '../template-list-scroll';
import { OwnedTemplateFavourite } from '@/features/templates/template-favourite';
import { useSession } from '@/state';
import { useStyles } from './styles';
import { tabs, deletionMessage, libraryDetail, type TemplateRow } from './model';
import { TemplateCard } from './template-card';
import { SourceCredit, TemplatePreview } from './template-preview';
import { useTemplateLibrary } from './use-template-library';
import { libraryActions } from './library-actions';
import { TemplateEditor } from './template-editor';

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
  const library = useTemplateLibrary();
  const {
    router, sessionId, demoMode, search, setSearch, params, tab, setTab, rowsReady, page,
    unreadable, phoneError, owner, reloadPhone, loading, loadError, saving, error, setError, notice,
    setNotice, draft, selecting, setSelecting, selectedIds, selected, setSelected,
    previewState, setPreviewState, setManagedId, libraryDialog, setLibraryDialog, preview,
    managed, deleteItem, deleteLabel, endSelection, items, startNew, startEdit,
  } = library;
  const {
    saveDraft, openOnlinePreview, closePreview, applyEditsToLatest, openRound, manage,
    deleteSelected, confirmSelection, confirmDelete,
  } = libraryActions(library);

  const picker = params.picker || params.fromDraft;
  const phoneOnly = page.termsRequired && !items.length && !search.trim();
  const emptyLibrary = !selecting && !items.length && !search.trim() && !loading && !loadError && !page.restoring && !page.hasMore;
  const [views] = useState(() => ({
    mine: createListPosition(),
    selection: createListPosition(),
    discover: createDirectoryView(params.author),
    favourites: createDirectoryView(),
  }));
  const scroll = useTemplateListScroll<TemplateRow>(selecting ? views.selection : views.mine, search.trim(),
    tab === 'mine' && !draft && rowsReady && !page.restoring && (!loading || items.length > 0));
  const copiesOnly = selected.length > 0 && selected.every(item => item.alsoOnline);
  const selectionLabel = !selected.length ? 'Delete selected' : copiesOnly
    ? `Remove ${selected.length} phone ${selected.length === 1 ? 'copy' : 'copies'}`
    : `Delete ${selected.length} ${selected.length === 1 ? 'template' : 'templates'}`;
  const closeLibrary = () => exitScreen(router, '/(tabs)/profile');
  const selectAction = tab === 'mine' && !phoneOnly && !emptyLibrary && (picker || items.length > 1 || page.hasMore) ? <View style={styles.toolbarAction}>
    {picker ? <Button label="New template" variant="ghost" onPress={startNew} /> :
    <Button label="Select" accessibilityLabel="Select templates for deletion"
      variant="ghost" onPress={() => { Keyboard.dismiss(); setSelecting(true); setNotice(undefined); }} />}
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
  if (draft) return <TemplateEditor draft={draft} library={library} previewModal={previewModal}
    saveDraft={saveDraft} openOnlinePreview={openOnlinePreview} />;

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
        sessionId={sessionId} owner={owner} picker={picker} onUse={openRound} view={views[tab]} />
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
              {!selecting && owner && !search.trim() && <UnfinishedTemplates owner={owner} resume={library.resume} />}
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
            onPress={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} />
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
          busy={saving} disabled={saving || !selected.length} onPress={confirmSelection} />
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
          if (libraryDialog.current()) void deleteSelected();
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
            if (deleteItem.current()) void manage(managed, 'delete');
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
