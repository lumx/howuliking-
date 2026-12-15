import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { AppState, Text, View } from 'react-native';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, Divider, Notice, RowGroup, ScreenHeader, ScrollScreen, ToggleRow } from '@/design-system/ui';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api } from '@/api';
import { openPushSettings, pushEnabled } from '@/push-platform';
import { usePushSettings } from '@/push-settings';
import { useData, useSession } from '@/state';
import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'New requests and when someone accepts yours' },
  { key: 'roundInvites', label: 'Round invites', detail: 'Invitations and reminders from the host to vote' },
  { key: 'roundUpdates', label: 'Round and moderation updates', detail: 'Round delivery, voting milestones, moderation decisions, and appeal results' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Partial<Record<Preference, boolean>>;
type LoadState = 'loading' | 'ready' | 'load-error' | 'checking' | 'unconfirmed';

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
  const { sessionId, demoMode } = useSession();
  const { demoPreferences, saveDemoPreference } = useData();
  const [serverPreferences, setPreferences] = useState<Preferences>();
  const preferences = demoMode ? demoPreferences : serverPreferences;
  const phone = usePushSettings();
  const [saving, setSaving] = useState<Preferences>({});
  const [phoneAction, setPhoneAction] = useState<{ value?: boolean }>();
  const phoneBusy = phoneAction !== undefined;
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [preferenceErrors, setPreferenceErrors] = useState<Partial<Record<Preference, string>>>({});
  const [phoneError, setPhoneError] = useState<string>();
  const read = useRef<AbortController | null>(null);
  const uncertain = useRef(new Map<Preference, boolean>());
  const writes = useRef(new Map<Preference, boolean>());
  const phoneWorking = useRef(false);
  const focused = useRef(false);
  const refreshPending = useRef(false);

  const load = useCallback(async () => {
    if (!sessionId || demoMode || !focused.current) return;
    if (writes.current.size) {
      refreshPending.current = true;
      return;
    }
    refreshPending.current = false;
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    const checking = uncertain.current.size > 0;
    setLoadState(checking ? 'checking' : 'loading');
    try {
      const saved = await api.notificationPreferences(sessionId, request.signal);
      if (request.signal.aborted) return;
      setPreferences(saved);
      setLoadState('ready');
      if (checking) {
        const errors: Partial<Record<Preference, string>> = {};
        for (const [key, requested] of uncertain.current) {
          if (saved[key] !== requested) {
            errors[key] = `This setting is still ${saved[key] ? 'on' : 'off'}. Try the switch again to change it.`;
          }
        }
        uncertain.current.clear();
        setPreferenceErrors(previous => ({ ...previous, ...errors }));
      }
    } catch (cause) {
      if (request.signal.aborted) return;
      if (accessDenialStatus(cause)) {
        uncertain.current.clear();
        setPreferences(undefined);
        setLoadState('load-error');
      } else {
        setLoadState(checking ? 'unconfirmed' : 'load-error');
      }
    }
  }, [demoMode, sessionId]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (demoMode) {
      setLoadState('ready');
      return () => { focused.current = false; };
    }
    void load();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => {
      focused.current = false;
      read.current?.abort();
      foreground.remove();
    };
  }, [demoMode, load]));

  async function toggle(key: Preference, value: boolean) {
    const active = writes.current;
    if (!preferences || loadState !== 'ready' || active.has(key) || uncertain.current.size) return;
    if (!sessionId) return;

    read.current?.abort();
    active.set(key, value);
    setSaving(Object.fromEntries(active));
    setPreferenceErrors(errors => ({ ...errors, [key]: undefined }));
    try {
      if (demoMode) {
        await saveDemoPreference(key, value);
        return;
      }
      const saved = await api.updateNotificationPreference(key, value, sessionId);
      if (active !== writes.current) return;
      // Concurrent replies contain full snapshots. Each PATCH owns only its category.
      setPreferences(previous => previous && ({ ...previous, [key]: saved[key] }));
    } catch (cause) {
      if (demoMode) {
        setPreferenceErrors(errors => ({ ...errors, [key]: 'Couldn’t save that preference. Try the switch again.' }));
        return;
      }
      const { status, message } = await describeApiError(cause, 'Couldn’t save that preference. Try the switch again.');
      if (active !== writes.current) return;
      if (writeOutcomeUncertain(status)) {
        uncertain.current.set(key, value);
        setPreferences(previous => previous && ({ ...previous, [key]: undefined }));
        setLoadState('checking');
      } else if (status === 401 || status === 403 || status === 404) {
        writes.current = new Map();
        uncertain.current.clear();
        setSaving({});
        setPreferences(undefined);
        setLoadState('load-error');
      } else {
        setPreferenceErrors(errors => ({ ...errors, [key]: message }));
      }
    } finally {
      if (active === writes.current) {
        active.delete(key);
        setSaving(Object.fromEntries(active));
        if (active.size === 0 && (uncertain.current.size || refreshPending.current)) void load();
      }
    }
  }

  async function changePhone(value?: boolean) {
    if (phoneWorking.current) return;
    phoneWorking.current = true;
    setPhoneAction({ value });
    setPhoneError(undefined);
    try {
      await phone.sync(value);
    } catch {
      setPhoneError('Couldn’t check phone alerts. Try again.');
    } finally {
      phoneWorking.current = false;
      setPhoneAction(undefined);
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
    <ScrollScreen accent="alerts">
      <ScreenHeader banner="alerts" title="Notification settings"
        back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }} />
      {banner ? <Notice message={banner} action={retry} /> : null}
      {loadState === 'checking' ? <Notice message="Checking whether your change was saved…" tone="info" /> : null}
      <Text style={styles.intro}>Open the bell on Home to see friend requests, acceptances, and round updates in the app.</Text>
      <Text accessibilityRole="header" style={styles.section}>{phone.state === 'unavailable' ? 'This phone · Unavailable' : 'This phone'}</Text>
      <ToggleRow label="Phone alerts" detail={phoneBusy ? 'Checking this phone…' : detail}
        value={phoneAction?.value ?? (phone.state === 'on' || phone.state === 'enabling')} busy={phoneBusy}
        disabled={!phoneBusy && ['loading', 'unavailable', 'unknown', 'removing', 'blocked'].includes(phone.state)}
        onChange={value => { void changePhone(value); }} style={styles.row} />
      {!phoneBusy && ['enabling', 'removing', 'unknown'].includes(phone.state)
        ? <Button label="Retry" variant="secondary" disabled={phoneBusy} onPress={() => { void changePhone(); }} /> : null}
      {phone.state === 'unknown' ? <Button label="Turn off on this phone" disabled={phoneBusy}
        onPress={() => { void changePhone(false); }} /> : null}
      {phone.state === 'blocked' ? <Button label="Open phone settings" variant="secondary" disabled={phoneBusy} onPress={() => {
        setPhoneError(undefined);
        void openPushSettings().catch(() => setPhoneError('Open Settings on your phone to allow notifications.'));
      }} /> : null}
      {phoneError ? <Notice message={phoneError} /> : null}
      <View style={styles.categoriesBreak}><Divider /></View>
      <Text accessibilityRole="header" style={[styles.section, styles.categoriesHeading]}>Account preferences</Text>
      <Text style={styles.note}>These choices apply to every phone where you turn on alerts for this account.</Text>
      {preferences ? (
        <RowGroup>
          {choices.map(({ key, label, detail }) => (
            <View key={key}>
              {preferences[key] === undefined ? <Text style={styles.unavailableCategory}>{label}</Text> : (
                <ToggleRow label={label} detail={detail} value={saving[key] ?? preferences[key]} busy={saving[key] !== undefined}
                  disabled={loadState !== 'ready'} onChange={(value) => { void toggle(key, value); }} style={styles.row} />
              )}
              {preferenceErrors[key] ? <Notice persistent message={preferenceErrors[key]} /> : null}
            </View>
          ))}
        </RowGroup>
      ) : loadState === 'loading' && (sessionId || demoMode) ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>Loading preferences…</Text>
      ) : null}

    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  section: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.sm },
  categoriesBreak: { marginTop: spacing.md },
  categoriesHeading: { marginTop: spacing.sm },
  row: { ...listRowInsets, minHeight: 56, paddingVertical: spacing.sm },
  unavailableCategory: { ...typography.body, ...listRowInsets, color: colors.muted, paddingVertical: spacing.sm },
  intro: { ...typography.caption, color: colors.muted, marginBottom: spacing.lg },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
}));
