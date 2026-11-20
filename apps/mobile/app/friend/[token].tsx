import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Button, ErrorState, Header, Notice, ScrollScreen } from '@/components/ui';
import { DoneButton } from '@/components/done-button';
import { api, type Person } from '@/api';
import { describeApiError } from '@/api-errors';
import { themedStyles, spacing, typography } from '@/theme';
import { useData, useSession } from '@/state';

export default function FriendLink() {
  const router = useRouter();
  const styles = useStyles();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { sessionId, demoMode, user } = useSession();
  const { refresh } = useData();
  const [sender, setSender] = useState<Person>();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState<'missing' | 'retry'>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setSender(undefined);
    setError(undefined);
    setLoadError(undefined);
    if (!token || !sessionId || demoMode) return;
    let active = true;
    void api.getFriendLink(String(token), sessionId).then((next) => {
      if (active) setSender(next);
    }).catch(async (cause) => {
      const { status } = await describeApiError(cause, '');
      if (active) setLoadError(status && [403, 404, 410].includes(status) ? 'missing' : 'retry');
    });
    return () => { active = false; };
  }, [token, sessionId, demoMode, retry]);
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
    setWorking(true);
    setError(undefined);
    try {
      await api.acceptFriendLink(token, sessionId);
      await refresh();
      setAccepted(true);
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not accept the request. Try again.');
      if (failure.status && [401, 403, 404, 410].includes(failure.status)) {
        setSender(undefined);
        setLoadError(failure.status === 401 ? 'retry' : 'missing');
      } else {
        setError(failure.message);
      }
    } finally {
      setWorking(false);
    }
  }

  function home() {
    router.dismissTo('/(tabs)');
  }

  const title = sender ? sender.displayName + ' wants to be friends.' : 'Someone sent you a friend link.';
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
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Text style={styles.copy}>You can invite each other to rate things once you’re friends.</Text>
          <Notice message={error ?? ''} />
          <Button label={working ? 'Accepting…' : 'Accept friend request'} onPress={accept} disabled={working || !token} />
          <Button label="Decline" variant="ghost" onPress={home} disabled={working} />
        </>
      )}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.sm },
}));
