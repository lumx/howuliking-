import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, SectionList, Share, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { TemplatesApi, type Template as ApiTemplate } from '@howuliking/api-client';
import { Button, Card, ErrorState, Header, Notice, Screen, ScrollScreen, TextField } from '@/components/ui';
import { describeApiError } from '@/api-errors';
import { DoneButton } from '@/components/done-button';
import { Dialog } from '@/components/dialog';
import { QuestionEditor } from '@/components/question-editor';
import { apiBaseUrl, createApiConfiguration, Question, Template } from '@/api';
import { useData, useSession } from '@/state';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type TemplateRow = Template & { builtIn: boolean };
type TemplateDraft = { id?: string; title: string; questions: Question[] };

function templateClient(sessionId?: string) {
  return new TemplatesApi(createApiConfiguration({ sessionId }));
}

function mapTemplate(value: ApiTemplate): TemplateRow {
  return {
    id: value.id,
    title: value.name,
    builtIn: value.builtIn,
    shareId: value.shareId,
    isPublic: Boolean(value.shareId),
    questions: value.questions.map((prompt, position) => ({ id: `${value.id}-${position}`, prompt, position })),
  };
}

function shareUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}

export default function Templates() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { templates: demoTemplates, refresh } = useData();
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const [items, setItems] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<string>();
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (sessionLoading) return;
      if (demoMode) {
        if (active) {
          setItems(demoTemplates.map((item) => ({ ...item, builtIn: item.id.startsWith('t-') })));
          setLoading(false);
        }
        return;
      }
      if (!sessionId || !user) {
        if (active) setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError('');
      try {
        const next = (await templateClient(sessionId).listTemplates()).map(mapTemplate);
        if (active) setItems(next);
      } catch (cause) {
        const failure = await describeApiError(cause, 'Couldn’t load templates.');
        if (active) {
          if (failure.status && [401, 403, 404].includes(failure.status)) setItems([]);
          setLoadError(failure.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [demoMode, demoTemplates, revision, sessionId, sessionLoading, user]);

  const [managedId, setManagedId] = useState<string>();
  const managed = items.find(({ id }) => id === managedId);

  const sections = useMemo(() => [
    { title: 'Starter templates', data: items.filter((item) => item.builtIn) },
    { title: 'Your templates', data: items.filter((item) => !item.builtIn) },
  ].filter(({ data }) => data.length), [items]);

  function startNew() {
    setNotice(undefined);
    setError(undefined);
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
    const questions = draft.questions.map((question) => question.prompt.trim());
    if (!title) { setError('Add a template name.'); return; }
    if (!questions.length) { setError('Add a question to save this template.'); return; }
    if (questions.some((question) => !question)) { setError('Fill in each question or remove the empty ones.'); return; }
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    setSaving(true);
    setError(undefined);
    try {
      if (demoMode) {
        const local: TemplateRow = {
          id: draft.id ?? `local-${Date.now()}`,
          title,
          builtIn: false,
          isPublic: false,
          shareId: null,
          questions: draft.questions.map((question, position) => ({ ...question, prompt: questions[position], position })),
        };
        setItems((current) => draft.id ? current.map((item) => item.id === draft.id ? local : item) : [...current, local]);
        setDraft(null);
        setNotice('Template saved.');
        return;
      }
      const client = templateClient(sessionId);
      const response = draft.id
        ? await client.saveTemplate({ id: draft.id, templateInput: { name: title, questions } })
        : await client.createTemplate({ templateInput: { name: title, questions } });
      const saved = mapTemplate(response);
      setItems((current) => draft.id ? current.map((item) => item.id === draft.id ? saved : item) : [...current, saved]);
      setDraft(null);
      setNotice('Template saved.');
      await refresh();
    } catch (cause) {
      setError((await describeApiError(cause, 'Couldn’t save the template. Try again.')).message);
    } finally {
      setSaving(false);
    }
  }

  function goToSignIn() {
    router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/templates' } });
  }

  async function useTemplate(item: TemplateRow) {
    // New round reads from DataProvider, so refresh it before handing off the id.
    if (!demoMode) await refresh();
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
        setItems((current) => current.filter((value) => value.id !== item.id));
        setManagedId(undefined);
        setNotice('Template deleted.');
      } else {
        const publish = action === 'publish';
        const updated = demoMode
          ? { ...item, isPublic: publish, shareId: publish ? item.shareId ?? item.id : null }
          : mapTemplate(await (publish ? client.publishTemplate({ id: item.id }) : client.unpublishTemplate({ id: item.id })));
        setItems((current) => current.map((value) => value.id === item.id ? updated : value));
        setNotice(publish ? 'Template published. You can share its link now.' : 'Template unpublished.');
      }
      if (!demoMode) void refresh('templates');
    } catch (cause) {
      setError((await describeApiError(cause, `Couldn’t ${action} the template. Try again.`)).message);
    } finally {
      setSaving(false);
    }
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
        <QuestionEditor value={draft.questions} contentStyle={styles.content}
          onChange={(questions) => setDraft((current) => current ? { ...current, questions } : current)}
          header={<>
            <Header title={draft.id ? 'Edit template' : 'New template'}
              right={<Button label="Cancel" variant="ghost" disabled={saving} onPress={() => { setDraft(null); setError(undefined); }} />} />
            <TextField label="Name" value={draft.title} onChangeText={(title) => setDraft((current) => current ? { ...current, title } : current)}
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
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <>
            <Header title="Templates" right={<DoneButton />} />
            {!managed ? <Notice message={notice ?? ''} tone="success" /> : null}
            {loadError && items.length ? <Notice message="Templates may be out of date."
              action={{ label: 'Retry', onPress: () => setRevision((value) => value + 1) }} /> : null}
            <Button label="New template" icon="add-outline" onPress={startNew} />
          </>
        }
        renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={styles.section}>{section.title}</Text>}
        renderItem={({ item }) => (
          <TemplateCard item={item} onUse={useTemplate} onManage={() => {
            setError(undefined);
            setNotice(undefined);
            setManagedId(item.id);
          }} />
        )}
        ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Loading templates" color={colors.action} style={styles.loader} />
          : loadError ? <ErrorState message={loadError} action={{ label: 'Try again', onPress: () => setRevision((value) => value + 1) }} />
          : <Text style={styles.empty}>No templates yet.</Text>}
      />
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
  const { builtIn, isPublic, questions } = item;
  return (
    <Card>
      <View style={styles.cardHeading}>
        <Text style={styles.cardTitle}>{item.title}</Text>
        {!builtIn ? <Text style={styles.count}>{isPublic ? 'Public' : 'Private'}</Text> : null}
      </View>
      <Text style={styles.questions}>{questions.map((question) => question.prompt).join(' · ')}</Text>
      <Text style={styles.count}>{questions.length} {questions.length === 1 ? 'question' : 'questions'}</Text>
      <View style={styles.actions}>
        <Button label="Use template" accessibilityLabel={`Use ${item.title}`} onPress={() => onUse(item)} variant="secondary" />
        {!builtIn ? <Button label="Options" accessibilityLabel={`Options for ${item.title}`} onPress={onManage} variant="ghost" /> : null}
      </View>
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.lg },
  loader: { marginVertical: spacing.lg },
  section: { ...typography.item, color: colors.ink, marginTop: spacing.md, marginBottom: spacing.xs },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm },
  cardTitle: { color: colors.ink, ...typography.item, flex: 1 },
  questions: { ...typography.body, color: colors.muted, lineHeight: 21, marginTop: spacing.sm, marginBottom: spacing.xs },
  count: { ...typography.caption, color: colors.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: spacing.sm },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.xl },
}));
