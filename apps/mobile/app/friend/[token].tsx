import { useCallback, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Button, ErrorState, Header, Notice, ScrollScreen } from '@/components/ui';
import { ProfileAvatar } from '@/components/profile-avatar';
import { DoneButton } from '@/components/done-button';
import { api, type Person } from '@/api';
import { describeApiError } from '@/api-errors';
import { themedStyles, spacing, typography } from '@/theme';
import { useSession } from '@/state';

export default function FriendLink() {
  const router = useRouter();
  const styles = useStyles();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { sessionId, demoMode, user } = useSession();
  const [sender, setSender] = useState<Person>();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState<'missing' | 'retry'>();
  const [retry, setRetry] = useState(0);
  const version = useRef(0);
  useFocusEffect(useCallback(() => {
    let request: AbortController | undefined;
    setAccepted(false);
    function refresh(foreground: boolean) {
      version.current++;
      request?.abort();
      setSender(undefined);
      setError(undefined);
      setLoadError(undefined);
      setWorking(false);
      if (!foreground || !token || !sessionId || demoMode) return;
      const controller = new AbortController();
      request = controller;
      void api.getFriendLink(token, sessionId, controller.signal).then(next => {
        if (!controller.signal.aborted) setSender(next);
      }).catch(async cause => {
        const { status } = await describeApiError(cause, '');
        if (!controller.signal.aborted) {
          setAccepted(false);
          setLoadError(status && [403, 404, 410].includes(status) ? 'missing' : 'retry');
        }
      });
    }
    refresh(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const listener = AppState.addEventListener('change', state => refresh(state === 'active'));
    return () => {
      version.current++;
      request?.abort();
      listener.remove();
      setSender(undefined);
    };
  }, [token, sessionId, demoMode, retry]));
  async function accept() {
    if (!token || working) return;
    if (demoMode) {
      setAccepted(true);
      return;
    }
    if (!sessionId || !user) {
      router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/f/' + token } });
      return;
    }
    const started = version.current;
    setWorking(true);
    setError(undefined);
    try {
      await api.acceptFriendLink(token, sessionId);
      if (started === version.current) setAccepted(true);
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not accept the request. Try again.');
      if (started !== version.current) return;
      if (failure.status && [401, 403, 404, 410].includes(failure.status)) {
        setSender(undefined);
        setLoadError(failure.status === 401 ? 'retry' : 'missing');
      } else {
        setError(failure.message);
      }
    } finally {
      if (started === version.current) setWorking(false);
    }
  }

  function home() {
    router.dismissTo('/(tabs)');
  }

  const unavailable = !token || loadError === 'missing';
  const loading = Boolean(sessionId && !demoMode && !sender && !loadError);
  return (
    <ScrollScreen>
      <Header title="Friend invitation" right={<DoneButton />} />
      {accepted ? <>
        <Text accessibilityRole="header" style={styles.title}>You’re friends now.</Text>
        <Text style={styles.copy}>New invites appear under To vote on Home.</Text>
        <Button label="Back to Home" onPress={home} />
      </> : unavailable ? <ErrorState message="This friend link is no longer available."
        action={{ label: 'Back to Home', onPress: home }} />
        : loadError === 'retry' ? <ErrorState message="Couldn’t load this friend link."
          action={{ label: 'Try again', onPress: () => setRetry((value) => value + 1) }} />
        : loading ? <Text style={styles.copy}>Loading invitation…</Text> : (
        <>
          {sender ? <View style={styles.sender}>
            <ProfileAvatar label={sender.displayName} assetId={sender.avatarId} sessionId={sessionId} size={56} />
            <View style={styles.identity}>
              <Text accessibilityRole="header" style={styles.title}>{sender.displayName}</Text>
              <Text style={styles.handle}>@{sender.username}</Text>
            </View>
          </View> : <Text style={styles.title}>Someone sent you a friend link.</Text>}
          <Text style={styles.copy}>You can invite each other to rate things once you’re friends.</Text>
          <Notice message={error ?? ''} />
          <Button label={working ? 'Accepting…' : 'Accept friend request'} onPress={accept} disabled={working || !token} />
          <Button label="Not now" variant="ghost" onPress={home} disabled={working} />
        </>
      )}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  sender: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginVertical: spacing.md },
  identity: { flex: 1 },
  handle: { ...typography.caption, color: colors.muted },
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.sm },
}));
