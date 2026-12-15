import { isReviewAddress } from '@/store-review';
import { useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { apiBaseUrl, termsVersion } from '@/api';
import { AccountScreen } from '@/features/account/account-screen';
import { ActionFooter, ActionRow, Button, Divider, Notice, RowGroup, ScreenHeader, ScrollScreen } from '@/design-system/ui';
import { TermsConsent } from '@/features/account/terms-consent';
import { crashReportingAvailable } from '@/crash-reporting';
import { hapticSettingsAvailable } from '@/haptics';
import { useProductAnalytics } from '@/product-analytics';
import { useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { spacing } from '@/design-system/tokens';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function Settings() {
  return (
    <AccountScreen mainBanner banner="settings" destination="/settings" title="Settings and privacy" signInMessage="Sign in to manage your account."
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
  const verification = useSettingsAction();
  const signOut = useSettingsAction();
  const supportLink = useSettingsAction();
  const privacyLink = useSettingsAction();
  const termsLink = useSettingsAction();
  const { capture } = useFocusedActionScope();
  const { emailStatus } = useLocalSearchParams<{ emailStatus?: string }>();
  const [showTerms, setShowTerms] = useState(false);
  const appDiagnosticsAvailable = !session.demoMode && Boolean(session.sessionId);
  const showAnalytics = analytics.choice?.available || analytics.choice?.enabled || analytics.pending || analytics.error;
  const showDiagnostics = appDiagnosticsAvailable || crashReportingAvailable;
  const emailNotice = emailStatus === 'verified' ? 'Email verified.' : emailStatus === 'changed' ? 'Email changed.' : '';

  function open(href: Href) {
    if (emailStatus) navigation.dispatch(CommonActions.setParams({ emailStatus: undefined }));
    router.push(href);
  }

  function verifyCurrentEmail(address: string) {
    const current = capture();
    if (!current()) return;
    void verification.perform(async () => {
      await session.resendEmailVerification(address);
      if (current()) open({ pathname: '/settings/email', params: { verify: '1', sent: '1' } });
    });
  }

  return (
    <ScrollScreen accent="settings" mainAccent>
      <ScreenHeader mainBanner banner="settings" title="Settings and privacy"
        back={{ onPress: () => router.dismissTo('/(tabs)/profile') }} />
      {session.email ? <Text selectable accessibilityLabel={`Signed in as ${session.email}`} style={[styles.detail, layout.signedInEmail]}>{session.email}</Text> : null}
      <Notice message={emailNotice} tone="success" />
      <Text accessibilityRole="header" style={[styles.section, layout.heading, layout.firstHeading]}>Account</Text>
      <RowGroup>
        <ActionRow icon="person-outline" label="Edit profile" onPress={() => open('/edit-profile')} />
        {session.email && session.needsEmailVerification ? <>
          <ActionRow icon="mail-outline" label="Verify current email" disabled={verification.busy || signOut.busy}
            onPress={() => verifyCurrentEmail(session.email!)} />
          {verification.error && <Notice message={verification.error} />}
        </> : null}
        {session.email && !isReviewAddress(session.email) ? <ActionRow icon="mail-outline" label="Change email" onPress={() => open('/settings/email')} /> : null}
        <ActionRow icon="notifications-outline" label="Notification settings" onPress={() => open('/notifications')} />
        {hapticSettingsAvailable ? <ActionRow icon="vibrate" label="Haptic feedback" onPress={() => open('/settings/haptics')} /> : null}
      </RowGroup>
      <View style={layout.sectionBreak}><Divider /></View>
      <Text accessibilityRole="header" style={[styles.section, layout.heading]}>Privacy and safety</Text>
      <RowGroup>
        <ActionRow icon="mail-outline" label="Download my data" onPress={() => open('/data-download')} />
        <ActionRow icon="information-outline" label="Moderation decisions" detail="Review removals and appeals" onPress={() => open('/moderation-decisions')} />
        <ActionRow icon="ban-outline" label="Blocked accounts" onPress={() => open('/settings/blocked')} />
      </RowGroup>
      {showDiagnostics || showAnalytics ? <>
        <View style={layout.sectionBreak}><Divider /></View>
        <Text accessibilityRole="header" style={[styles.section, layout.heading]}>Data sharing</Text>
        <RowGroup>
          {showDiagnostics ? <ActionRow icon="pulse-outline" label="Diagnostic sharing" onPress={() => open('/settings/diagnostics')} /> : null}
          {showAnalytics ? <ActionRow icon="bar-chart-outline" label="Product analytics" onPress={() => open('/settings/analytics')} /> : null}
        </RowGroup>
      </> : null}
      <View style={layout.sectionBreak}><Divider /></View>
      <Text accessibilityRole="header" style={[styles.section, layout.heading]}>Help and legal</Text>
      <RowGroup>
        <>
          <ActionRow external icon="information-outline" label="Help and support" disabled={supportLink.busy}
            onPress={() => { void supportLink.perform(() => Linking.openURL(apiBaseUrl + '/support')); }} />
          {supportLink.error && <Notice message={supportLink.error} />}
        </>
        <>
          <ActionRow external icon="lock-closed-outline" label="Privacy policy" disabled={privacyLink.busy}
            onPress={() => { void privacyLink.perform(() => Linking.openURL(apiBaseUrl + '/privacy')); }} />
          {privacyLink.error && <Notice message={privacyLink.error} />}
        </>
        <>
          <ActionRow icon="documents-outline" label="Terms of Use"
            external={session.demoMode || session.user?.acceptedTermsVersion === termsVersion} disabled={termsLink.busy} onPress={() => {
            if (session.demoMode || session.user?.acceptedTermsVersion === termsVersion) {
              void termsLink.perform(() => Linking.openURL(apiBaseUrl + '/terms'));
            } else {
              setShowTerms(true);
            }
          }} />
          {termsLink.error && <Notice message={termsLink.error} />}
        </>
      </RowGroup>
      {showTerms ? <TermsConsent onClose={() => setShowTerms(false)} /> : null}
      <View style={layout.accountActions}>
        <ActionFooter>
          <Button label="Sign out" variant="ghost" busy={signOut.busy} onPress={() => { void signOut.perform(async () => {
            await session.signOut();
            if (navigation.isFocused()) router.replace('/(auth)/sign-in');
          }); }} />
          {signOut.error && <Notice message={signOut.error} />}
          <Button label="Delete account" variant="danger" disabled={signOut.busy} onPress={() => open('/settings/delete')} />
        </ActionFooter>
      </View>
    </ScrollScreen>
  );
}

const layout = StyleSheet.create({
  signedInEmail: { marginBottom: spacing.lg },
  sectionBreak: { marginTop: spacing.md },
  heading: { marginTop: spacing.md, marginBottom: spacing.sm },
  firstHeading: { marginTop: 0 },
  accountActions: { marginTop: spacing.lg },
});
