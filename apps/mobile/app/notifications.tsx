import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { AccountScreen } from '@/components/account-screen';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { Button, FieldError, Header, Notice, ScrollScreen, ToggleRow } from '@/components/ui';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api } from '@/api';
import { openPushSettings, pushEnabled } from '@/push-platform';
import { usePushSettings } from '@/push-settings';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'New requests and when someone accepts yours' },
  { key: 'roundInvites', label: 'Round invites', detail: 'When someone invites you to vote' },
  { key: 'roundUpdates', label: 'Round updates', detail: 'The first vote and the end of voting' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Record<Preference, boolean>;
type PreferenceChange = { key: Preference; value: boolean };
type LoadState = 'loading' | 'ready' | 'load-error' | 'checking' | 'unconfirmed';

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
  const [saving, setSaving] = useState<Preference>();
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [preferenceErrors, setPreferenceErrors] = useState<Partial<Record<Preference, string>>>({});
  const [phoneError, setPhoneError] = useState<string>();
  const read = useRef<AbortController | null>(null);
  const pendingChange = useRef<PreferenceChange | undefined>(undefined);
  const writing = useRef(false);
  const phoneWorking = useRef(false);
  const focused = useRef(false);
  const working = saving !== undefined || phoneBusy;

  const load = useCallback(async () => {
    if (!sessionId || demoMode) return;
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    const pending = pendingChange.current;
    setLoadState(pending ? 'checking' : 'loading');
    try {
      const saved = await api.notificationPreferences(sessionId, request.signal);
      if (request.signal.aborted) return;
      pendingChange.current = undefined;
      setPreferences(saved);
      setLoadState('ready');
      if (pending && saved[pending.key] !== pending.value) {
        setPreferenceErrors(errors => ({
          ...errors,
          [pending.key]: `This setting is still ${saved[pending.key] ? 'on' : 'off'}. Try the switch again to change it.`,
        }));
      }
    } catch (cause) {
      if (request.signal.aborted) return;
      if (accessDenialStatus(cause)) {
        pendingChange.current = undefined;
        setPreferences(undefined);
        setLoadState('load-error');
      } else {
        setLoadState(pending ? 'unconfirmed' : 'load-error');
      }
    }
  }, [demoMode, sessionId]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (demoMode) {
      setPreferences(saved => saved ?? { friendActivity: true, roundInvites: true, roundUpdates: true });
      setLoadState('ready');
    } else if (!writing.current) {
      void load();
    }
    return () => { focused.current = false; read.current?.abort(); };
  }, [demoMode, load]));

  async function toggle(key: Preference, value: boolean) {
    if (!preferences || loadState !== 'ready' || writing.current || phoneWorking.current) return;
    if (demoMode) { setPreferences({ ...preferences, [key]: value }); return; }
    if (!sessionId) return;

    read.current?.abort();
    writing.current = true;
    setSaving(key);
    setPreferenceErrors(errors => ({ ...errors, [key]: undefined }));
    try {
      const saved = await api.updateNotificationPreference(key, value, sessionId);
      setPreferences(saved);
    } catch (cause) {
      const { status, message } = await describeApiError(cause, 'Couldn’t save that preference. Try the switch again.');
      if (writeOutcomeUncertain(status)) {
        pendingChange.current = { key, value };
        setPreferences(undefined);
        setLoadState('unconfirmed');
        if (focused.current) void load();
      } else if (status === 401 || status === 403 || status === 404) {
        setPreferences(undefined);
        setLoadState('load-error');
      } else {
        setPreferenceErrors(errors => ({ ...errors, [key]: message }));
      }
    } finally {
      writing.current = false;
      setSaving(undefined);
    }
  }

  async function changePhone(value?: boolean) {
    if (writing.current || phoneWorking.current) return;
    phoneWorking.current = true;
    setPhoneBusy(true);
    setPhoneError(undefined);
    try {
      await phone.sync(value);
    } catch {
      setPhoneError('Couldn’t check phone alerts. Try again.');
    } finally {
      phoneWorking.current = false;
      setPhoneBusy(false);
    }
  }

  const detail = {
    loading: 'Checking this phone…', off: 'Off on this phone.', on: 'On for this account on this phone.',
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
    <ScrollScreen>
      <GalleryBack onPress={() => exitScreen(router, '/(tabs)/profile')} />
      <Header title="Notification settings" />
      {banner ? <Notice message={banner} action={retry} /> : null}
      {loadState === 'checking' ? <Notice message="Checking whether your change was saved…" tone="info" /> : null}
      <Text style={styles.note}>Open the bell on Home to see friend requests, acceptances, and round updates in the app.</Text>
      <Text accessibilityRole="header" style={styles.section}>This phone</Text>
      <ToggleRow label="Phone alerts" detail={phoneBusy ? 'Checking this phone…' : detail}
        value={phone.state === 'on' || phone.state === 'enabling'}
        disabled={working || ['loading', 'unavailable', 'unknown', 'removing', 'blocked'].includes(phone.state)}
        onChange={value => { void changePhone(value); }} style={styles.row} />
      {['enabling', 'removing', 'unknown'].includes(phone.state)
        ? <Button label="Retry" variant="secondary" disabled={working} onPress={() => { void changePhone(); }} /> : null}
      {phone.state === 'unknown' ? <Button label="Turn off on this phone" disabled={working}
        onPress={() => { void changePhone(false); }} /> : null}
      {phone.state === 'blocked' ? <Button label="Open phone settings" variant="secondary" disabled={working} onPress={() => {
        setPhoneError(undefined);
        void openPushSettings().catch(() => setPhoneError('Open Settings on your phone to allow notifications.'));
      }} /> : null}
      {phoneError ? <FieldError message={phoneError} /> : null}
      <Text accessibilityRole="header" style={styles.section}>Which alerts to send to your phones</Text>
      <Text style={styles.note}>These choices apply to every phone where you turn on alerts for this account.</Text>
      {preferences ? choices.map(({ key, label, detail }) => (
        <View key={key}>
          <ToggleRow label={label} detail={saving === key ? 'Saving…' : detail} value={preferences[key]}
            disabled={working || loadState !== 'ready'} onChange={(value) => { void toggle(key, value); }} style={styles.row} />
          {preferenceErrors[key] ? <FieldError message={preferenceErrors[key]} /> : null}
        </View>
      )) : loadState === 'loading' && (sessionId || demoMode) ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>Loading preferences…</Text>
      ) : null}

    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  section: { ...typography.caption, fontWeight: '700', color: colors.ink, marginTop: spacing.md, marginBottom: spacing.xs },
  row: { minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  note: { ...typography.caption, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
}));
