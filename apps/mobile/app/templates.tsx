import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, Share, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { PageControls, templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { ResponseError, TemplatesApi } from '@howuliking/api-client';
import { ChoiceRow } from '@/components/action-row';
import { Button, Divider, Header, IconButton, Notice, Screen, ScrollScreen, SearchField, SectionHeading, TextField } from '@/components/ui';
import { describeApiError } from '@/api-errors';
import { DoneButton } from '@/components/done-button';
import { Dialog } from '@/components/dialog';
import { QuestionEditor } from '@/components/question-editor';
import { appendPendingQuestion, questionDraftError, type QuestionDraft } from '@/question-draft';
import { createOrRetryTemplate, type TemplateAttempt } from '@/save-template';
import { apiBaseUrl, createApiConfiguration, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type TemplateRow = Template & { builtIn: boolean };
type TemplateDraft = QuestionDraft & { id?: string; title: string };

function templateClient(sessionId?: string) {
  return new TemplatesApi(createApiConfiguration({ sessionId }));
}

function shareUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}

export default function Templates() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { templates: demoTemplates, setDemoTemplates } = useData();
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const [search, setSearch] = useState('');
  const page = useDirectory('templates', search);
  const items = useMemo(() => demoMode
    ? demoTemplates.filter(t => [t.title, ...t.questions.map(q => q.prompt)].join(' ').toLowerCase().includes(search.toLowerCase()))
      .map(t => ({ ...t, builtIn: t.id.startsWith('t-') }))
    : page.items.map(mapTemplate), [demoMode, demoTemplates, search, page.items]);
  const loading = page.loading;
  const loadError = page.error;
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
    setDraft({ title: '', questions: [] });
  }

  function startEdit(item: TemplateRow) {
    setNotice(undefined);
    setError(undefined);
    setDraft({ id: item.id, title: item.title, questions: item.questions.map((question) => ({ ...question })) });
  }

  async function saveDraft() {
    if (!draft || saving) return;
    const title = draft.title.trim();
    if (!title) { setError('Add a template name.'); return; }
    const issue = questionDraftError(draft);
    if (issue) { setError(issue); return; }
    const ready = appendPendingQuestion(draft, randomUUID);
    if (!ready) return;
    const questions = ready.questions.map((question) => question.prompt.trim());
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    setSaving(true);
    setError(undefined);
    try {
      if (demoMode) {
        const edits = {
          title,
          questions: ready.questions.map((question, position) => ({ ...question, prompt: questions[position], position })),
        };
        if (draft.id) {
          setDemoTemplates((current) => current.map((item) => item.id === draft.id ? { ...item, ...edits } : item));
        } else {
          const local = { ...edits, id: randomUUID(), builtIn: false, isPublic: false, shareId: null };
          setDemoTemplates((current) => [...current, local]);
        }
        setDraft(null);
        setNotice('Template saved.');
        return;
      }
      const client = templateClient(sessionId);
      const templateInput = { name: title, questions };
      if (draft.id) await client.saveTemplate({ id: draft.id, templateInput });
      else await createOrRetryTemplate(client, templateInput, attempt);
      setDraft(null);
      setNotice('Template saved.');
      await page.refresh();
    } catch (cause) {
      setError((await describeApiError(cause, 'Couldn’t save the template. Try again.')).message);
    } finally {
      setSaving(false);
    }
  }

  function goToSignIn() {
    router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/templates' } });
  }

  function useTemplate(item: TemplateRow) {
    router.push({ pathname: '/new-round', params: { templateId: item.id } });
  }

  async function manage(item: TemplateRow, action: 'publish' | 'unpublish' | 'delete' | 'share') {
    if (saving) return;
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (action === 'share') {
        if (item.shareId) await Share.share({ message: `${item.title}\n${shareUrl(item.shareId)}` });
        return;
      }
      const client = templateClient(sessionId);
      if (action === 'delete') {
        if (!demoMode) await client.deleteTemplate({ id: item.id });
        removeLocal(item.id);
        setManagedId(undefined);
        setNotice('Template deleted.');
      } else {
        const publish = action === 'publish';
        const updated = demoMode
          ? { ...item, isPublic: publish, shareId: publish ? item.shareId ?? item.id : null }
          : mapTemplate(await (publish ? client.publishTemplate({ id: item.id }) : client.unpublishTemplate({ id: item.id })));
        if (demoMode) setDemoTemplates((current) => current.map((value) => value.id === item.id ? updated : value));
        setNotice(publish ? 'Template published. You can share its link now.' : 'Template unpublished.');
      }
      if (!demoMode && action !== 'delete') void page.refresh();
    } catch (cause) {
      setError((await describeApiError(cause, `Couldn’t ${action} the template. Try again.`)).message);
    } finally {
      setSaving(false);
    }
  }

  function removeLocal(id: string) {
    if (demoMode) setDemoTemplates(current => current.filter(item => item.id !== id));
    else page.remove(id);
  }

  function endSelection() {
    setSelecting(false);
    setSelected([]);
    setError(undefined);
  }

  async function deleteSelected() {
    if (saving || !selected.length) return;
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    setSaving(true);
    setError(undefined);
    const client = templateClient(sessionId);
    try {
      for (const id of selected) {
        try {
          if (!demoMode) await client.deleteTemplate({ id });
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

  function confirmManagement(item: TemplateRow, action: 'publish' | 'delete') {
    const publish = action === 'publish';
    Alert.alert(publish ? 'Publish this template?' : 'Delete template?',
      publish ? 'Anyone with the link can read and copy these questions.' : `“${item.title}” will be removed from your templates.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: publish ? 'Publish' : 'Delete', style: publish ? 'default' : 'destructive',
          onPress: () => { void manage(item, action); } },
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
            <Header title={draft.id ? 'Edit template' : 'New template'}
              right={<Button label="Cancel" variant="ghost" disabled={saving} onPress={() => { setDraft(null); setError(undefined); }} />} />
            <TextField label="Name" editable={!saving} value={draft.title} onChangeText={(title) => setDraft((current) => current ? { ...current, title } : current)}
              placeholder="A night out" maxLength={80} />
          </>}
          footer={<>
            <Notice message={error ?? ''} />
            <Button label={saving ? 'Saving…' : 'Save template'} onPress={saveDraft} disabled={saving} />
          </>}
        />
      </Screen>
    );
  }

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
            <Header title="Templates" right={selecting
              ? <Button label="Cancel" variant="ghost" disabled={saving} onPress={endSelection} />
              : <View style={styles.tools}>
                <IconButton label="New template" icon="add-outline" accent onPress={startNew} />
                <DoneButton />
              </View>} />
            <SearchField label="Search templates" value={search} onChangeText={setSearch} editable={!selecting} />
            {!managed && <Notice message={notice ?? ''} tone="success" />}
          </>
        }
        ItemSeparatorComponent={selecting ? undefined : Divider}
        renderSectionHeader={({ section }) => <SectionHeading title={section.title}
          action={!selecting && section.title === 'Your templates' &&
            <Button label="Select" variant="ghost" onPress={() => { setSelecting(true); setNotice(undefined); }} />} />}
        renderItem={({ item }) => selecting ? <ChoiceRow label={item.title}
          detail={item.isPublic ? 'Public' : 'Private'} checked={selected.includes(item.id)} disabled={saving}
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
          {managed.isPublic ? <>
            <Button label="Share link" onPress={() => { void manage(managed, 'share'); }} variant="secondary" disabled={saving} />
            <Button label="Unpublish template" onPress={() => { void manage(managed, 'unpublish'); }} variant="ghost" disabled={saving} />
          </> : (
            <Button label="Publish template" onPress={() => confirmManagement(managed, 'publish')} variant="secondary" disabled={saving} />
          )}
          <Button label="Delete template" onPress={() => confirmManagement(managed, 'delete')} variant="danger" disabled={saving} />
        </Dialog>
      ) : null}
    </Screen>
  );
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
  const { builtIn, isPublic, questions } = item;
  const stackActions = (width - 2 * spacing.md) / fontScale < 270;
  const count = `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`;
  const detail = builtIn ? count : `${count} · ${isPublic ? 'Public' : 'Private'}`;
  return (
    <View style={styles.template}>
      <View style={stackActions ? styles.stackedTemplateRow : styles.templateRow}>
        <Pressable style={[styles.copyColumn, !stackActions && styles.copyWithActions]} accessibilityRole="button" accessibilityState={{ expanded }}
          accessibilityLabel={`${item.title}, ${detail}`} accessibilityHint={expanded ? 'Hide questions' : 'Show all questions'}
          onPress={() => setExpanded(current => !current)}>
          <Text style={styles.cardTitle}>{item.title}</Text>
          {!expanded && <Text numberOfLines={2} style={styles.questions}>{questions.map(question => question.prompt).join(' · ')}</Text>}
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
