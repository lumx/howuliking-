import { useEffect, useState } from 'react';
import { useRouter, Stack, useRootNavigationState } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { termsVersion } from '@/api';
import { TermsConsent } from '@/components/terms-consent';
import { pushEnabled, refreshPushDevice, registerDeviceToken } from '@/push';
import { DataProvider, SessionProvider, useSession } from '@/state';
import { restoreCrashReporting } from '@/crash-reporting';
import { DiagnosticsProvider } from '@/diagnostics-settings';
import { RoundUploadProvider } from '@/round-upload';
import { useColors } from '@/theme';

function PushNavigation() {
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const { sessionId, user } = useSession();

  useEffect(() => {
    if (!pushEnabled || !navigationKey) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const open = (notification: { data?: Record<string, unknown> } | null) => {
      if (!active) return;
      const { kind, entityId } = notification?.data ?? {};
      if (kind === 'FRIEND_REQUEST' || kind === 'FRIEND_ACCEPTED') {
        router.navigate('/activity');
      } else if ((kind === 'ROUND_INVITE' || kind === 'FIRST_BALLOT' || kind === 'ROUND_CLOSED')
        && typeof entityId === 'string'
        && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entityId)) {
        router.push({ pathname: '/r/[id]', params: { id: entityId } });
      }
    };
    void import('@react-native-firebase/messaging').then(async ({ getMessaging, onNotificationOpenedApp, getInitialNotification }) => {
      if (!active) return;
      const messaging = getMessaging();
      unsubscribe = onNotificationOpenedApp(messaging, open);
      open(await getInitialNotification(messaging));
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); };
  }, [navigationKey, router]);

  useEffect(() => {
    if (!pushEnabled || !sessionId || !user?.username) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void import('@react-native-firebase/messaging').then(async ({ getMessaging, onTokenRefresh }) => {
      if (!active) return;
      unsubscribe = onTokenRefresh(getMessaging(), (fcmToken) => {
        if (active) void registerDeviceToken(sessionId, fcmToken).catch(() => {});
      });
      await refreshPushDevice(sessionId);
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); };
  }, [sessionId, user?.username]);
  return null;
}

function AppNavigation({ dark, backgroundColor }: { dark: boolean; backgroundColor: string }) {
  const { accountBoundary, user, demoMode } = useSession();
  const [dismissedTermsFor, setDismissedTermsFor] = useState<number>();
  const showTerms = !demoMode && user?.username && user.acceptedTermsVersion !== termsVersion
    && dismissedTermsFor !== accountBoundary;
  return (
    <DataProvider key={accountBoundary}>
      <RoundUploadProvider>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor } }} />
        {showTerms ? <TermsConsent onClose={() => setDismissedTermsFor(accountBoundary)} /> : null}
      </RoundUploadProvider>
    </DataProvider>
  );
}

export default function RootLayout() {
  useEffect(() => { void restoreCrashReporting().catch(() => {}); }, []);
  const dark = useColorScheme() === 'dark';
  const colors = useColors();
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      background: colors.canvas,
      card: colors.paper,
      border: colors.line,
      text: colors.ink,
      primary: colors.action,
    },
  };

  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemeProvider value={theme}>
        <SessionProvider>
          <DiagnosticsProvider>
            <AppNavigation dark={dark} backgroundColor={colors.canvas} />
          </DiagnosticsProvider>
          <PushNavigation />
        </SessionProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
