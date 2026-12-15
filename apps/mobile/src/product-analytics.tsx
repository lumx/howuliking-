import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Platform, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { addNetworkStateListener } from 'expo-network';
import { ProductAnalyticsApi, ResponseError, type ProductChoice, type ProductEvent } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import type { NotificationContext, NotificationTap } from '@/push-open';
import { AppDialog, Button, Notice } from '@/design-system/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

type RecordStep = (name: ProductEvent['name'], roundId?: string, visitId?: string, notification?: NotificationContext, occurredAt?: Date) => void;
const idle = () => {};
const noGrant = (): string | undefined => undefined;
// Keep withdrawals across session refreshes even while the device cannot write its retry marker.
const withdrawals = new Map<string, string>();
type Controls = { currentGrant: () => string | undefined; choice?: ProductChoice; pending: boolean; busy: boolean; error: string;
  decide: (enabled: boolean) => void; record: RecordStep; begin: () => RecordStep; refresh: () => void };
type AnalyticsStatus = Pick<Controls, 'choice' | 'pending' | 'busy' | 'error'>;
const initialStatus: AnalyticsStatus = { pending: false, busy: false, error: '' };
const inactiveControls = { currentGrant: noGrant, decide: idle, record: idle, begin: () => idle, refresh: idle };
const Context = createContext<Controls>({ currentGrant: noGrant, pending: false, busy: false, error: '', decide: idle, record: idle, begin: () => idle, refresh: idle });
export const useProductAnalytics = () => useContext(Context);
const analyticsSections = [
  ['What we measure', 'We use self-hosted Umami to measure selected actions, your app version and platform, completed rounds and votes. This helps us improve round creation, voting speed and feature choices.'],
  ['Notifications and templates', 'Across your phones, we measure which notification types the push service accepts, which you open and whether invites lead to a usable ballot or vote. Publishing a round with a listed template adds to its public use count.'],
  ['Your choice', 'Linked events last up to 90 days. We keep your contribution total until you withdraw. Turn off Product analytics in Settings and privacy to erase linked analytics across your phones. All features work either way.'],
];

export function AnalyticsNotice() {
  const styles = useStyles();
  return <>{analyticsSections.map(([title, copy]) => <Text key={title} style={styles.body}>
    <Text style={styles.heading}>{title}</Text>{'\n'}{copy}
  </Text>)}</>;
}

export function ProductAnalyticsProvider({ children, tap, consumed }: PropsWithChildren<{ tap?: NotificationTap; consumed: (tap: NotificationTap) => void }>) {
  const { sessionId, sessionAccountId, demoMode } = useSession();
  const identity = !demoMode && sessionId && sessionAccountId ? JSON.stringify([sessionId, sessionAccountId]) : undefined;
  const [status, setStatus] = useState<{ identity: string; value: AnalyticsStatus }>();
  const { choice, pending, busy, error } = status && status.identity === identity ? status.value : initialStatus;
  const controls = useRef<Omit<Controls, keyof AnalyticsStatus> & { identity?: string }>(inactiveControls);
  const record = useCallback<RecordStep>((...args) => controls.current.record(...args), []);
  const begin = useCallback(() => controls.current.begin(), []);
  const currentGrant = useCallback(() => controls.current.currentGrant(), []);
  const decide = useCallback((enabled: boolean) => {
    if (controls.current.identity === identity) controls.current.decide(enabled);
  }, [identity]);
  const refresh = useCallback(() => {
    if (controls.current.identity === identity) controls.current.refresh();
  }, [identity]);
  useEffect(() => {
    if (!identity || !sessionAccountId || !sessionId) return;
    const show = (change: Partial<AnalyticsStatus>) => setStatus(previous => ({
      identity, value: { ...(previous?.identity === identity ? previous.value : initialStatus), ...change },
    }));
    const client = new ProductAnalyticsApi(createApiConfiguration({ sessionId, deadlineMs: 5000 }));
    const key = 'product.withdraw.' + sessionAccountId;
    const abort = new AbortController();
    const active = () => !abort.signal.aborted && isApiSessionCurrent(sessionId);
    const options = { signal: abort.signal };
    let value: ProductChoice | undefined;
    let stopped = false;
    let fetching = 0;
    let updating = false;
    let sending = false;
    let activeDay = '';
    const queue: ProductEvent[] = [];
    const apply = (result: ProductChoice, change: Partial<AnalyticsStatus>) => {
      if (result.revision !== value?.revision || !result.available || !result.enabled) {
        queue.length = 0;
        activeDay = '';
      }
      value = result;
      show({ ...change, choice: result });
    };
    async function flush() {
      if (sending || stopped || !active()) return;
      sending = true;
      try {
        while (queue.length && active() && !stopped) {
          const event = queue[0];
          try { await client.recordProductEvent({ productEvent: event }, options); }
          catch (failure) {
            if (!(failure instanceof ResponseError) || [408, 429].includes(failure.response.status) || failure.response.status >= 500) return;
            if (failure.response.status === 403) { queue.length = 0; void refresh(); return; }
          }
          if (queue[0] === event) queue.shift();
        }
      } finally { sending = false; }
    }
    const capture: RecordStep = (name, roundId, visitId, notification, occurredAt = new Date()) => {
      if (!active() || stopped || !value?.available || !value.enabled || !value.revision || queue.length >= 50) return;
      queue.push({ id: randomUUID(), revision: value.revision, name, roundId, visitId, ...notification, occurredAt,
        build: Constants.expoConfig?.version ?? '0.0.0', platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID' });
      void flush();
    };
    function activeVisit() {
      const day = new Date().toISOString().slice(0,10);
      if (value?.available && value.enabled && !stopped && activeDay !== day) {
        activeDay = day;
        capture('APP_ACTIVE');
      }
    }
    async function refresh() {
      if (!active() || updating || AppState.currentState !== 'active') return;
      const read = ++fetching;
      try {
        const marker = withdrawals.get(key) ?? await AsyncStorage.getItem(key);
        if (!active() || read !== fetching) return;
        if (marker) {
          stopped = true; show({ pending: true });
          if (withdrawals.has(key)) await AsyncStorage.setItem(key, marker).catch(() => {});
          if (!active() || read !== fetching) return;
          withdrawals.set(key, marker);
        }
        let latest = await client.getProductAnalytics(options);
        if (!active() || read !== fetching) return;
        if (marker) {
          if ((latest.revision ?? 'first') === marker) {
            latest = await client.setProductAnalytics({ productDecision: { enabled: false, noticeVersion: 3,
              revision: latest.revision } }, options);
          }
          if (!active() || read !== fetching) return;
          await AsyncStorage.removeItem(key);
          if (!active() || read !== fetching) return;
          withdrawals.delete(key);
        }
        if (!active() || read !== fetching) return;
        stopped = false; apply(latest, { pending: false, error: '' }); activeVisit(); void flush();
      } catch { if (active() && read === fetching) show({ error: 'Couldn’t confirm the analytics choice. Retry when connected.' }); }
    }
    async function decide(enabled: boolean) {
      if (!value || !active() || updating || (enabled && withdrawals.has(key))) return;
      updating = true; fetching++; show({ busy: true, error: '' });
      stopped = true; queue.length = 0;
      try {
        if (!enabled) {
          const marker = value.revision ?? 'first';
          withdrawals.set(key, marker);
          show({ pending: true });
          await AsyncStorage.setItem(key, marker).catch(() => {});
        }
        const next = await client.setProductAnalytics({ productDecision: { enabled, noticeVersion: 3,
          revision: value.revision } }, options);
        if (!active()) return;
        await AsyncStorage.removeItem(key);
        if (!active()) return;
        withdrawals.delete(key);
        apply(next, { pending: false }); stopped = false; activeVisit();
      } catch {
        if (active()) show({ error: 'Couldn’t confirm the analytics choice. Retry when connected.' });
      } finally {
        updating = false;
        if (active()) { show({ busy: false }); void refresh(); }
      }
    }
    const grant = () => active() && value?.available && value.enabled && !stopped ? value.revision : undefined;
    const begin = (): RecordStep => {
      const revision = grant();
      return revision ? (...args) => { if (value?.revision === revision) capture(...args); } : idle;
    };
    controls.current = { identity, currentGrant: grant, record: capture, begin, decide, refresh };
    void refresh();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    const network = addNetworkStateListener(state => { if (state.isConnected) void refresh(); });
    return () => { abort.abort(); queue.length = 0; controls.current = inactiveControls;
      foreground.remove(); network.remove(); };
  }, [identity, sessionAccountId, sessionId]);
  // A native cold-start tap may precede the first authenticated choice read. Routing proceeds immediately.
  useEffect(() => {
    if (!tap || (!choice && !pending && !demoMode)) return;
    if (choice?.enabled && choice.available && !pending) {
      const { occurredAt, ...notification } = tap;
      record('PUSH_OPEN', undefined, undefined, notification, occurredAt);
    }
    consumed(tap);
  }, [tap, choice, pending, demoMode, record, consumed]);
  return <Context.Provider value={{ choice, pending, busy, error, record, begin, currentGrant, decide, refresh }}>
    {children}
    {choice?.available && !choice.decided && !pending && <AppDialog title="Share beta product analytics?"
      onClose={() => decide(false)} closeLabel="Continue without">
      <AnalyticsNotice />
      <Notice message={error} />
      <Button variant="ghost" label="Allow analytics" disabled={busy} onPress={() => decide(true)} />
    </AppDialog>}
  </Context.Provider>;
}
const useStyles = themedStyles(colors => ({
  body: { ...typography.body, color: colors.ink, marginBottom: spacing.md },
  heading: { ...typography.item, color: colors.ink },
}));
