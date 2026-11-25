import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { AccountScreen } from '@/components/account-screen';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { Button, ErrorState, Header, Notice, ScrollScreen, ToggleRow } from '@/components/ui';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api } from '@/api';
import { openPushSettings, pushEnabled } from '@/push-platform';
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
  const { sessionId } = useSession();
  return (
    <AccountScreen destination="/notifications" title="Notification settings" signInMessage="Sign in to manage your notification settings.">
      <NotificationPreferences key={sessionId} />
    </AccountScreen>
  );
}

function NotificationPreferences() {
  const router = useRouter();
  const styles = useStyles();
  const { sessionId, demoMode } = useSession();
  const [preferences, setPreferences] = useState<Preferences>();
  const phone = usePushSettings();
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState<{ key: Preference | 'push'; message: string }>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const read = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const phoneWorking = useRef(false);
  const focused = useRef(false);

  const load = useCallback(async () => {
    if (!sessionId || demoMode) return;
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    setLoadError(false);
    try {
      const saved = await api.notificationPreferences(sessionId, request.signal);
      if (!request.signal.aborted) { setPreferences(saved); setUnconfirmed(false); }
    } catch (cause) {
      if (request.signal.aborted) return;
      if (accessDenialStatus(cause)) { setPreferences(undefined); setUnconfirmed(false); }
      setLoadError(true);
    }
  }, [demoMode, sessionId]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (demoMode) setPreferences(saved => saved ?? { friendActivity: true, roundInvites: true, roundUpdates: true });
    else if (!writing.current) void load();
    return () => { focused.current = false; read.current?.abort(); };
  }, [demoMode, load]));

  async function toggle(key: Preference, value: boolean) {
    if (!preferences || writing.current || phoneWorking.current) return;
    if (demoMode) { setPreferences({ ...preferences, [key]: value }); return; }
    if (!sessionId) return;

    read.current?.abort();
    writing.current = true;
    setWorking(true);
    setLoadError(false);
    setActionError(undefined);
    try {
      const saved = await api.updateNotificationPreference(key, value, sessionId);
      setPreferences(saved);
    } catch (cause) {
      const { status, message } = await describeApiError(cause, 'Couldn’t save that preference. Try again.');
      if (writeOutcomeUncertain(status)) {
        setPreferences(undefined);
        setUnconfirmed(true);
        if (focused.current) void load();
      } else if (status && [401, 403, 404].includes(status)) {
        setPreferences(undefined);
        setLoadError(true);
      } else {
        setActionError({ key, message });
      }
    } finally {
      writing.current = false;
      setWorking(false);
    }
  }

  async function changePhone(value?: boolean) {
    if (writing.current || phoneWorking.current) return;
    phoneWorking.current = true;
    setWorking(true);
    setActionError(undefined);
    try {
      await phone.sync(value);
    } catch {
      setActionError({ key: 'push', message: 'Couldn’t check push on this phone. Try again.' });
    } finally {
      phoneWorking.current = false;
      setWorking(false);
    }
  }

  const detail = {
    loading: 'Checking this phone…', off: 'Off on this phone.', on: 'On for this account on this phone.',
    blocked: 'Phone settings control notification permission.',
    enabling: 'Waiting to confirm registration. Reconnect or retry.',
    removing: 'Waiting to confirm removal. Reconnect or retry.',
    unknown: 'Couldn’t confirm this phone’s status. Reconnect or retry.',
    unavailable: pushEnabled ? 'Phone alerts are unavailable for this account.'
      : 'Phone alerts are off in this version. You can still find invites and updates under the bell on Home.',
  }[phone.state];
  const retry = { label: 'Check saved settings', onPress: () => { void load(); } };
  return (
    <ScrollScreen>
      <GalleryBack onPress={() => exitScreen(router, '/(tabs)/profile')} />
      <Header title="Notification settings" />
      <Text accessibilityRole="header" style={styles.section}>This phone</Text>
      <ToggleRow label="Push on this phone" detail={detail}
        value={phone.state === 'on' || phone.state === 'enabling'}
        disabled={working || ['loading', 'unavailable', 'unknown', 'removing', 'blocked'].includes(phone.state)}
        onChange={value => { void changePhone(value); }} style={styles.row} />
      {['enabling', 'removing', 'unknown'].includes(phone.state)
        ? <Button label="Retry" variant="secondary" disabled={working} onPress={() => { void changePhone(); }} /> : null}
      {phone.state === 'unknown' ? <Button label="Turn off on this phone" disabled={working}
        onPress={() => { void changePhone(false); }} /> : null}
      {phone.state === 'blocked' ? <Button label="Open phone settings" variant="secondary" disabled={working} onPress={() => {
        setActionError(undefined);
        void openPushSettings().catch(() => setActionError({ key: 'push', message: 'Open Settings on your phone to allow notifications.' }));
      }} /> : null}
      {actionError?.key === 'push' ? <Notice message={actionError.message} /> : null}
      <Text accessibilityRole="header" style={styles.section}>Account categories</Text>
      <Text style={styles.note}>These choices apply to all your subscribed devices.</Text>
      {loadError ? (preferences
        ? <Notice message="Your preferences may be out of date." action={retry} />
        : <ErrorState message={unconfirmed ? 'We couldn’t confirm your notification setting.' : 'Couldn’t load notification settings.'} action={retry} />) : null}
      {preferences ? choices.map(({ key, label, detail }) => (
        <View key={key}>
          <ToggleRow label={label} detail={detail} value={preferences[key]} disabled={working}
            onChange={(value) => { void toggle(key, value); }} style={styles.row} />
          {actionError?.key === key ? <Notice message={actionError.message} /> : null}
        </View>
      )) : !loadError && (sessionId || demoMode) ? <Text accessibilityLiveRegion="polite" style={styles.note}>
        {unconfirmed ? 'Checking your saved setting…' : 'Loading preferences…'}</Text> : null}
      {pushEnabled && <Text style={styles.note}>Find invites and updates under the bell on Home.</Text>}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  section: { ...typography.caption, fontWeight: '700', color: colors.ink, marginTop: spacing.md, marginBottom: spacing.xs },
  row: { minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  note: { ...typography.caption, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
}));
