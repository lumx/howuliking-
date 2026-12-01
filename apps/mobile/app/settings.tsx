import { useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { Linking, Text } from 'react-native';
import { apiBaseUrl, termsVersion } from '@/api';
import { AccountScreen } from '@/components/account-screen';
import { GalleryBack } from '@/components/gallery-art';
import { ActionRow } from '@/components/action-row';
import { TermsConsent } from '@/components/terms-consent';
import { Button, FieldError, Header, Notice, ScrollScreen } from '@/components/ui';
import { crashReportingAvailable } from '@/crash-reporting';
import { useProductAnalytics } from '@/product-analytics';
import { useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';

export default function Settings() {
  return (
    <AccountScreen destination="/settings" title="Settings and privacy" signInMessage="Sign in to manage your account."
      exitLabel="Back" exitFallback="/(tabs)/profile">
      <SettingsContent />
    </AccountScreen>
  );
}

function SettingsContent() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useSettingsStyles();
  const session = useSession();
  const analytics = useProductAnalytics();
  const { busy, error: signOutError, perform } = useSettingsAction();
  const [verificationError, setVerificationError] = useState<string>();
  const [supportError, setSupportError] = useState<string>();
  const { emailStatus } = useLocalSearchParams<{ emailStatus?: string }>();
  const [showTerms, setShowTerms] = useState(false);
  const appDiagnosticsAvailable = !session.demoMode && Boolean(session.sessionId);
  const emailNotice = emailStatus === 'verified' ? 'Email verified.' : emailStatus === 'changed' ? 'Email changed.' : '';

  function open(href: Href) {
    if (emailStatus) navigation.dispatch(CommonActions.setParams({ emailStatus: undefined }));
    router.push(href);
  }

  function verifyCurrentEmail(address: string) {
    void perform(async () => {
      setVerificationError(undefined);
      await session.resendEmailVerification(address);
      if (navigation.isFocused()) open({ pathname: '/settings/email', params: { verify: '1', sent: '1' } });
    }, setVerificationError);
  }

  function openSupportPage(path: '/support' | '/privacy' | '/terms') {
    void perform(async () => {
      setSupportError(undefined);
      await Linking.openURL(apiBaseUrl + path);
    }, setSupportError);
  }

  return (
    <ScrollScreen>
      <GalleryBack onPress={() => router.dismissTo('/(tabs)/profile')} />
      <Header title="Settings and privacy" />
      {session.email ? <Text selectable accessibilityLabel={`Signed in as ${session.email}`} style={styles.detail}>{session.email}</Text> : null}
      <Notice message={emailNotice} tone="success" />
      <Text accessibilityRole="header" style={styles.section}>Account</Text>
      <ActionRow icon="person-outline" label="Edit profile" onPress={() => open('/edit-profile')} />
      {session.email && session.needsEmailVerification
        ? <ActionRow icon="mail-outline" label="Verify current email" disabled={busy}
          onPress={() => verifyCurrentEmail(session.email!)} /> : null}
      {verificationError && <FieldError message={verificationError} />}
      {session.email ? <ActionRow icon="mail-outline" label="Change email" onPress={() => open('/settings/email')} /> : null}
      <ActionRow icon="notifications-outline" label="Notification settings" onPress={() => open('/notifications')} />
      <Text accessibilityRole="header" style={styles.section}>Privacy</Text>
      <ActionRow icon="ban-outline" label="Blocked accounts" onPress={() => open('/settings/blocked')} />
      {appDiagnosticsAvailable || crashReportingAvailable
        ? <ActionRow icon="pulse-outline" label="Diagnostic sharing" onPress={() => open('/settings/diagnostics')} /> : null}
      {(analytics.choice?.available || analytics.choice?.enabled || analytics.pending || analytics.error) &&
        <ActionRow icon="bar-chart-outline" label="Product analytics" onPress={() => open('/settings/analytics')} />}
      <Text accessibilityRole="header" style={styles.section}>Support</Text>
      <ActionRow label="Help and support" disabled={busy} onPress={() => openSupportPage('/support')} />
      <ActionRow label="Privacy" disabled={busy} onPress={() => openSupportPage('/privacy')} />
      <ActionRow label="Terms of Use" disabled={busy} onPress={() => {
        if (session.demoMode || session.user?.acceptedTermsVersion === termsVersion) {
          openSupportPage('/terms');
        } else {
          setShowTerms(true);
        }
      }} />
      {showTerms ? <TermsConsent onClose={() => setShowTerms(false)} /> : null}
      {supportError && <Notice message={supportError} />}
      <Button label="Sign out" variant="ghost" disabled={busy} onPress={() => { void perform(async () => {
        await session.signOut();
        if (navigation.isFocused()) router.replace('/(auth)/sign-in');
      }); }} />
      {signOutError && <FieldError message={signOutError} />}
      <Button label="Delete account" variant="danger" disabled={busy} onPress={() => open('/settings/delete')} />
    </ScrollScreen>
  );
}
