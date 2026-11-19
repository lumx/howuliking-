import { useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Screen } from '@/components/ui';
import { api, Person } from '@/api';
import { themedStyles, spacing, typography } from '@/theme';
import { useSession } from '@/state';

export default function FriendLink() {
  const styles = useStyles();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { sessionId, demoMode, user } = useSession();
  const [sender, setSender] = useState<Person>();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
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
    if (demoMode) { setAccepted(true); Alert.alert('Accepted', 'You can now send and receive rounds.'); return; }
    if (!sessionId || !user) { router.push({ pathname: '/(auth)/sign-in', params: { redirect: `/f/${String(token)}` } }); return; }
    try { await api.acceptFriendLink(String(token), sessionId); setAccepted(true); } catch (cause) { Alert.alert('Could not accept link', cause instanceof Error ? cause.message : 'Try again in a moment.'); }
  }
  return <Screen style={styles.screen}><Text style={styles.logo}>how u liking?</Text><Text style={styles.kicker}>FRIEND LINK</Text><Text style={styles.title}>{accepted ? 'You’re friends now.' : sender ? `${sender.displayName} wants to be friends.` : 'Someone wants to rate moments with you.'}</Text><Text style={styles.copy}>{accepted ? 'Head back to Activity when they send your first round.' : 'Accept this request to see each other in the recipient picker.'}</Text>{error ? <Text style={styles.error}>{error}</Text> : null}<Card><Text style={styles.sender}>Friend invitation</Text><Text style={styles.token}>#{String(token).slice(0, 8)}</Text></Card>{accepted ? <Button label="Go to Activity" onPress={() => router.replace('/(tabs)/activity')} /> : <><Button label="Accept friend request" onPress={accept} /><Button label="Decline" variant="ghost" onPress={() => router.replace('/(tabs)')} /></>}</Screen>;
}

const useStyles = themedStyles((colors) => ({ screen: { justifyContent: 'center' }, logo: { color: colors.ink, ...typography.heading, fontSize: 24, marginBottom: spacing.xl }, kicker: { ...typography.caption, color: colors.coral, letterSpacing: 1.5 }, title: { color: colors.ink, ...typography.heading, fontSize: 28, marginTop: spacing.sm }, copy: { ...typography.body, color: colors.muted, marginVertical: spacing.md }, sender: { color: colors.ink, ...typography.body, fontWeight: '800' }, token: { ...typography.caption, color: colors.muted, marginTop: 4 }, error: { ...typography.caption, color: colors.danger, marginBottom: spacing.sm } }));
