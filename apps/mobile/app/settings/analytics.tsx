import { useRouter } from 'expo-router';
import { ActivityIndicator, Text } from 'react-native';
import { AccountScreen } from '@/components/account-screen';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { Button, Header, Notice, ScrollScreen } from '@/components/ui';
import { productNotice, useProductAnalytics } from '@/product-analytics';
import { useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';

export default function AnalyticsSettings() {
  const analytics = useProductAnalytics();
  const { demoMode } = useSession();
  const router = useRouter();
  const styles = useSettingsStyles();
  const available = analytics.choice?.available || analytics.choice?.enabled;
  return (
    <AccountScreen banner="analytics" title="Product analytics" destination="/settings/analytics" exitLabel="Back"
      signInMessage="Sign in to manage analytics for your account." exitFallback="/settings">
      <ScrollScreen accent="analytics">
        <GalleryBack onPress={() => exitScreen(router, '/settings')} />
        <Header banner="analytics" title="Product analytics" />
        <Text style={styles.detail}>{productNotice}</Text>
        {analytics.pending ? <>
          <Text accessibilityLiveRegion="polite" style={styles.detail}>Waiting to confirm withdrawal.</Text>
          <Button label="Retry withdrawal" variant="secondary" disabled={analytics.busy} onPress={analytics.refresh} />
        </> : available ? <>
          <Text accessibilityLiveRegion="polite" style={styles.detail}>{analytics.choice?.enabled ? 'On for this account.' : 'Off for this account.'}</Text>
          <Button label={analytics.choice?.enabled ? 'Turn off and erase analytics' : 'Allow analytics'}
            variant="secondary" disabled={analytics.busy} onPress={() => analytics.decide(!analytics.choice?.enabled)} />
        </> : demoMode || analytics.choice ? <Text style={styles.detail}>Product analytics is unavailable for this account.</Text>
          : !analytics.error ? <ActivityIndicator accessibilityLabel="Checking analytics preference" /> : null}
        {analytics.error && <Notice message={analytics.error}
          action={analytics.pending ? undefined : { label: 'Retry', onPress: analytics.refresh }} />}
      </ScrollScreen>
    </AccountScreen>
  );
}
