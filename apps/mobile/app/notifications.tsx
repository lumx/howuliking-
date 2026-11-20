import { useCallback, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Text } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorText, Header, ScrollScreen, ToggleRow } from '@/components/ui';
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
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    if (demoMode) setPreferences({ friendActivity: true, roundInvites: true, roundUpdates: true });
    else if (sessionId) {
      void api.notificationPreferences(sessionId).then((saved) => {
        if (!controller.signal.aborted) setPreferences(saved);
      }).catch(() => {
        if (!controller.signal.aborted) setError('Couldn’t load notification preferences.');
      });
    }
    return () => controller.abort();
  }, [demoMode, sessionId]));

  async function toggle(key: Preference, value: boolean) {
    if (!preferences || working) return;
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    if (demoMode || !sessionId) return;

    setWorking(true);
    setError('');
    try {
      await api.saveNotificationPreferences(next, sessionId);
    } catch {
      setPreferences(preferences);
      setError('Couldn’t save that preference. Try again.');
    } finally {
      setWorking(false);
    }
  }

  async function enable() {
    if (!pushEnabled || !sessionId || working) return;
    setError('');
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
      setError('Couldn’t enable push notifications. Try again.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <ScrollScreen>
      <Header title="Notifications" right={<DoneButton />} />
      <ErrorText>{error}</ErrorText>
      {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      {pushEnabled && sessionId && !message
        ? <Button label="Enable push notifications" onPress={enable} disabled={working} /> : null}
      {denied
        ? <Button label="Open phone settings" variant="secondary" onPress={() => { void Linking.openSettings(); }} /> : null}
      {preferences ? choices.map(({ key, label, detail }) => (
        <ToggleRow key={key} label={label} detail={detail} value={preferences[key]} disabled={working}
          onChange={(value) => { void toggle(key, value); }} style={styles.row} />
      )) : null}
      <Text style={styles.note}>{pushEnabled
        ? 'Find invites and updates on Home using Filters.'
        : 'Push is off in this build. Find invites and updates on Home using Filters.'}</Text>
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { minHeight: 64, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.line },
  detail: { ...typography.caption, color: colors.muted },
  note: { ...typography.caption, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
}));
