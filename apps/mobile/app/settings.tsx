import { useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { Linking, Text } from 'react-native';
import { apiBaseUrl, termsVersion } from '@/api';
import { ActionRow } from '@/components/action-row';
import { TermsConsent } from '@/components/terms-consent';
import { Button, Card, Header, Notice, ScrollScreen } from '@/components/ui';
import { crashReportingAvailable } from '@/crash-reporting';
import { productNotice, useProductAnalytics } from '@/product-analytics';
import { useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';

export default function Settings() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useSettingsStyles();
  const session = useSession();
  const analytics = useProductAnalytics();
  const { busy, error, perform } = useSettingsAction();
  const { emailStatus } = useLocalSearchParams<{ emailStatus?: string }>();
  const [showTerms, setShowTerms] = useState(false);
  const appDiagnosticsAvailable = !session.demoMode && Boolean(session.sessionId);
  const emailNotice = emailStatus === 'verified' ? 'Email verified.' : emailStatus === 'changed' ? 'Email changed.' : '';

  function open(href: Href) {
    if (emailStatus) router.setParams({ emailStatus: undefined });
    router.push(href);
  }

  function verifyCurrentEmail(address: string) {
    void perform(async () => {
      await session.resendEmailVerification(address);
      if (navigation.isFocused()) open({ pathname: '/settings/email', params: { verify: '1' } });
    });
  }

  return (
    <ScrollScreen>
      <Header title="Settings and privacy" right={<Button label="Done" variant="ghost"
        onPress={() => router.dismissTo('/(tabs)/profile')} />} />
      {session.email ? <Text selectable accessibilityLabel={`Signed in as ${session.email}`} style={styles.detail}>{session.email}</Text> : null}
      <Notice message={emailNotice} tone="success" />
      <ActionRow label="Edit profile" onPress={() => open('/edit-profile')} />
      {session.email && session.needsEmailVerification
        ? <ActionRow label="Verify current email" disabled={busy} onPress={() => verifyCurrentEmail(session.email!)} /> : null}
      {session.email ? <ActionRow label="Change email" onPress={() => open('/settings/email')} /> : null}
      <ActionRow label="Notification settings" onPress={() => open('/notifications')} />
      <ActionRow label="Blocked accounts" onPress={() => open('/settings/blocked')} />
      <ActionRow label="Help and support"
        onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/support`)); }} />
      {(analytics.choice?.available || analytics.choice?.enabled || analytics.pending) && <Card>
        <Text style={styles.name}>Product analytics</Text>
        <Text style={styles.detail}>{productNotice}</Text>
        <Text style={styles.detail}>{analytics.pending ? 'Waiting to confirm withdrawal.' : analytics.choice?.enabled ? 'On for this account.' : 'Off for this account.'}</Text>
        {analytics.pending ? <Button label="Retry withdrawal" onPress={analytics.refresh} /> :
          <Button label={analytics.choice?.enabled ? 'Turn off and erase analytics' : 'Allow analytics'}
            disabled={analytics.busy} onPress={() => analytics.decide(!analytics.choice?.enabled)} />}
      </Card>}
      {analytics.error && <Notice message={analytics.error} action={{ label: 'Retry', onPress: analytics.refresh }} />}
      {appDiagnosticsAvailable || crashReportingAvailable
        ? <ActionRow label="Diagnostic sharing" onPress={() => open('/settings/diagnostics')} /> : null}
      <ActionRow label="Privacy"
        onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/privacy`)); }} />
      <ActionRow label="Terms of Use" onPress={() => {
        if (session.demoMode || session.user?.acceptedTermsVersion === termsVersion) {
          void perform(() => Linking.openURL(`${apiBaseUrl}/terms`));
        } else {
          setShowTerms(true);
        }
      }} />
      {showTerms ? <TermsConsent onClose={() => setShowTerms(false)} /> : null}
      <Notice message={error ?? ''} />
      <Button label="Sign out" variant="ghost" disabled={busy} onPress={() => { void perform(async () => {
        await session.signOut();
        router.replace('/(auth)/sign-in');
      }); }} />
      <Button label="Delete account" variant="danger" onPress={() => open('/settings/delete')} />
    </ScrollScreen>
  );
}
