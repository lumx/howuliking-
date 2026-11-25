import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Share, Text, View } from 'react-native';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { ModerationApi, ResponseError, TemplatesApi } from '@howuliking/api-client';
import { DoneButton, exitScreen } from '@/components/done-button';
import { Button, Card, ErrorState, Header, IconButton, Notice, ScrollScreen } from '@/components/ui';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { copyOrRetryTemplate } from '@/save-template';
import { describeApiError } from '@/api-errors';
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
  const { setDemoTemplates } = useData();
  const [template, setTemplate] = useState<PublicTemplate>();
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState('');
  const routeVersion = useRef(0);

  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    const { signal } = request;
    const version = ++routeVersion.current;
    const isCurrent = () => routeVersion.current === version && !signal.aborted;
    setTemplate(undefined);
    setLoadError(false);
    setError(undefined);
    setNotice('');
    setWorking(false);
    setLoading(Boolean(shareId));
    if (!shareId) return;
    void client(undefined, true).getPublicTemplate({ shareId }, { signal }).then((next) => {
      if (isCurrent() && next.shareId === shareId) setTemplate(next);
    }).catch((cause) => {
      if (!isCurrent()) return;
      setLoadError(!(cause instanceof ResponseError && cause.response.status === 404));
    }).finally(() => {
      if (isCurrent()) setLoading(false);
    });
    return () => {
      request.abort();
      if (routeVersion.current === version) routeVersion.current += 1;
    };
  }, [revision, shareId]));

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
      const id = `local-${Date.now()}`;
      setDemoTemplates(current => [...current, { id, title: template.name,
        questions: template.questions.map((prompt, position) => ({ id: `${id}-${position}`, prompt, position })) }]);
      router.replace({ pathname: '/new-round', params: { templateId: id } });
      return;
    }
    const version = routeVersion.current;
    const isCurrent = () => routeVersion.current === version;
    setWorking(true);
    setError(undefined);
    try {
      if (!user || !sessionId) return;
      const id = await copyOrRetryTemplate(client(sessionId), user.id, shareId);
      if (!isCurrent() || !isApiSessionCurrent(sessionId)) return;
      router.replace({ pathname: '/new-round', params: { templateId: id } });
    } catch (cause) {
      const described = await describeApiError(cause, 'Couldn’t copy the template. Try again.');
      if (!isCurrent()) return;
      if (described.status === 404) {
        setTemplate(undefined);
        setLoadError(false);
        setNotice('');
      } else {
        setError(described.message);
      }
    } finally {
      if (isCurrent()) setWorking(false);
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
      setNotice('Report sent.');
    } catch (cause) {
      setError((await describeApiError(cause, 'Couldn’t send the report. Try again.')).message);
    } finally {
      setWorking(false);
    }
  }

  async function shareTemplate() {
    if (!shareId || working) return;
    setError(undefined);
    try {
      await Share.share({ message: `${template?.name ?? 'Shared template'}\n${publicUrl(shareId)}` });
    } catch {
      setError('Couldn’t open sharing. Try again.');
    }
  }

  return (
    <ScrollScreen>
      <Header title="Shared template" right={<DoneButton />} />
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.action} accessibilityLabel="Loading template" />
          <Text style={styles.copy}>Loading template…</Text>
        </View>
      ) : template && template.shareId === shareId ? (
        <>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={[styles.title, styles.flex]}>{template.name}</Text>
            {user && <IconButton label="Use this template to start a round" icon="add-circle-outline" accent
              onPress={copyTemplate} disabled={working || sessionLoading} />}
          </View>
          <Text style={styles.copy}>{template.questions.length} {template.questions.length === 1 ? 'question' : 'questions'}</Text>
          <View>
            {template.questions.map((question, index) => (
              <View key={index} style={styles.question}>
                <Text style={styles.number}>{index + 1}</Text>
                <Text style={styles.questionText}>{question}</Text>
              </View>
            ))}
          </View>
          <Notice message={error ?? ''} />
          <Notice message={notice} tone="success" />
          {!user && <Button label="Sign in to use this template" onPress={signIn} disabled={sessionLoading} />}
          <View style={styles.tools}>
            <Button label="Share link" icon="share-outline" onPress={shareTemplate} variant="ghost" disabled={working} />
            <IconButton label={user ? 'Report template' : 'Sign in to report'} icon="flag-outline"
              onPress={user ? reportTemplate : signIn} disabled={working || sessionLoading} />
          </View>
        </>
      ) : loadError ? (
        <ErrorState message="Couldn’t load this template."
          action={{ label: 'Try again', onPress: () => setRevision((value) => value + 1) }} />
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
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md },
  center: { alignItems: 'center', paddingVertical: spacing.xl },
  title: { color: colors.ink, ...typography.heading, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.sm },
  question: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm },
  number: { ...typography.caption, color: colors.action, minWidth: 20 },
  questionText: { color: colors.ink, ...typography.body, flex: 1 },
}));
