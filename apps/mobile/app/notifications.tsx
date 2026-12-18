import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { choices, useNotificationPreferences } from '@/features/account/use-notification-preferences';
import { pushEnabled } from '@/push-platform';
import { useSession } from '@/state';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, Divider, Notice, RowGroup, ScreenHeader, ScrollScreen, ToggleRow } from '@/design-system/ui';
import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

export default function Notifications() {
  const { sessionId } = useSession();
  return (
    <AccountScreen banner="alerts" destination="/notifications" title="Notification settings" signInMessage="Sign in to manage your notification settings.">
      <NotificationPreferences key={sessionId} />
    </AccountScreen>
  );
}

function NotificationPreferences() {
  const router = useRouter();
  const styles = useStyles();
  const {
    preferences, saving, preferenceErrors, unconfirmed, loadState, load, toggle, phone, phoneAction, phoneBusy,
    changePhone, phoneError, openSettings, signedIn,
  } = useNotificationPreferences();
  const detail = {
    loading: 'Checking this phone…', off: 'Off on this phone.', on: 'On for this account.',
    blocked: 'Phone settings control notification permission.',
    enabling: 'Waiting to confirm registration. Reconnect or retry.',
    removing: 'Waiting to confirm removal. Reconnect or retry.',
    unknown: 'Couldn’t confirm this phone’s status. Reconnect or retry.',
    unavailable: pushEnabled ? 'The service can’t send phone alerts right now.' : 'This build can’t send phone alerts.',
  }[phone.state];
  const retry = { label: 'Check saved settings', onPress: () => { void load(); } };
  const banner = loadState === 'unconfirmed' ? 'We couldn’t confirm whether your change was saved.'
    : loadState === 'load-error' ? (preferences ? 'Couldn’t refresh notification settings.' : 'Couldn’t load notification settings.')
    : undefined;
  return (
    <ScrollScreen accent="alerts">
      <ScreenHeader banner="alerts" title="Notification settings"
        back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }} />
      {banner ? <Notice message={banner} action={retry} /> : null}
      {loadState === 'checking' ? <Notice message="Checking whether your change was saved…" tone="info" /> : null}
      <Text style={styles.intro}>Tap the bell on Home to see updates even when alerts are off.</Text>
      <Text accessibilityRole="header" style={styles.section}>This phone</Text>
      {phone.state === 'unavailable' && !phoneBusy ? <Text style={styles.note}>{detail}</Text> :
        <ToggleRow label="Phone alerts" detail={phoneBusy ? 'Checking this phone…' : detail}
        value={phoneAction?.value ?? (phone.state === 'on' || phone.state === 'enabling')} busy={phoneBusy}
        disabled={!phoneBusy && ['loading', 'unavailable', 'unknown', 'removing', 'blocked'].includes(phone.state)}
        onChange={value => { void changePhone(value); }} style={styles.row} />}
      {!phoneBusy && ['enabling', 'removing', 'unknown'].includes(phone.state)
        ? <Button label="Retry" variant="secondary" disabled={phoneBusy} onPress={() => { void changePhone(); }} /> : null}
      {phone.state === 'unknown' ? <Button label="Turn off on this phone" disabled={phoneBusy}
        onPress={() => { void changePhone(false); }} /> : null}
      {phone.state === 'blocked' ? <Button label="Open phone settings" variant="secondary" disabled={phoneBusy} onPress={openSettings} /> : null}
      {phoneError ? <Notice message={phoneError} /> : null}
      <View style={styles.categoriesBreak}><Divider /></View>
      <Text accessibilityRole="header" style={[styles.section, styles.categoriesHeading]}>Alert categories</Text>
      <Text style={styles.note}>These settings apply to all phones with alerts enabled.</Text>
      {preferences ? (
        <RowGroup>
          {choices.map(({ key, label, detail }) => (
            <View key={key}>
              {preferences[key] === undefined ? <Text style={styles.unavailableCategory}>{label}</Text> : (
                <ToggleRow label={label}
                  detail={unconfirmed.includes(key) ? `${detail}. Last confirmed: ${preferences[key] ? 'on' : 'off'}.` : detail}
                  value={saving[key] ?? preferences[key]} busy={saving[key] !== undefined}
                  disabled={loadState === 'loading' || loadState === 'load-error' || unconfirmed.includes(key)}
                  onChange={(value) => { void toggle(key, value); }} style={styles.row} />
              )}
              {preferenceErrors[key] ? <Notice persistent message={preferenceErrors[key]} /> : null}
            </View>
          ))}
        </RowGroup>
      ) : loadState === 'loading' && signedIn ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>Loading preferences…</Text>
      ) : null}

    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  section: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.sm },
  categoriesBreak: { marginTop: spacing.md },
  categoriesHeading: { marginTop: spacing.md },
  row: { ...listRowInsets, minHeight: 56, paddingVertical: spacing.sm },
  unavailableCategory: { ...typography.body, ...listRowInsets, color: colors.muted, paddingVertical: spacing.sm },
  intro: { ...typography.caption, color: colors.muted, marginBottom: spacing.lg },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
}));
