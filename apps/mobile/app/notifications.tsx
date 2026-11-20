import { useCallback, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorState, Header, Notice, ScrollScreen, ToggleRow } from '@/components/ui';
import { describeApiError } from '@/api-errors';
import { api } from '@/api';
import { pushEnabled, registerPushDevice } from '@/push';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'Requests and accepted friends' },
  { key: 'roundInvites', label: 'Round invites', detail: 'When someone invites you to vote' },
  { key: 'roundUpdates', label: 'Round updates', detail: 'First ratings and voting deadlines' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Record<Preference, boolean>;

export default function Notifications() {
  const styles = useStyles();
  const { sessionId, demoMode } = useSession();
  const [preferences, setPreferences] = useState<Preferences>();
  const [denied, setDenied] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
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
      await api.saveNotificationPreferences(next, sessionId);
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

  async function enable() {
    if (!pushEnabled || !sessionId || working) return;
    setActionError(undefined);
    setMessage('');
    setWorking(true);
    try {
      let allowed = true;
      if (Platform.OS === 'ios') {
        const { AuthorizationStatus, getMessaging, requestPermission } = await import('@react-native-firebase/messaging');
        const permission = await requestPermission(getMessaging());
        allowed = permission === AuthorizationStatus.AUTHORIZED || permission === AuthorizationStatus.PROVISIONAL;
      } else if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        allowed = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
          === PermissionsAndroid.RESULTS.GRANTED;
      }
      if (!allowed) {
        setDenied(true);
        setMessage('You can allow notifications in your phone settings.');
        return;
      }
      setDenied(false);
      await registerPushDevice(sessionId);
      setMessage('Notifications are enabled on this phone.');
    } catch {
      setActionError({ key: 'push', message: 'Couldn’t enable push notifications. Try again.' });
    } finally {
      setWorking(false);
    }
  }

  const retry = { label: 'Retry', onPress: () => setRevision((value) => value + 1) };
  return (
    <ScrollScreen>
      <Header title="Notification settings" right={<DoneButton />} />
      {loadError ? (preferences
        ? <Notice message="Your preferences may be out of date." action={retry} />
        : <ErrorState message="Couldn’t load notification settings." action={retry} />) : null}
      <Notice message={message} tone="info" />
      {pushEnabled && sessionId && !message
        ? <Button label="Enable push notifications" onPress={enable} disabled={working} /> : null}
      {denied ? <Button label="Open phone settings" variant="secondary" onPress={() => {
        setActionError(undefined);
        void Linking.openSettings().catch(() => setActionError({ key: 'push', message: 'Open Settings on your phone to allow notifications.' }));
      }} /> : null}
      {actionError?.key === 'push' ? <Notice message={actionError.message} /> : null}
      {preferences ? choices.map(({ key, label, detail }) => (
        <View key={key}>
          <ToggleRow label={label} detail={detail} value={preferences[key]} disabled={working}
            onChange={(value) => { void toggle(key, value); }} style={styles.row} />
          {actionError?.key === key ? <Notice message={actionError.message} /> : null}
        </View>
      )) : !loadError && (sessionId || demoMode) ? <Text style={styles.note}>Loading preferences…</Text> : null}
      <Text style={styles.note}>{pushEnabled
        ? 'Find invites and updates under the bell on Home.'
        : 'Push is unavailable. Find invites and updates under the bell on Home.'}</Text>
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  note: { ...typography.caption, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
}));
