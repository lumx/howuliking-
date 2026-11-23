import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, Stack, useRootNavigationState } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { termsVersion } from '@/api';
import { TermsConsent } from '@/components/terms-consent';
import { randomUUID } from 'expo-crypto';
import { nativeNotificationVisits, type NotificationTap } from '@/push-open';
import { firebasePush } from '@/push-platform';
import { PushSettingsProvider } from '@/push-settings';
import { DataProvider, SessionProvider, useSession } from '@/state';
import { restoreCrashReporting } from '@/crash-reporting';
import { ProductAnalyticsProvider } from '@/product-analytics';
import { DiagnosticsProvider } from '@/diagnostics-settings';
import { RoundUploadProvider } from '@/round-upload';
import { useColors } from '@/theme';

function PushNavigation({ onTap }: { onTap: (tap: NotificationTap) => void }) {
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;

  useEffect(() => {
    if (!firebasePush || !navigationKey) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const open = (notification: { data?: Record<string, unknown>; messageId?: string } | null) => {
      if (!active) return;
      const target = nativeNotificationVisits.open(notification?.data, randomUUID, notification?.messageId);
      if (!target) return;
      if (target.friend) router.navigate('/activity');
      else if (target.destinationId) {
        router.push({ pathname: '/round/[id]', params: { id: target.destinationId,
          ...(target.routeKey && { pushInvite: target.routeKey }) } });
      }
      if (target.context) onTap({ ...target.context, occurredAt: new Date() });
    };
    void import('@react-native-firebase/messaging').then(async ({ getMessaging, onNotificationOpenedApp, getInitialNotification }) => {
      if (!active) return;
      const messaging = getMessaging();
      unsubscribe = onNotificationOpenedApp(messaging, open);
      open(await getInitialNotification(messaging));
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); };
  }, [navigationKey, router, onTap]);

  return null;
}

function AppNavigation({ dark, backgroundColor }: { dark: boolean; backgroundColor: string }) {
  const { accountBoundary, sessionAccountId, user, demoMode } = useSession();
  const [taps, setTaps] = useState<NotificationTap[]>([]);
  const previousAccount = useRef(sessionAccountId);
  useEffect(() => {
    if (previousAccount.current && previousAccount.current !== sessionAccountId) {
      nativeNotificationVisits.clear();
      setTaps([]);
    }
    previousAccount.current = sessionAccountId;
  }, [sessionAccountId]);
  const onTap = useCallback((tap: NotificationTap) => setTaps(current =>
    current.some(other => other.dispatchId === tap.dispatchId) ? current : [...current.slice(-15), tap]), []);
  const consumed = useCallback((tap: NotificationTap) => setTaps(current => current.filter(other => other !== tap)), []);
  const [dismissedTermsFor, setDismissedTermsFor] = useState<number>();
  const showTerms = !demoMode && user?.username && user.acceptedTermsVersion !== termsVersion
    && dismissedTermsFor !== accountBoundary;
  return (
    <>
      <PushNavigation onTap={onTap} />
      <DataProvider key={accountBoundary}>
        <ProductAnalyticsProvider tap={taps[0]} consumed={consumed}>
          <RoundUploadProvider>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor } }} />
            {showTerms ? <TermsConsent onClose={() => setDismissedTermsFor(accountBoundary)} /> : null}
          </RoundUploadProvider>
        </ProductAnalyticsProvider>
      </DataProvider>
    </>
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
          <PushSettingsProvider>
            <DiagnosticsProvider>
              <AppNavigation dark={dark} backgroundColor={colors.canvas} />
            </DiagnosticsProvider>
          </PushSettingsProvider>
        </SessionProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
