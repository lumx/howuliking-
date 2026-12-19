import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { AppState, Text, View } from 'react-native';
import { ActivityApi } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { openPushSettings, pushEnabled } from '@/push-platform';
import { usePushSettings } from '@/push-settings';
import { useDemoData, useSession, saveDemoPreference } from '@/state';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, Divider, Notice, RowGroup, ScreenHeader, ScrollScreen, ToggleRow } from '@/design-system/ui';
import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'New and accepted friend requests' },
  { key: 'roundInvites', label: 'Round invites', detail: 'Invitations and voting reminders from hosts' },
  { key: 'roundUpdates', label: 'Round and moderation updates', detail: 'Round delivery, voting milestones, moderation decisions, and appeal results' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Partial<Record<Preference, boolean>>;
type Change = { state: 'saving' | 'checking'; value: boolean } | { state: 'error'; message: string };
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
  const client = useMemo(() => new ActivityApi(createApiConfiguration({ sessionId })), [sessionId]);
  const { demoPreferences } = useDemoData();
  const [serverPreferences, setPreferences] = useState<Preferences>();
  const preferences = demoMode ? demoPreferences : serverPreferences;
  const phone = usePushSettings();
  const [phoneAction, setPhoneAction] = useState<{ value?: boolean }>();
  const phoneBusy = phoneAction !== undefined;
  const [phoneError, setPhoneError] = useState<string>();
  const phoneWorking = useRef(false);
  const [loadState, setLoadState] = useState<LoadState>(demoMode ? 'ready' : 'loading');
  const [changes, setChanges] = useState<Partial<Record<Preference, Change>>>({});
  const pending = useRef(new Map<Preference, Change>());
  const read = useRef<AbortController>(undefined);
  const focused = useRef(false);
  const refreshPending = useRef(false);

  function clearPreferences() {
    refreshPending.current = false;
    pending.current.clear();
    setChanges({});
    setPreferences(undefined);
    setLoadState('load-error');
  }

  const load = useCallback(async () => {
    if (!sessionId || demoMode || !focused.current) return;
    const edits = pending.current;
    refreshPending.current = [...edits.values()].some(edit => edit.state === 'saving');
    if (refreshPending.current) return;
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    const checking = [...edits.values()].some(edit => edit.state === 'checking');
    setLoadState(checking ? 'checking' : 'loading');
    try {
      const saved = await client.getNotificationPreferences({ signal: request.signal });
      if (request.signal.aborted) return;
      for (const [key, edit] of edits) {
        if (edit.state !== 'checking') continue;
        const value = saved[key];
        if (value === undefined || value === edit.value) edits.delete(key);
        else edits.set(key, { state: 'error', message: `This setting is still ${value ? 'on' : 'off'}. Try the switch again to change it.` });
      }
      setChanges(Object.fromEntries(edits));
      setPreferences(saved);
      setLoadState('ready');
    } catch (cause) {
      if (request.signal.aborted) return;
      if (accessDenialStatus(cause)) clearPreferences();
      else setLoadState(checking ? 'unconfirmed' : 'load-error');
    }
  }, [client, demoMode, sessionId]);

  useFocusEffect(useCallback(() => {
    if (demoMode) return;
    focused.current = true;
    void load();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => {
      focused.current = false;
      read.current?.abort();
      foreground.remove();
    };
  }, [demoMode, load]));

  const locked = loadState === 'loading' || loadState === 'load-error';
  async function toggle(key: Preference, value: boolean) {
    const edits = pending.current;
    if (!sessionId || locked || preferences?.[key] === undefined || (edits.has(key) && edits.get(key)?.state !== 'error')) return;
    read.current?.abort();
    const edit: Change = { state: 'saving', value };
    edits.set(key, edit);
    setChanges(Object.fromEntries(edits));
    try {
      if (demoMode) await saveDemoPreference(key, value);
      else {
        const saved = await client.updateNotificationPreference({ notificationPreferenceChange: { category: key, enabled: value } });
        // PATCH replies contain full snapshots, but each owns only its category.
        if (edits.get(key) === edit) setPreferences(previous => previous && ({ ...previous, [key]: saved[key] }));
      }
    } catch (cause) {
      const fallback = 'Couldn’t save that preference. Try the switch again.';
      const { status, message } = demoMode ? { status: 0, message: fallback } : await describeApiError(cause, fallback);
      if (edits.get(key) !== edit) return;
      if (!demoMode && writeOutcomeUncertain(status)) {
        edits.set(key, { state: 'checking', value });
        setLoadState('checking');
        refreshPending.current = true;
      } else if (status === 401 || status === 403 || status === 404) clearPreferences();
      else edits.set(key, { state: 'error', message });
    } finally {
      if (edits.get(key) === edit) edits.delete(key);
      setChanges(Object.fromEntries(edits));
      if (refreshPending.current || [...edits.values()].some(change => change.state === 'checking')) void load();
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

  function openSettings() {
    setPhoneError(undefined);
    void openPushSettings().catch(() => setPhoneError('Open Settings on your phone to allow notifications.'));
  }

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
          {choices.map(({ key, label, detail }) => {
            const change = changes[key];
            const checking = change?.state === 'checking';
            const saving = change?.state === 'saving';
            return <View key={key}>
              {preferences[key] === undefined ? <Text style={styles.unavailableCategory}>{label}</Text> : (
                <ToggleRow label={label}
                  detail={checking ? `${detail}. Last confirmed: ${preferences[key] ? 'on' : 'off'}.` : detail}
                  value={saving ? change.value : preferences[key]} busy={saving}
                  disabled={locked || checking}
                  onChange={(value) => { void toggle(key, value); }} style={styles.row} />
              )}
              {change?.state === 'error' ? <Notice persistent message={change.message} /> : null}
            </View>;
          })}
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
  categoriesHeading: { marginTop: spacing.md },
  row: { ...listRowInsets, minHeight: 56, paddingVertical: spacing.sm },
  unavailableCategory: { ...typography.body, ...listRowInsets, color: colors.muted, paddingVertical: spacing.sm },
  intro: { ...typography.caption, color: colors.muted, marginBottom: spacing.lg },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
}));
