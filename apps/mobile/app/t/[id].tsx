import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Share, Text, View } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { ModerationApi, ResponseError, TemplatesApi } from '@howuliking/api-client';
import { DoneButton, exitScreen } from '@/components/done-button';
import { Button, Card, ErrorText, Header, ScrollScreen } from '@/components/ui';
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
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
  const { sessionId, user, loading: sessionLoading, demoMode } = useSession();
  const { refresh } = useData();
  const [template, setTemplate] = useState<PublicTemplate>();
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setTemplate(undefined);
    setLoadError(false);
    setError(undefined);
    setLoading(Boolean(shareId));
    if (!shareId) return;
    void client(undefined, true).getPublicTemplate({ shareId }, { signal }).then((next) => {
      if (!signal.aborted) setTemplate(next);
    }).catch((cause) => {
      if (!signal.aborted) setLoadError(!(cause instanceof ResponseError && cause.response.status === 404));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [revision, shareId]);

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
    if (working || !template || !shareId || !requireSession()) return;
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

  return (
    <ScrollScreen>
      <Header title="Shared template" right={<DoneButton />} />
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.coral} accessibilityLabel="Loading template" />
          <Text style={styles.copy}>Loading template…</Text>
        </View>
      ) : template && template.shareId === shareId ? (
        <>
          <Text accessibilityRole="header" style={styles.title}>{template.name}</Text>
          <Text style={styles.copy}>Make a copy to use these ordered questions in your own round.</Text>
          <Card>
            {template.questions.map((question, index) => (
              <View key={index} style={styles.question}>
                <Text style={styles.number}>{index + 1}</Text>
                <Text style={styles.questionText}>{question}</Text>
              </View>
            ))}
          </Card>
          <Button label={working ? 'Working…' : user ? 'Use this template' : 'Sign in to use this template'}
            onPress={user ? copyTemplate : signIn} disabled={working || sessionLoading} />
          <Button label="Share link" onPress={shareTemplate} variant="secondary" />
          <Button label={user ? 'Report template' : 'Sign in to report'} onPress={user ? reportTemplate : signIn}
            variant="ghost" disabled={working || sessionLoading} />
          <ErrorText style={styles.error}>{error}</ErrorText>
        </>
      ) : loadError ? (
        <>
          <ErrorText>Couldn’t load this template. Check your connection and try again.</ErrorText>
          <Button label="Try again" onPress={() => setRevision((value) => value + 1)} />
        </>
      ) : (
        <Card>
          <Text accessibilityRole="header" style={styles.title}>Template unavailable</Text>
          <Text style={styles.copy}>This template is no longer shared or the link is incomplete.</Text>
          <Button label="Back" onPress={() => exitScreen(router)} variant="secondary" />
        </Card>
      )}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  center: { alignItems: 'center', paddingVertical: spacing.xl },
  title: { color: colors.ink, ...typography.heading, fontSize: 25, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.lg, textAlign: 'center' },
  question: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  number: { ...typography.caption, color: colors.coral, minWidth: 20 },
  questionText: { color: colors.ink, ...typography.body, flex: 1 },
  error: { ...typography.caption, color: colors.danger, backgroundColor: colors.dangerSoft, padding: spacing.sm, borderRadius: 10, marginTop: spacing.sm },
}));
