import { useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Text } from 'react-native';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { ActionFooter, Button, ScreenHeader, Notice, ScrollScreen } from '@/design-system/ui';
import { AnalyticsNotice, useProductAnalytics } from '@/product-analytics';
import { useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';

export default function AnalyticsSettings() {
  const [details, setDetails] = useState(false);
  const analytics = useProductAnalytics();
  const { demoMode } = useSession();
  const router = useRouter();
  const styles = useSettingsStyles();
  const available = analytics.choice?.available || analytics.choice?.enabled;
  return (
    <AccountScreen banner="analytics" title="Product analytics" destination="/settings/analytics" exitLabel="Back"
      signInMessage="Sign in to manage analytics for your account." exitFallback="/settings">
      <ScrollScreen accent="analytics">
        <ScreenHeader banner="analytics" title="Product analytics"
          back={{ onPress: () => exitScreen(router, '/settings') }} />
        {analytics.pending ? <Text accessibilityLiveRegion="polite" style={styles.name}>Waiting to confirm withdrawal.</Text>
          : available ? <Text accessibilityLiveRegion="polite" style={styles.name}>{analytics.choice?.enabled ? 'On for this account.' : 'Off for this account.'}</Text>
          : demoMode || analytics.choice ? <Text style={styles.detail}>Product analytics is unavailable for this account.</Text>
          : !analytics.error ? <ActivityIndicator accessibilityLabel="Checking analytics preference" /> : null}
        <Text style={styles.detail}>Share how you use rounds, votes and notifications to help improve the app. All features work either way.</Text>
        <Button variant="ghost" label={details ? 'Hide details' : 'What we collect and keep'} onPress={() => setDetails(!details)} />
        {details && <AnalyticsNotice />}
        {analytics.pending ? <ActionFooter>
          <Button label="Try turning off analytics again" variant="secondary" disabled={analytics.busy} onPress={analytics.refresh} />
        </ActionFooter> : available ? <ActionFooter>
          <Button label={analytics.choice?.enabled ? 'Turn off and erase analytics' : 'Allow analytics'}
            variant="secondary" disabled={analytics.busy} onPress={() => analytics.decide(!analytics.choice?.enabled)} />
        </ActionFooter> : null}
        {analytics.error && <Notice message={analytics.error}
          action={analytics.pending ? undefined : { label: 'Retry', onPress: analytics.refresh }} />}
      </ScrollScreen>
    </AccountScreen>
  );
}
