import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { Redirect, useRouter, useLocalSearchParams } from 'expo-router';
import { Button, ErrorState, Header, Notice, ScrollScreen } from '@/design-system/ui';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { GalleryBack, IdentityPoster } from '@/design-system/art';
import { exitScreen } from '@/features/navigation/done-button';
import { api, isApiSessionCurrent, type Person } from '@/api';
import { describeApiError } from '@/api-errors';
import { themedStyles, spacing, typography, useColors } from '@/design-system/tokens';
import { demoPeople } from '@/demo-data';
import { useSession } from '@/state';
import { useFocusedReload } from '@/use-focused-reload';

export default function FriendLink() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { sessionId, demoMode, user, loading, sessionError, reloadProfile } = useSession();
  const home = () => router.dismissTo('/(tabs)');
  const signedOut = !loading && !sessionError && !demoMode && (!sessionId || !user);
  if (token && !loading && !sessionError && !demoMode && sessionId && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: `/f/${token}` } }} />;
  }

  const banner = token && signedOut ? undefined : 'friends';
  return <ScrollScreen accent={banner}>
    <GalleryBack onPress={() => exitScreen(router)} />
    {token && signedOut && <IdentityPoster />}
    {!token || loading || sessionError || signedOut ? <Header banner={banner} title="Friend invitation" /> : null}
    {!token ? <ErrorState message="This friend link is no longer available."
      action={{ label: 'Back to Home', onPress: home }} />
      : loading ? <ActivityIndicator accessibilityLabel="Loading your account" color={colors.action} />
      : sessionError ? <ErrorState message="Couldn’t load your account. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => { void reloadProfile(); } }} />
      : signedOut ? <>
        <Text style={styles.copy}>Sign in to open this friend invitation.</Text>
        <Button label="Continue with email" onPress={() => router.push({ pathname: '/(auth)/sign-in', params: { redirect: `/f/${token}` } })} />
      </> : <Invitation key={JSON.stringify([sessionId, user?.id, token, demoMode])}
        token={token} sessionId={sessionId} viewer={user?.id} demoMode={demoMode} onHome={home} />}
  </ScrollScreen>;
}

function Invitation({ token, sessionId, viewer, demoMode, onHome }: {
  token: string; sessionId?: string; viewer?: string; demoMode: boolean; onHome: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [sender, setSender] = useState<Person>();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState<'missing' | 'retry'>();
  const activeRead = useRef<AbortController>(undefined);
  const accepting = useRef(false);
  const retry = useFocusedReload(useCallback(() => {
    function refresh(foreground: boolean) {
      activeRead.current?.abort();
      activeRead.current = undefined;
      setSender(undefined);
      setError(undefined);
      setLoadError(undefined);
      setWorking(false);
      accepting.current = false;
      if (!foreground) return;
      if (demoMode) {
        if (token === 'demo') setSender(demoPeople[0]);
        else setLoadError('missing');
        return;
      }
      if (!sessionId) return;
      const controller = new AbortController();
      activeRead.current = controller;
      const current = () => !controller.signal.aborted && isApiSessionCurrent(sessionId);
      void api.getFriendLink(token, sessionId, controller.signal).then(next => {
        if (current()) setSender(next);
      }).catch(async cause => {
        const failure = await describeApiError(cause, '');
        if (!current()) return;
        setAccepted(false);
        if (failure.code === 'PROFILE_REQUIRED') {
          router.replace({ pathname: '/(auth)/profile-setup', params: { redirect: `/f/${token}` } });
        } else {
          setLoadError(failure.status && [403, 404, 410].includes(failure.status) ? 'missing' : 'retry');
        }
      });
    }
    refresh(AppState.currentState === 'active' || AppState.currentState === null);
    const listener = AppState.addEventListener('change', state => refresh(state === 'active'));
    return () => {
      activeRead.current?.abort();
      listener.remove();
      setSender(undefined);
    };
  }, [token, sessionId, demoMode, router]));

  async function accept() {
    if (demoMode) {
      setAccepted(true);
      return;
    }
    const read = activeRead.current;
    if (!sessionId || !read || !sender || sender.id === viewer || accepting.current) return;
    const current = () => !read.signal.aborted && isApiSessionCurrent(sessionId);
    if (!current()) return;
    accepting.current = true;
    setWorking(true);
    setError(undefined);
    try {
      await api.acceptFriendLink(token, sessionId);
      if (current()) setAccepted(true);
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not accept the request. Try again.');
      if (!current()) return;
      if (failure.code === 'PROFILE_REQUIRED') {
        router.replace({ pathname: '/(auth)/profile-setup', params: { redirect: `/f/${token}` } });
      } else if (failure.status && [401, 403, 404, 410].includes(failure.status)) {
        setSender(undefined);
        setLoadError(failure.status === 401 ? 'retry' : 'missing');
      } else {
        setError(failure.message);
      }
    } finally {
      if (current()) {
        accepting.current = false;
        setWorking(false);
      }
    }
  }

  const loading = !demoMode && !sender && !loadError;
  const ownLink = Boolean(sender && sender.id === viewer);
  const senderIdentity = sender && <View style={styles.sender}>
    <ProfileAvatar label={sender.displayName} assetId={sender.avatarId} sessionId={sessionId} size={56} />
    <View style={styles.identity}>
      <Text accessibilityRole="header" style={styles.title}>{sender.displayName}</Text>
      <Text style={styles.handle}>@{sender.username}</Text>
    </View>
  </View>;
  return <>
      <Header banner="friends" title="Friend invitation" />
      {accepted ? <>
        <Text accessibilityLiveRegion="polite" style={styles.copy}>
          {sender ? `Added ${sender.displayName} to your friends.` : 'Added to your friends.'}
        </Text>
        {senderIdentity}
        <Button label="View friends" onPress={() => router.dismissTo('/friends')} />
        <Button label="Back to Home" variant="secondary" onPress={onHome} />
      </> : loadError === 'missing' ? <ErrorState message="This friend link is no longer available."
        action={{ label: 'Back to Home', onPress: onHome }} />
        : loadError === 'retry' ? <ErrorState message="Couldn’t load this friend link."
          action={{ label: 'Try again', onPress: retry }} />
        : loading ? <ActivityIndicator accessibilityLabel="Loading invitation" color={colors.action} /> : (
        <>
          {senderIdentity ?? <Text style={styles.title}>Someone sent you a friend link.</Text>}
          {ownLink ? <>
            <Text style={styles.copy}>Share this link with another person.</Text>
            <Button label="Back to Home" onPress={onHome} />
          </> : <>
            <Text style={styles.copy}>You can invite each other to rate things once you’re friends.</Text>
            <Notice message={error ?? ''} />
            <Button label="Accept friend request" onPress={accept} busy={working} />
            <Button label="Not now" variant="secondary" onPress={onHome} disabled={working} />
          </>}
        </>
      )}
  </>;
}

const useStyles = themedStyles((colors) => ({
  sender: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginVertical: spacing.md },
  identity: { flex: 1 },
  handle: { ...typography.caption, color: colors.muted },
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  copy: { ...typography.body, color: colors.muted, marginBottom: spacing.sm },
}));
