import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, Stack, useRootNavigationState } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { AppState, Linking, Platform, StyleSheet, useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createApiConfiguration, isApiSessionCurrent, termsVersion } from '@/api';
import { VotingApi } from '@howuliking/api-client';
import { TermsConsent } from '@/features/account/terms-consent';
import { AppDialog } from '@/design-system/ui';
import { randomUUID } from 'expo-crypto';
import { nativeNotificationVisits, type NotificationTap } from '@/push-open';
import { firebasePush } from '@/push-platform';
import { PushSettingsProvider, usePushSettings } from '@/push-settings';
import { foregroundPush } from '@/foreground-notifications';
import { playHaptic } from '@/haptics';
import { celebrateRound, localRoundCelebrations } from '@/local-round-celebrations';
import { confirmRoundCompletion } from '@/features/voting/round-celebration';
import { DataProvider, SessionProvider, useSession } from '@/state';
import { restoreCrashReporting } from '@/crash-reporting';
import { cleanInterruptedDataExports } from '@/data-export-cache';
import { ProductAnalyticsProvider } from '@/product-analytics';
import { DiagnosticsProvider } from '@/diagnostics-settings';
import { clearPicker, hasExplicitLaunchPath, interruptedPicker, recoveredPhoto } from '@/picker-recovery';
import { RoundUploadProvider } from '@/round-upload';
import { addNetworkStateListener } from 'expo-network';
import { loadPhoneLibrary, syncReceipt } from '@/features/templates/phone-templates';
import { useColors } from '@/design-system/tokens';
import { ActivityReadProvider } from '@/activity-read';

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
      if (target.friend) {
        router.navigate({ pathname: '/activity', params: { readNotificationId: target.activityId } });
      }
      else if (target.moderation && target.destinationId) {
        router.push({ pathname: '/moderation-decisions', params: { id: target.destinationId, readNotificationId: target.activityId } });
      }
      else if (target.destinationId) {
        router.push({ pathname: '/round/[id]', params: { id: target.destinationId,
          readNotificationId: target.activityId,
          source: 'notification',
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

function ForegroundPush() {
  const { sessionId, user } = useSession();
  const accountId = user?.username ? user.id : undefined;
  const { state } = usePushSettings();
  const phone = useRef(state);
  useEffect(() => { phone.current = state; }, [state]);

  useEffect(() => {
    if (!firebasePush || !sessionId || !accountId) return;
    let active = true;
    let activation = 0;
    let unsubscribe: (() => void) | undefined;
    const appState = AppState.addEventListener('change', state => { if (state !== 'active') activation++; });
    const voting = new VotingApi(createApiConfiguration({ sessionId }));
    const current = () => active && AppState.currentState === 'active' && isApiSessionCurrent(sessionId);
    void import('@react-native-firebase/messaging').then(({ getMessaging, onMessage }) => {
      if (!active) return;
      unsubscribe = onMessage(getMessaging(), async notification => {
        if (!current()) return;
        const received = activation;
        const stillCurrent = () => current() && activation === received && phone.current === 'on';
        const alert = await foregroundPush.receive(sessionId, notification.data, {
          alreadyCelebrated: roundId => localRoundCelebrations.celebratedFirstBallot(accountId, roundId),
          allVotesIn: async id => {
            const summary = await confirmRoundCompletion(() => voting.getRoundResults({ id, compactOwnBallot: true }), stillCurrent);
            if (summary) await celebrateRound(accountId, id, summary.votedCount === 1, stillCurrent);
          },
        });
        if (alert && stillCurrent()) playHaptic('notification');
      });
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); appState.remove(); };
  }, [sessionId, accountId]);

  return null;
}

function AppNavigation({ dark, backgroundColor }: { dark: boolean; backgroundColor: string }) {
  const { accountBoundary, sessionAccountId, sessionId, user, demoMode, signOutUnconfirmed, signOutRetryInMemory, dismissSignOutWarning } = useSession();
  const [taps, setTaps] = useState<NotificationTap[]>([]);
  const previousAccount = useRef(sessionAccountId);
  const explicitLaunch = useRef<Promise<boolean>>(undefined);
  const resumedPicker = useRef<string>(undefined);
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const profileComplete = Boolean(user?.username);
  useEffect(() => {
    if (!sessionId || !sessionAccountId || user?.id !== sessionAccountId || demoMode) return;
    const owner = sessionAccountId;
    const session = sessionId;
    const request = new AbortController();
    let running = false;
    async function sync() {
      if (running || request.signal.aborted) return;
      running = true;
      try {
        const library = await loadPhoneLibrary(owner, request.signal);
        for (const item of library?.items ?? []) {
          if (request.signal.aborted || !isApiSessionCurrent(session)) break;
          if (item.pendingReceipt) await syncReceipt(owner, session, item).catch(() => {});
        }
      } catch { /* Pending receipts are retried on reconnect and foreground. */ }
      finally { running = false; }
    }
    void sync();
    const network = addNetworkStateListener(state => { if (state.isConnected) void sync(); });
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });
    return () => { request.abort(); network.remove(); foreground.remove(); };
  }, [sessionId, sessionAccountId, user?.id, demoMode]);
  useEffect(() => {
    if (Platform.OS !== 'android' || !navigationKey || !sessionAccountId || !sessionId || user?.id !== sessionAccountId) return;
    const owner = sessionAccountId;
    const session = sessionId;
    let current = true;
    async function resume() {
      explicitLaunch.current ??= Linking.getInitialURL().then(hasExplicitLaunchPath);
      const explicit = await explicitLaunch.current;
      if (!current) return;
      const intent = await interruptedPicker();
      if (!intent || !current || intent.id === resumedPicker.current) return;
      const setup = intent.screen === '/(auth)/profile-setup';
      if (explicit || intent.owner !== owner || setup === profileComplete) {
        await clearPicker(intent.id);
        return;
      }
      const redirect = setup ? (await recoveredPhoto(intent.id, owner, '/(auth)/profile-setup'))?.profile?.redirect : undefined;
      if (!current || !isApiSessionCurrent(session)) return;
      resumedPicker.current = intent.id;
      router.replace({ pathname: intent.screen, params: { resumePicker: intent.id, redirect, templateId: intent.templateId } });
    }
    void resume().catch(() => {});
    return () => { current = false; };
  }, [navigationKey, sessionAccountId, sessionId, user?.id, profileComplete, router]);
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
      <ForegroundPush />
      <DataProvider key={accountBoundary}>
        <ProductAnalyticsProvider tap={taps[0]} consumed={consumed}>
          <RoundUploadProvider>
            <ActivityReadProvider>
              <StatusBar style={dark ? 'light' : 'dark'} />
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor } }} />
              {showTerms ? <TermsConsent global onClose={() => setDismissedTermsFor(accountBoundary)} /> : null}
            </ActivityReadProvider>
          </RoundUploadProvider>
        </ProductAnalyticsProvider>
      </DataProvider>
      {signOutUnconfirmed && <AppDialog title={sessionId ? "Previous sign-out incomplete" : "Signed out on this device"}
        message={signOutRetryInMemory
          ? "Your previous session may still be active. This device couldn’t save the retry. Sign in again with the same account before closing the app, or contact support."
          : "We couldn’t confirm that your previous session ended on the server. Sign in again with the same account to retry. If this keeps happening, contact support."}
        closeLabel="Done" onClose={dismissSignOutWarning} />}
    </>
  );
}

const Gallery = __DEV__ && process.env.EXPO_PUBLIC_COMPONENT_GALLERY === 'true'
  && Constants.expoConfig?.extra?.profile === 'local'
  ? lazy(() => import('../dev/component-gallery'))
  : null;

export default function RootLayout() {
  if (Gallery) {
    return <GestureHandlerRootView style={styles.root}>
      <Suspense fallback={null}><Gallery /></Suspense>
    </GestureHandlerRootView>;
  }
  return <AppRoot />;
}

function AppRoot() {
  useEffect(cleanInterruptedDataExports, []);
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
