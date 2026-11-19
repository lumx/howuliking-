import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ModerationApi, TemplatesApi } from '@howuliking/api-client';
import { Button, Card, Header, Screen } from '@/components/ui';
import { apiBaseUrl, createApiConfiguration } from '@/api';
import { useData, useSession } from '@/state';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type PublicTemplate = { shareId: string; name: string; questions: string[] };

function client(sessionId?: string, anonymous = false) {
  return new TemplatesApi(createApiConfiguration({ sessionId: anonymous ? undefined : sessionId, anonymous }));
}

function publicUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}

export default function PublicTemplateLink() {
  const styles = useStyles();
  const colors = useColors();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const { refresh } = useData();
  const [template, setTemplate] = useState<PublicTemplate>();
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    async function load() {
      if (!shareId) {
        setUnavailable(true);
        setLoading(false);
        return;
      }
      try {
        const next = await client(undefined, true).getPublicTemplate({ shareId });
        if (active) setTemplate(next);
      } catch {
        if (active) setUnavailable(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [shareId]);

  function signIn() {
    if (!shareId) return;
    router.push({ pathname: '/(auth)/sign-in', params: { redirect: `/t/${shareId}` } });
  }

  function requireSession() {
    if (sessionLoading) return false;
    if (!user || (!sessionId && !demoMode)) {
      signIn();
      return false;
    }
    return true;
  }

  async function copyTemplate() {
    if (!template || !shareId || !requireSession()) return;
    if (demoMode) {
      router.replace('/(tabs)/profile');
      return;
    }
    setWorking(true);
    setError(undefined);
    try {
      const copied = await client(sessionId).copyPublicTemplate({ shareId });
      // New round reads the account's templates from DataProvider.
      await refresh();
      router.replace({ pathname: '/new-round', params: { templateId: copied.id } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not copy this template.');
    } finally {
      setWorking(false);
    }
  }

  function reportTemplate() {
    if (!shareId || !requireSession()) return;
    Alert.alert('Report this template?', 'Our team will review the shared questions.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', style: 'destructive', onPress: () => { void submitReport(); } },
    ]);
  }

  async function submitReport() {
    if (!shareId || !sessionId) return;
    setWorking(true);
    setError(undefined);
    try {
      await new ModerationApi(createApiConfiguration({ sessionId })).submitReport({ reportInput: { targetType: 'TEMPLATE', targetId: shareId, reason: 'Inappropriate or unwanted template' } });
      Alert.alert('Thanks for letting us know', 'We’ll review this template.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not report this template.');
    } finally {
      setWorking(false);
    }
  }

  async function shareTemplate() {
    if (!shareId) return;
    await Share.share({ message: `${template?.name ?? 'Shared template'}\n${publicUrl(shareId)}` });
  }

  return <Screen><ScrollView contentContainerStyle={styles.content}><Header title="Shared template" right={<Pressable onPress={() => router.back()}><Text style={styles.close}>Done</Text></Pressable>} />
    {loading ? <View style={styles.center}><ActivityIndicator color={colors.coral} /><Text style={styles.copy}>Loading template…</Text></View> : null}
    {!loading && unavailable ? <Card><Text style={styles.title}>Template unavailable</Text><Text style={styles.copy}>This template is no longer shared or the link is incomplete.</Text><Button label="Back" onPress={() => router.back()} variant="secondary" /></Card> : null}
    {!loading && !unavailable && template ? <><Text style={styles.title}>{template.name}</Text><Text style={styles.copy}>Make a copy to use these ordered questions in your own round.</Text><Card>{template.questions.map((question, index) => <View key={`${question}-${index}`} style={styles.question}><Text style={styles.number}>{index + 1}</Text><Text style={styles.questionText}>{question}</Text></View>)}</Card><Button label={working ? 'Working…' : user ? 'Use this template' : 'Sign in to use this template'} onPress={user ? copyTemplate : signIn} disabled={working || sessionLoading} /><Button label="Share link" onPress={shareTemplate} variant="secondary" /><Button label={user ? 'Report template' : 'Sign in to report'} onPress={user ? reportTemplate : signIn} variant="ghost" disabled={working} />{error ? <Text style={styles.error}>{error}</Text> : null}</> : null}
  </ScrollView></Screen>;
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: 100 },
  close: { ...typography.caption, color: colors.coral },
  center: { alignItems: 'center', paddingVertical: spacing.xl },
  title: { color: colors.ink, ...typography.heading, fontSize: 25, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.lg, textAlign: 'center' },
  question: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  number: { ...typography.caption, color: colors.coral, minWidth: 20 },
  questionText: { color: colors.ink, ...typography.body, flex: 1 },
  error: { ...typography.caption, color: colors.danger, backgroundColor: colors.dangerSoft, padding: spacing.sm, borderRadius: 10, marginTop: spacing.sm },
}));
