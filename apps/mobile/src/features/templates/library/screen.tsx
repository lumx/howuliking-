import { AccountScreen } from '@/features/account/account-screen';
import { Keyboard, SectionList, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { PageControls } from '@/use-directory';
import { ActionFooter, Button, ChoiceRow, EmptyState, LoadingState, Dialog, Divider, FieldError, KeyboardLayout, Notice, Screen, ScreenHeader, SearchEmpty, SearchField, Segments } from '@/design-system/ui';
import { templatePositions } from '@/features/templates/listing-podium';
import { exitScreen } from '@/features/navigation/done-button';
import { DirectoryBrowser } from '@/features/templates/template-discovery';
import { OwnedTemplateFavourite } from '@/features/templates/template-favourite';
import { useSession } from '@/state';
import { useStyles } from './styles';
import { tabs, libraryStatus } from './model';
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
    <Library key={JSON.stringify([sessionId ?? user?.id ?? (demoMode ? 'demo' : 'guest'), author, editPhone, fromDraft, picker])} />
  </AccountScreen>;
}

function Library() {
  const styles = useStyles();
  const library = useTemplateLibrary();
  const {
    router, sessionId, demoMode, search, setSearch, params, tab, setTab, rowsReady, page,
    unreadable, owner, reloadPhone, loading, loadError, saving, error, setError, notice,
    setNotice, draft, selecting, setSelecting, selectionAttempted, selected, setSelected,
    previewState, setPreviewState, setManagedId, libraryDialog, setLibraryDialog, preview,
    managed, deleteItem, deleteLabel, endSelection, sections, startNew, startEdit,
  } = library;
  const {
    saveDraft, openOnlinePreview, closePreview, applyEditsToLatest, openRound, manage,
    deleteSelected, confirmSelection, confirmDelete,
  } = libraryActions(library);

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
  if (draft) return <TemplateEditor draft={draft} library={library} previewModal={previewModal}
    saveDraft={saveDraft} openOnlinePreview={openOnlinePreview} />;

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
        : <KeyboardLayout>{header}<LoadingState message="Loading templates" /></KeyboardLayout>}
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
              {params.picker && !selecting && <Text style={styles.description}>Preview the questions, then choose Use template. You can edit them before sending.</Text>}
              <SearchField label="Search templates" value={search} onChangeText={setSearch} editable={!selecting} />
              {!selecting && <Button label="New template" onPress={startNew} />}
              <PageControls page={page} placement="header" />
              {!managed && notice && <Notice {...notice} />}
            </>
          }
          ItemSeparatorComponent={selecting || search.trim() ? Divider : undefined}
          renderSectionHeader={({ section }) => section.key === 'personal' && !selecting ? <View style={styles.selection}>
            <Button label="Select for deletion" icon="trash-outline" variant="secondary" onPress={() => { Keyboard.dismiss(); setSelecting(true); setNotice(undefined); }} />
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
          ListEmptyComponent={loading ? <LoadingState message="Loading templates" />
            : loadError ? undefined
            : search.trim() && !selecting ? <SearchEmpty message="No matching templates." onClear={() => setSearch('')} />
            : <EmptyState message={selecting ? 'No templates to select.' : 'No templates yet.'} />}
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
