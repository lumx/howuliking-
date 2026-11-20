import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Button, Card, ErrorText, Header, ScrollScreen } from '@/components/ui';
import { DoneButton } from '@/components/done-button';
import { api, type Person } from '@/api';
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
  useEffect(() => {
    setSender(undefined);
    setError(undefined);
    if (!token || !sessionId || demoMode) return;
    let active = true;
    void api.getFriendLink(String(token), sessionId).then((next) => {
      if (active) setSender(next);
    }).catch(() => {
      if (active) setError('This friend link is no longer available.');
    });
    return () => { active = false; };
  }, [token, sessionId, demoMode]);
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
      setError(cause instanceof Error ? cause.message : 'Could not accept the request. Try again in a moment.');
    } finally {
      setWorking(false);
    }
  }

  function home() {
    router.dismissTo({ pathname: '/(tabs)', params: { view: 'active' } });
  }

  const title = sender ? sender.displayName + ' wants to be friends.' : 'Someone wants to rate moments with you.';
  return (
    <ScrollScreen>
      <Header title="Friend invitation" right={<DoneButton />} />
      <Card>
        <Text accessibilityRole="header" style={styles.title}>{accepted ? 'You’re friends now.' : title}</Text>
        <Text style={styles.copy}>{accepted
          ? 'New invites will appear on Home under Active voting.'
          : 'Accept this request to see each other in the recipient picker.'}</Text>
      </Card>
      <ErrorText>{error}</ErrorText>
      {accepted ? <Button label="Back to Home" onPress={home} /> : (
        <>
          <Button label={working ? 'Accepting…' : 'Accept friend request'} onPress={accept} disabled={working || !token} />
          <Button label="Decline" variant="ghost" onPress={home} disabled={working} />
        </>
      )}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted },
}));
