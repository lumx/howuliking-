import type { PropsWithChildren } from 'react';
import { Redirect, useRouter, type Href } from 'expo-router';
import { Text } from 'react-native';
import type { verifyEmailForDownload } from '@/auth-return';
import type { BannerSection } from '@/design-system/art';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, ErrorState, LoadingState, ScreenHeader, ScrollScreen } from '@/design-system/ui';
import { termsVersion } from '@/api';
import { TermsRecovery } from './terms-consent';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

export function AccountScreen({ children, destination, title, requiresTerms, banner, mainBanner, signInMessage, exitLabel, exitFallback }: PropsWithChildren<{
  destination: '/friends' | `/friends?${string}` |
    '/groups' | '/templates' | '/notifications' | '/edit-profile' | '/settings' | '/settings/blocked' | '/settings/email' | '/settings/email?verify=1' |
    '/settings/analytics' | typeof verifyEmailForDownload;
  title: string;
  banner: BannerSection;
  requiresTerms?: boolean;
  mainBanner?: boolean;
  signInMessage: string;
  exitLabel?: string;
  exitFallback?: Href;
}>) {
  const { demoMode, loading, reloadProfile, sessionError, sessionId, user } = useSession();
  const router = useRouter();
  const styles = useStyles();

  if (!loading && !sessionError) {
    if (requiresTerms && !demoMode && sessionId && user?.username && user.acceptedTermsVersion !== termsVersion) {
      return <ScrollScreen accent={banner} mainAccent={mainBanner}>
        <ScreenHeader mainBanner={mainBanner} banner={banner} title={title}
          back={{ onPress: () => exitScreen(router, exitFallback ?? '/(tabs)/profile') }} />
        <TermsRecovery />
      </ScrollScreen>;
    }
    if (demoMode || (sessionId && user?.username)) return children;
    if (sessionId && user) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: destination } }} />;
  }

  return (
    <ScrollScreen accent={banner} mainAccent={mainBanner}>
      <ScreenHeader mainBanner={mainBanner} banner={banner} title={title}
        back={{ label: exitLabel, onPress: () => exitScreen(router, exitFallback) }} />
      {loading ? <LoadingState message="Loading your account" />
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
