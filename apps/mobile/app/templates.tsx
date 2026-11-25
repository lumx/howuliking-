import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, Share, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { PageControls, templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { ResponseError, TemplatesApi } from '@howuliking/api-client';
import { ChoiceRow } from '@/components/action-row';
import { Button, Divider, Header, IconButton, Notice, Screen, ScrollScreen, Segments, SearchField, SectionHeading, TextField } from '@/components/ui';
import { describeApiError } from '@/api-errors';
import { DoneButton } from '@/components/done-button';
import { DirectoryBrowser, TagPicker } from '@/components/template-discovery';
import { deletePhoneTemplate, phoneTemplate, phoneTemplates, recoverPhoneTemplates, sameSnapshot, syncReceipt, writePhoneTemplate, type PhoneTemplate } from '@/phone-templates';
import { readRoundDraft } from '@/round-draft';
import { Dialog } from '@/components/dialog';
import { QuestionEditor } from '@/components/question-editor';
import { appendPendingQuestion, questionDraftError, type QuestionDraft } from '@/question-draft';
import { copyOrRetryTemplate, createOrRetryTemplate, TemplateEditConflict, type TemplateAttempt } from '@/save-template';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type TemplateRow = Template & { builtIn: boolean; alsoOnline?: boolean };
type Destination = 'PHONE' | 'PRIVATE' | 'LINK' | 'LISTED';
type TemplateDraft = QuestionDraft & { original?: TemplateRow; title: string; description: string; tags: string[]; destination: Destination; sourceId?: string; conflictSourceId?: string };
const destinations = [
  { key: 'PHONE', label: 'On this phone' }, { key: 'PRIVATE', label: 'Private online' },
  { key: 'LINK', label: 'Anyone signed in with the link' }, { key: 'LISTED', label: 'Public directory' },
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
  return <Library key={JSON.stringify([sessionId ?? user?.id ?? (demoMode ? 'demo' : 'guest'), author, editPhone, fromDraft, picker])} />;
}

function Library() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { templates: demoTemplates, setDemoTemplates } = useData();
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const [search, setSearch] = useState('');
  const params = useLocalSearchParams<{ picker?: string; author?: string; editPhone?: string; fromDraft?: string }>();
  const [tab, setTab] = useState<'mine' | 'discover' | 'favourites'>(params.author ? 'discover' : 'mine');
  const page = useDirectory('templates', search, tab === 'mine');
  const [local, setLocal] = useState<PhoneTemplate[]>([]);
  const owner = user?.id;
  const reloadPhone = useCallback(() => {
    if (!owner || demoMode) return;
    recoverPhoneTemplates(owner);
    setLocal(phoneTemplates(owner));
  }, [owner, demoMode]);
  const started = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!owner || demoMode) return;
    let active = true;
    try {
      reloadPhone();
      if (!started.current && (params.editPhone || params.fromDraft)) {
        if (params.editPhone) {
          const source = phoneTemplate(owner, params.editPhone);
          if (source) { started.current = true; startEdit(source); }
        } else void readRoundDraft(owner).then(async value => {
          if (!active || !value) return;
          const selected = value.selectedTemplateId;
          let original: TemplateRow | undefined;
          if (selected?.startsWith('phone-')) original = phoneTemplate(owner, selected);
          else if (selected && sessionId) {
            try { original = mapTemplate(await templateClient(sessionId).getTemplate({ id: selected })); }
            catch (cause) { if (!(cause instanceof ResponseError && cause.response.status === 404)) throw cause; }
          }
          if (!active) return;
          started.current = true;
          if (original?.borrowed) {
            setDraft({ ...emptyDraft, original, questions: value.questions, title: original.title,
              description: original.description ?? '', tags: original.tagIds ?? [] });
          } else setDraft({ ...emptyDraft, questions: value.questions, title: value.title, sourceId: value.templateOriginId ?? value.sourceEditionId });
        }).catch(() => { if (active) setError('Couldn’t open your draft.'); });
      }
    } catch { setError('Couldn’t open the templates on this phone.'); }
    return () => { active = false; };
  }, [owner, sessionId, demoMode, params.editPhone, params.fromDraft, reloadPhone]));
  const items = useMemo<TemplateRow[]>(() => {
    if (demoMode) return demoTemplates.filter(t => [t.title, ...t.questions.map(q => q.prompt)].join(' ').toLowerCase().includes(search.toLowerCase()))
      .map(t => ({ ...t, builtIn: t.id.startsWith('t-') }));
    const online = page.items.map(mapTemplate);
    const borrowed = new Map(online.filter(t => t.borrowed && t.sourceId).map(t => [t.sourceId, t]));
    const merged = new Set<string>();
    const needle = search.trim().toLowerCase();
    const phone = local.filter(t => [t.title, ...t.questions.map(q => q.prompt)].some(s => s.toLowerCase().includes(needle))).map(t => {
      const copy = t.borrowed && t.sourceId ? borrowed.get(t.sourceId) : undefined;
      if (!copy || !sameSnapshot(t, copy)) return t;
      merged.add(copy.id);
      return { ...t, alsoOnline: true };
    });
    return [...phone, ...online.filter(t => !merged.has(t.id))];
  }, [demoMode, demoTemplates, search, page.items, local]);
  const loading = page.loading;
  const loadError = page.error;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const attempt = useRef<TemplateAttempt | null>(null);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [managedId, setManagedId] = useState<string>();
  const managed = items.find(({ id }) => id === managedId);

  const sections = useMemo(() => [
    { title: 'Your templates', data: items.filter((item) => !item.builtIn) },
    { title: 'Starter templates', data: selecting ? [] : items.filter((item) => item.builtIn) },
  ].filter(({ data }) => data.length), [items, selecting]);

  function startNew() {
    setNotice(undefined);
    setError(undefined);
    attempt.current = null;
    setDraft({ ...emptyDraft });
  }

  function startEdit(item: TemplateRow) {
    setNotice(undefined);
    setError(undefined);
    attempt.current = null;
    setDraft({ original: item, title: item.title, description: item.description ?? '', tags: item.tagIds ?? [],
      destination: item.phone || item.borrowed ? 'PHONE' : item.listed ? 'LISTED' : item.isPublic ? 'LINK' : 'PRIVATE',
      questions: item.questions.map(question => ({ ...question })) });
  }

  async function saveDraft() {
    if (!draft || busy.current) return;
    const title = draft.title.trim();
    if (!title) { setError('Add a template name.'); return; }
    const issue = questionDraftError(draft);
    if (issue) { setError(issue); return; }
    const ready = appendPendingQuestion(draft, randomUUID);
    if (!ready) return;
    const questions = ready.questions.map((question) => question.prompt.trim());
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      if (demoMode) {
        const edits = {
          title,
          questions: ready.questions.map((question, position) => ({ ...question, prompt: questions[position], position })),
        };
        if (draft.original) {
          setDemoTemplates((current) => current.map((item) => item.id === draft.original?.id ? { ...item, ...edits } : item));
        } else {
          const local = { ...edits, id: randomUUID(), builtIn: false, isPublic: false, shareId: null };
          setDemoTemplates((current) => [...current, local]);
        }
        setDraft(null);
        setNotice('Template saved.');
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
      if (draft.destination === 'LISTED' && !draft.description.trim()) {
        setError('Add a short description to list your template.'); return;
      }
      const sourceId = original?.borrowed ? original.sourceId : fork ? original?.id : original?.sourceId ?? draft.sourceId;
      if (draft.destination === 'PHONE') {
        const id = original?.phone && !fork ? original.id : 'phone-' + randomUUID();
        writePhoneTemplate(owner, { id, title, phone: true, builtIn: false, sourceId, description: draft.description.trim(),
          sourceShareId: original?.borrowed ? original.sourceShareId : fork ? original?.shareId ?? undefined : original?.sourceShareId,
          tagIds: draft.tags, questions: ready.questions.map((q, i) => ({ ...q, prompt: questions[i], position: i })) });
        reloadPhone();
      } else {
        const client = templateClient(sessionId);
        if (original?.phone && original.borrowed) await syncReceipt(owner, sessionId, original as PhoneTemplate);
        const templateInput = { name: title, questions, description: draft.description.trim(), tagIds: new Set(draft.tags), sourceId, visibility: draft.destination };
        const updating = original && !original.phone && !fork;
        if (updating) await client.saveTemplate({ id: original.id, templateInput, expectedRevision: original.editRevision });
        else await createOrRetryTemplate(client, templateInput, attempt);
        if (!isApiSessionCurrent(sessionId)) return;
        if (original?.phone && !fork) deletePhoneTemplate(owner, original.id);
        reloadPhone();
      }
      setDraft(null);
      setTab('mine');
      setNotice('Template saved.');
      await page.refresh();
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t save the template. Try again.');
      const missingRevision = failure.code === 'TEMPLATE_REVISION_REQUIRED';
      if (cause instanceof TemplateEditConflict || failure.code === 'TEMPLATE_CHANGED' || missingRevision) {
        const source = draft.original?.id ?? attempt.current?.id;
        setDraft(current => current && { ...current, conflictSourceId: source });
        setError(missingRevision ? 'Reopen the template to edit its latest version. Your edits are still here.'
          : 'This template changed on another device. Your edits are still here.');
        void page.refresh();
      } else setError(failure.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function goToSignIn() {
    router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/templates' } });
  }

  function useTemplate(item: TemplateRow) {
    openRound(item.id);
  }
  function openRound(templateId: string) {
    const route = { pathname: '/new-round' as const, params: { templateId, selection: randomUUID() } };
    if (params.picker) router.dismissTo(route);
    else router.push(route);
  }

  async function manage(item: TemplateRow, action: 'unpublish' | 'delete' | 'share' | 'online') {
    if (busy.current) return;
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
        const online = mapTemplate(await client.getTemplate({ id }));
        if (!sessionId || !isApiSessionCurrent(sessionId)) return;
        const matches = sameSnapshot(item, online);
        if (matches) deletePhoneTemplate(owner, item.id);
        reloadPhone(); setManagedId(undefined);
        setNotice(matches ? 'Saved privately online.' : 'The online copy differs. Your original copy is still on this phone.');
      } else if (action === 'delete') {
        if (item.phone && owner) deletePhoneTemplate(owner, item.id);
        else if (!demoMode) await client.deleteTemplate({ id: item.id });
        removeLocal(item.id);
        setManagedId(undefined);
        setNotice('Template deleted.');
      } else {
        if (demoMode) setDemoTemplates(current => current.map(value => value.id === item.id ? { ...value, isPublic: false, shareId: null } : value));
        else await client.unpublishTemplate({ id: item.id });
        setNotice('Template unpublished.');
      }
      if (!demoMode && action !== 'delete') void page.refresh();
    } catch (cause) {
      setError((await describeApiError(cause, `Couldn’t ${action} the template. Try again.`)).message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function removeLocal(id: string) {
    if (demoMode) setDemoTemplates(current => current.filter(item => item.id !== id));
    else { page.remove(id); setLocal(current => current.filter(item => item.id !== id)); }
  }

  function endSelection() {
    setSelecting(false);
    setSelected([]);
    setError(undefined);
  }

  async function deleteSelected() {
    if (busy.current || !selected.length) return;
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
        removeLocal(id);
        setSelected(current => current.filter(value => value !== id));
      }
      endSelection();
      setNotice(selected.length === 1 ? 'Template deleted.' : `${selected.length} templates deleted.`);
    } catch (failure) {
      const problem = await describeApiError(failure, 'Couldn’t finish deleting the selection.');
      setError(problem.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function confirmSelection() {
    Alert.alert(`Delete ${selected.length} ${selected.length === 1 ? 'template' : 'templates'}?`,
      'Public links to these templates will stop working. Existing rounds keep their questions.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { void deleteSelected(); } },
      ]);
  }

  function confirmDelete(item: TemplateRow) {
    Alert.alert(item.alsoOnline ? 'Remove phone copy?' : 'Delete template?', item.alsoOnline
      ? 'Your private online copy will still be in My templates.' : '“' + item.title + '” will be removed from your templates.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void manage(item, 'delete') },
    ]);
  }

  if (!sessionLoading && !demoMode && !user) {
    return (
      <ScrollScreen>
        <Header title="Templates" right={<DoneButton />} />
        <Text style={styles.copy}>Sign in to manage templates and save your own question sets.</Text>
        <Button label="Sign in" onPress={goToSignIn} />
      </ScrollScreen>
    );
  }

  if (draft) {
    return (
      <Screen>
        <QuestionEditor disabled={saving} draft={draft} contentStyle={styles.content}
          onChange={(change) => setDraft((current) => current ? { ...current, ...change } : current)}
          header={<>
            <Header title={draft.original?.borrowed ? 'Customize a copy' : draft.original ? 'Edit template' : 'New template'}
              right={<Button label="Cancel" variant="ghost" disabled={saving} onPress={() => { setDraft(null); setError(undefined); }} />} />
            <TextField label="Name" editable={!saving} value={draft.title} onChangeText={(title) => setDraft((current) => current ? { ...current, title } : current)}
              placeholder="A night out" maxLength={80} />
            {!demoMode && <>
              <TextField label="Short description" value={draft.description} maxLength={160} editable={!saving}
                onChangeText={description => setDraft({ ...draft, description })} />
              {sessionId && <TagPicker value={draft.tags} sessionId={sessionId} onChange={tags => setDraft({ ...draft, tags })} />}
            </>}
          </>}
          footer={<>
            {!demoMode && <><SectionHeading title="Save template" />
              {destinations.map(d =>
                <ChoiceRow key={d.key} label={d.key === 'PHONE' && draft.original && !draft.original.phone ? 'Save a separate phone copy' : d.label}
                  checked={draft.destination === d.key} disabled={saving} onPress={() => setDraft({ ...draft, destination: d.key })} />)}
              {draft.original?.everListed && <Text style={styles.count}>Changing the questions creates a new edition with its own ratings.</Text>}
            </>}
            <Notice message={error ?? ''} action={draft.conflictSourceId ? { label: 'Keep as a new draft', onPress: () => {
              attempt.current = null;
              setDraft({ ...draft, original: undefined, sourceId: draft.conflictSourceId, conflictSourceId: undefined });
              setError(undefined);
            } } : undefined} />
            <Button label={saving ? 'Saving…' : 'Save template'} onPress={saveDraft} disabled={saving} />
          </>}
        />
      </Screen>
    );
  }

  const header = <>
    <Header title="Templates" right={selecting
              ? <Button label="Cancel" variant="ghost" disabled={saving} onPress={endSelection} />
              : <View style={styles.tools}>
                <IconButton label="New template" icon="add-outline" accent onPress={startNew} />
                <DoneButton />
              </View>} />
    {!selecting && sessionId && owner && !demoMode && <Segments options={tabs} value={tab}
      onChange={value => { setTab(value); setManagedId(undefined); setError(undefined); }} />}
  </>;
  if (tab !== 'mine' && sessionId && owner) return <Screen><DirectoryBrowser key={tab} header={header} favourites={tab === 'favourites'}
    sessionId={sessionId} owner={owner} onUse={openRound} initialAuthor={params.author} /></Screen>;

  return (
    <Screen>
      <SectionList
        onEndReached={page.more} ListFooterComponent={<PageControls page={page} />}
        sections={sections}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <>
            {header}
            {!managed && !selecting && <Notice message={error ?? ''} />}
            <SearchField label="Search templates" value={search} onChangeText={setSearch} editable={!selecting} />
            {!managed && <Notice message={notice ?? ''} tone="success" />}
          </>
        }
        ItemSeparatorComponent={selecting ? undefined : Divider}
        renderSectionHeader={({ section }) => <SectionHeading title={section.title}
          action={!selecting && section.title === 'Your templates' &&
            <Button label="Select" variant="ghost" onPress={() => { setSelecting(true); setNotice(undefined); }} />} />}
        renderItem={({ item }) => selecting ? <ChoiceRow label={item.title}
          detail={libraryStatus(item)} checked={selected.includes(item.id)} disabled={saving}
          onPress={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} />
          : <TemplateCard item={item} onUse={useTemplate} onManage={() => {
            setError(undefined);
            setNotice(undefined);
            setManagedId(item.id);
          }} />}
        ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Loading templates" color={colors.action} style={styles.loader} />
          : loadError ? undefined
          : <Text style={styles.empty}>{search.trim() ? 'No matching templates.' : 'No templates yet.'}</Text>}
      />
      {selecting && <View>
        <Notice message={error ?? ''} />
        <Button label={saving ? 'Deleting…' : `Delete selected (${selected.length})`} icon="trash-outline" variant="danger"
          busy={saving} disabled={!selected.length || saving} onPress={confirmSelection} />
      </View>}
      {managed ? (
        <Dialog title={managed.title} closeLabel="Close options" onClose={() => { if (!saving) setManagedId(undefined); }}>
          <Notice message={notice ?? ''} tone="success" />
          <Notice message={error ?? ''} />
          <Button label="Edit template" onPress={() => { setManagedId(undefined); startEdit(managed); }} disabled={saving} />
          {managed.phone && managed.borrowed && managed.sourceShareId && !managed.alsoOnline && <Button label="Save privately online" variant="secondary"
            disabled={saving} onPress={() => void manage(managed, 'online')} />}
          {managed.sourceId && sessionId && <SourceCredit sourceId={managed.sourceId} sessionId={sessionId}
            onOpen={id => { setManagedId(undefined); router.push({ pathname: '/t/[id]', params: { id } }); }} />}
          {managed.isPublic && <>
            <Button label="Share link" onPress={() => void manage(managed, 'share')} variant="secondary" disabled={saving} />
            <Button label="Unpublish template" onPress={() => void manage(managed, 'unpublish')} variant="ghost" disabled={saving} />
          </>}
          <Button label={managed.alsoOnline ? 'Remove phone copy' : 'Delete template'} onPress={() => confirmDelete(managed)} variant="danger" disabled={saving} />
        </Dialog>
      ) : null}
    </Screen>
  );
}

function SourceCredit({ sourceId, sessionId, onOpen }: { sourceId: string; sessionId: string; onOpen: (shareId: string) => void }) {
  const [credit, setCredit] = useState<{ title: string; shareId: string }>();
  useEffect(() => {
    const request = new AbortController();
    setCredit(undefined);
    templateClient(sessionId).getTemplate({ id: sourceId }, { signal: request.signal }).then(value => {
      if (!request.signal.aborted && value.listed && value.shareId) setCredit({ title: value.name, shareId: value.shareId });
    }).catch(() => {});
    return () => request.abort();
  }, [sourceId, sessionId]);
  return credit ? <Button label={'Based on ' + credit.title} variant="ghost" onPress={() => onOpen(credit.shareId)} /> : null;
}

type TemplateAction = (item: TemplateRow) => void;

function TemplateCard({ item, onUse, onManage }: {
  item: TemplateRow;
  onUse: TemplateAction;
  onManage: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const { builtIn, questions } = item;
  const stackActions = (width - 2 * spacing.md) / fontScale < 270;
  const count = `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`;
  const detail = builtIn ? count : `${count} · ${libraryStatus(item)}`;
  return (
    <View style={styles.template}>
      <View style={stackActions ? styles.stackedTemplateRow : styles.templateRow}>
        <Pressable style={[styles.copyColumn, !stackActions && styles.copyWithActions]} accessibilityRole="button" accessibilityState={{ expanded }}
          accessibilityLabel={`${item.title}, ${detail}`} accessibilityHint={expanded ? 'Hide questions' : 'Show all questions'}
          onPress={() => setExpanded(current => !current)}>
          <Text style={styles.cardTitle}>{item.title}</Text>
          {item.description && <Text numberOfLines={2} style={styles.questions}>{item.description}</Text>}
          <View style={styles.disclosure}><Text style={styles.count}>{detail}</Text>
            <Ionicons accessible={false} name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.muted} />
          </View>
        </Pressable>
        <View style={styles.tools}>
          {!builtIn && <IconButton label={`Options for ${item.title}`} icon="ellipsis-horizontal" onPress={onManage} />}
          <IconButton label={`Use ${item.title} to start a round`} icon="arrow-forward-outline" accent onPress={() => onUse(item)} />
        </View>
      </View>
      {expanded && questions.map((question, index) => <View key={question.id} style={styles.prompt} accessible>
        <Text style={styles.count}>{index + 1}.</Text><Text style={styles.promptText}>{question.prompt}</Text>
      </View>)}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.lg },
  loader: { marginVertical: spacing.lg },
  template: { paddingVertical: spacing.md, gap: spacing.sm },
  templateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stackedTemplateRow: { gap: spacing.xs },
  disclosure: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  prompt: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  promptText: { ...typography.body, flex: 1, color: colors.ink },
  tools: { flexDirection: 'row', alignItems: 'center' },
  copyColumn: { minHeight: 48, gap: spacing.xs },
  copyWithActions: { flex: 1, marginRight: spacing.xs },
  cardTitle: { color: colors.ink, ...typography.item },
  questions: { ...typography.body, color: colors.muted },
  count: { ...typography.caption, color: colors.muted },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.xl },
}));
