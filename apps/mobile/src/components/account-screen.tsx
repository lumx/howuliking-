import type { PropsWithChildren } from 'react';
import { Redirect, useRouter, type Href } from 'expo-router';
import { ActivityIndicator, Text } from 'react-native';
import type { BannerSection } from '@/components/gallery-art';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorState, Header, ScrollScreen } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export function AccountScreen({ children, destination, title, banner, mainBanner, signInMessage, exitLabel, exitFallback }: PropsWithChildren<{
  destination: '/friends' | '/friends?view=add' | '/friends?view=requests' | `/friends?view=requests&requestId=${string}` |
    '/groups' | '/templates' | '/notifications' | '/edit-profile' | '/settings' | '/settings/blocked' | '/settings/email' | '/settings/email?verify=1' |
    '/settings/analytics';
  title: string;
  banner: BannerSection;
  mainBanner?: boolean;
  signInMessage: string;
  exitLabel?: string;
  exitFallback?: Href;
}>) {
  const { demoMode, loading, reloadProfile, sessionError, sessionId, user } = useSession();
  const router = useRouter();
  const colors = useColors();
  const styles = useStyles();

  if (!loading && !sessionError) {
    if (demoMode || (sessionId && user?.username)) return children;
    if (sessionId && user) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: destination } }} />;
  }

  return (
    <ScrollScreen accent={banner} mainAccent={mainBanner}>
      <Header mainBanner={mainBanner} banner={banner} title={title} right={<DoneButton label={exitLabel} fallback={exitFallback} />} />
      {loading ? <ActivityIndicator color={colors.action} accessibilityLabel="Loading your account" />
        : sessionError ? <ErrorState message="Couldn’t load your account. Check your connection and try again."
          action={{ label: 'Try again', onPress: () => { void reloadProfile(); } }} />
        : <>
          <Text style={styles.message}>{signInMessage}</Text>
          <Button label="Sign in" onPress={() => router.replace({ pathname: '/(auth)/sign-in', params: { redirect: destination } })} />
        </>}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  message: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
}));
