import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { router } from 'expo-router';
import { TemplatesApi, type Template as ApiTemplate } from '@howuliking/api-client';
import { Button, Card, Header, Pill, Screen, TextField } from '@/components/ui';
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
  const styles = useStyles();
  const colors = useColors();
  const { templates: demoTemplates, refresh } = useData();
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const [items, setItems] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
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
      setError(undefined);
      try {
        const next = (await templateClient(sessionId).listTemplates()).map(mapTemplate);
        if (active) setItems(next);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load templates.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [demoMode, demoTemplates, sessionId, sessionLoading, user]);

  const starters = useMemo(() => items.filter((item) => item.builtIn), [items]);
  const owned = useMemo(() => items.filter((item) => !item.builtIn), [items]);

  function startNew() {
    setNotice(undefined);
    setError(undefined);
    setDraft({ title: '', questions: [{ id: `q-${Date.now()}`, prompt: '', position: 0 }] });
  }

  function startEdit(item: TemplateRow) {
    setNotice(undefined);
    setError(undefined);
    setDraft({ id: item.id, title: item.title, questions: item.questions.map((question) => ({ ...question })) });
  }

  async function saveDraft() {
    if (!draft) return;
    const title = draft.title.trim();
    const questions = draft.questions.map((question) => question.prompt.trim());
    if (!title) { setError('Add a template name.'); return; }
    if (!questions.length || questions.some((question) => !question)) { setError('Add at least one question.'); return; }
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
      setError(cause instanceof Error ? cause.message : 'Could not save template.');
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

  async function publish(item: TemplateRow) {
    if (demoMode) {
      setItems((current) => current.map((value) => value.id === item.id ? { ...value, isPublic: true, shareId: value.shareId ?? value.id } : value));
      setNotice('Template published. You can share its link now.');
      return;
    }
    if (!sessionId) { goToSignIn(); return; }
    try {
      const updated = mapTemplate(await templateClient(sessionId).publishTemplate({ id: item.id }));
      setItems((current) => current.map((value) => value.id === item.id ? updated : value));
      setNotice('Template published. You can share its link now.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish template.');
    }
  }

  async function unpublish(item: TemplateRow) {
    if (demoMode) {
      setItems((current) => current.map((value) => value.id === item.id ? { ...value, isPublic: false, shareId: null } : value));
      setNotice('Template unpublished.');
      return;
    }
    if (!sessionId) { goToSignIn(); return; }
    try {
      const updated = mapTemplate(await templateClient(sessionId).unpublishTemplate({ id: item.id }));
      setItems((current) => current.map((value) => value.id === item.id ? updated : value));
      setNotice('Template unpublished.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not unpublish template.');
    }
  }

  function remove(item: TemplateRow) {
    if (!demoMode && !sessionId) { goToSignIn(); return; }
    Alert.alert('Delete template?', `“${item.title}” will be removed from your templates.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void deleteTemplate(item); } },
    ]);
  }

  async function deleteTemplate(item: TemplateRow) {
    try {
      if (!demoMode) await templateClient(sessionId).deleteTemplate({ id: item.id });
      setItems((current) => current.filter((value) => value.id !== item.id));
      setNotice('Template deleted.');
      if (!demoMode) await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete template.');
    }
  }

  async function share(item: TemplateRow) {
    if (!item.shareId) return;
    await Share.share({ message: `${item.title}\n${shareUrl(item.shareId)}` });
  }

  if (!sessionLoading && !demoMode && !user) {
    return <Screen><Header title="Templates" right={<Pressable onPress={() => router.back()}><Text style={styles.close}>Done</Text></Pressable>} /><Text style={styles.copy}>Sign in to manage templates and save your own question sets.</Text><Button label="Sign in" onPress={goToSignIn} /></Screen>;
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
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            <Button label={saving ? 'Saving…' : 'Save template'} onPress={saveDraft} disabled={saving} />
          </>}
        />
      </Screen>
    );
  }

  return <Screen><ScrollView contentContainerStyle={styles.content}><Header title="Templates" right={<Pressable onPress={() => router.back()}><Text style={styles.close}>Done</Text></Pressable>} />
    {notice ? <Pressable onPress={() => setNotice(undefined)}><Text style={styles.notice}>{notice}</Text></Pressable> : null}
    {error ? <Pressable onPress={() => setError(undefined)}><Text style={styles.error}>{error}</Text></Pressable> : null}
    <Button label="New template" icon="add-outline" onPress={startNew} variant="secondary" />
    {loading ? <ActivityIndicator color={colors.coral} style={styles.loader} /> : null}
    {!loading && starters.length ? <><Text style={styles.section}>Starter templates</Text>{starters.map((item) => <TemplateCard key={item.id} item={item} onUse={useTemplate} />)}</> : null}
    {!loading && owned.length ? <Text style={styles.section}>Your templates</Text> : null}
    {!loading && owned.map((item) => <TemplateCard key={item.id} item={item} onUse={useTemplate} onEdit={startEdit} onDelete={remove} onPublish={publish} onUnpublish={unpublish} onShare={share} />)}
    {!loading && !starters.length && !owned.length ? <Text style={styles.empty}>No templates yet. Start with a set of questions you want to reuse.</Text> : null}
  </ScrollView></Screen>;
}

function TemplateCard({ item, onUse, onEdit, onDelete, onPublish, onUnpublish, onShare }: { item: TemplateRow; onUse: (item: TemplateRow) => void; onEdit?: (item: TemplateRow) => void; onDelete?: (item: TemplateRow) => void; onPublish?: (item: TemplateRow) => void; onUnpublish?: (item: TemplateRow) => void; onShare?: (item: TemplateRow) => void }) {
  const styles = useStyles();
  return <Card><View style={styles.cardHeading}><Text style={styles.cardTitle}>{item.title}</Text><Pill tone={item.isPublic ? 'green' : item.builtIn ? 'coral' : 'neutral'}>{item.builtIn ? 'Starter' : item.isPublic ? 'Public' : 'Private'}</Pill></View><Text style={styles.questions}>{item.questions.map((question) => question.prompt).join(' · ')}</Text><Text style={styles.count}>{item.questions.length} {item.questions.length === 1 ? 'question' : 'questions'}</Text><View style={styles.actions}><Button label="Use" onPress={() => onUse(item)} variant="secondary" />{onEdit ? <Button label="Edit" onPress={() => onEdit(item)} variant="ghost" /> : null}{onPublish && !item.isPublic ? <Button label="Publish" onPress={() => onPublish(item)} variant="ghost" /> : null}{onUnpublish && item.isPublic ? <Button label="Unpublish" onPress={() => onUnpublish(item)} variant="ghost" /> : null}{onShare && item.isPublic ? <Button label="Share" onPress={() => onShare(item)} variant="ghost" /> : null}{onDelete ? <Button label="Delete" onPress={() => onDelete(item)} variant="ghost" /> : null}</View></Card>;
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: 100 },
  close: { ...typography.caption, color: colors.coral },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.lg },
  notice: { ...typography.caption, color: colors.green, backgroundColor: colors.greenSoft, padding: spacing.sm, borderRadius: 10, marginBottom: spacing.sm },
  error: { ...typography.caption, color: colors.danger, backgroundColor: colors.dangerSoft, padding: spacing.sm, borderRadius: 10, marginBottom: spacing.sm },
  loader: { marginVertical: spacing.lg },
  section: { ...typography.caption, color: colors.muted, textTransform: 'uppercase', letterSpacing: 1, marginTop: spacing.lg, marginBottom: spacing.sm },
  cardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm },
  cardTitle: { color: colors.ink, ...typography.heading, fontSize: 19, flex: 1 },
  questions: { ...typography.body, color: colors.muted, lineHeight: 21, marginTop: spacing.sm, marginBottom: spacing.xs },
  count: { ...typography.caption, color: colors.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: spacing.sm },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.xl },
}));
