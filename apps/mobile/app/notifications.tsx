import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AccountScreen } from '@/components/account-screen';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorState, Header, Notice, ScrollScreen, ToggleRow } from '@/components/ui';
import { describeApiError } from '@/api-errors';
import { api } from '@/api';
import { openPushSettings } from '@/push-platform';
import { usePushSettings } from '@/push-settings';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'Requests and accepted friends' },
  { key: 'roundInvites', label: 'Round invites', detail: 'When someone invites you to vote' },
  { key: 'roundUpdates', label: 'Round updates', detail: 'The first vote and the end of voting' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Record<Preference, boolean>;

export default function Notifications() {
  const { sessionAccountId } = useSession();
  return (
    <AccountScreen destination="/notifications" title="Notification settings" signInMessage="Sign in to manage your notification settings.">
      <NotificationPreferences key={sessionAccountId} />
    </AccountScreen>
  );
}

function NotificationPreferences() {
  const styles = useStyles();
  const { sessionId, demoMode } = useSession();
  const [preferences, setPreferences] = useState<Preferences>();
  const phone = usePushSettings();
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState<{ key: Preference | 'push'; message: string }>();
  const [revision, setRevision] = useState(0);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    if (demoMode) setPreferences({ friendActivity: true, roundInvites: true, roundUpdates: true });
    else if (sessionId) {
      void api.notificationPreferences(sessionId).then((saved) => {
        if (controller.signal.aborted) return;
        setPreferences(saved);
        setLoadError(false);
      }).catch(async (cause) => {
        const { status } = await describeApiError(cause, '');
        if (controller.signal.aborted) return;
        if (status && [401, 403, 404].includes(status)) setPreferences(undefined);
        setLoadError(true);
      });
    }
    return () => controller.abort();
  }, [demoMode, revision, sessionId]));

  async function toggle(key: Preference, value: boolean) {
    if (!preferences || working) return;
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    if (demoMode || !sessionId) return;

    setWorking(true);
    setActionError(undefined);
    try {
      setPreferences(await api.updateNotificationPreference(key, value, sessionId));
    } catch (cause) {
      const { status, message } = await describeApiError(cause, 'Couldn’t save that preference. Try again.');
      if (status && [401, 403, 404].includes(status)) {
        setPreferences(undefined);
        setLoadError(true);
      } else {
        setPreferences(preferences);
        setActionError({ key, message });
      }
    } finally {
      setWorking(false);
    }
  }

  async function changePhone(value: boolean) {
    setWorking(true);
    setActionError(undefined);
    try { await phone.sync(value); } finally { setWorking(false); }
  }

  const detail = {
    loading: 'Checking this phone…', off: 'Off on this phone.', on: 'On for this account on this phone.',
    blocked: 'Phone settings control notification permission.',
    enabling: 'Waiting to confirm registration. Reconnect or retry.',
    removing: 'Waiting to confirm removal. Reconnect or retry.',
    unknown: 'Couldn’t confirm this phone’s status. Reconnect or retry.',
    unavailable: 'Push is unavailable in this configuration.',
  }[phone.state];
  const retry = { label: 'Retry', onPress: () => setRevision((value) => value + 1) };
  return (
    <ScrollScreen>
      <Header title="Notification settings" right={<DoneButton />} />
      {loadError ? (preferences
        ? <Notice message="Your preferences may be out of date." action={retry} />
        : <ErrorState message="Couldn’t load notification settings." action={retry} />) : null}
      <ToggleRow label="Push on this phone" detail={detail}
        value={phone.state === 'on' || phone.state === 'enabling'}
        disabled={working || ['loading', 'unavailable', 'unknown', 'removing'].includes(phone.state)}
        onChange={value => { void changePhone(value); }} style={styles.row} />
      {['enabling', 'removing', 'unknown'].includes(phone.state)
        ? <Button label="Retry" variant="secondary" disabled={working} onPress={() => { void phone.sync(); }} /> : null}
      {phone.state === 'unknown' ? <Button label="Turn off on this phone" disabled={working}
        onPress={() => { void changePhone(false); }} /> : null}
      {phone.state === 'blocked' ? <Button label="Open phone settings" variant="secondary" onPress={() => {
        void openPushSettings().catch(() => setActionError({ key: 'push', message: 'Open Settings on your phone to allow notifications.' }));
      }} /> : null}
      <Text style={styles.note}>Categories apply to all your subscribed devices.</Text>
      {actionError?.key === 'push' ? <Notice message={actionError.message} /> : null}
      {preferences ? choices.map(({ key, label, detail }) => (
        <View key={key}>
          <ToggleRow label={label} detail={detail} value={preferences[key]} disabled={working}
            onChange={(value) => { void toggle(key, value); }} style={styles.row} />
          {actionError?.key === key ? <Notice message={actionError.message} /> : null}
        </View>
      )) : !loadError && (sessionId || demoMode) ? <Text style={styles.note}>Loading preferences…</Text> : null}
      <Text style={styles.note}>Find invites and updates under the bell on Home.</Text>
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  note: { ...typography.caption, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
}));
