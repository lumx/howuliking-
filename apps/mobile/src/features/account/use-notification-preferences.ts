import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api } from '@/api';
import { openPushSettings } from '@/push-platform';
import { usePushSettings } from '@/push-settings';
import { useData, useSession } from '@/state';

export const choices = [
  { key: 'friendActivity', label: 'Friend activity', detail: 'New and accepted friend requests' },
  { key: 'roundInvites', label: 'Round invites', detail: 'Invitations and voting reminders from hosts' },
  { key: 'roundUpdates', label: 'Round and moderation updates', detail: 'Round delivery, voting milestones, moderation decisions, and appeal results' },
] as const;

type Preference = (typeof choices)[number]['key'];
type Preferences = Partial<Record<Preference, boolean>>;
type LoadState = 'loading' | 'ready' | 'load-error' | 'checking' | 'unconfirmed';

export function useNotificationPreferences() {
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
  const [unconfirmed, setUnconfirmed] = useState<Preference[]>([]);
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
          const value = saved[key];
          if (value !== undefined && value !== requested) {
            errors[key] = `This setting is still ${value ? 'on' : 'off'}. Try the switch again to change it.`;
          }
        }
        uncertain.current.clear();
        setUnconfirmed([]);
        setPreferenceErrors(previous => ({ ...previous, ...errors }));
      }
    } catch (cause) {
      if (request.signal.aborted) return;
      if (accessDenialStatus(cause)) {
        uncertain.current.clear();
        setUnconfirmed([]);
        setPreferenceErrors({});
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
    if (preferences?.[key] === undefined || loadState === 'loading' || loadState === 'load-error' ||
      active.has(key) || uncertain.current.has(key)) return;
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
        setUnconfirmed([...uncertain.current.keys()]);
        setLoadState('checking');
      } else if (status === 401 || status === 403 || status === 404) {
        writes.current = new Map();
        uncertain.current.clear();
        setSaving({});
        setUnconfirmed([]);
        setPreferenceErrors({});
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

  function openSettings() {
    setPhoneError(undefined);
    void openPushSettings().catch(() => setPhoneError('Open Settings on your phone to allow notifications.'));
  }

  return {
    preferences, saving, preferenceErrors, unconfirmed, loadState, load, toggle, phone, phoneAction, phoneBusy,
    changePhone, phoneError, openSettings, signedIn: Boolean(sessionId || demoMode),
  };
}
