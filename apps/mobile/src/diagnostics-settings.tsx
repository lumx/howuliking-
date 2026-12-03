import AsyncStorage from '@react-native-async-storage/async-storage';
import { ResponseError } from '@howuliking/api-client';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { diagnosticsApi, isApiSessionCurrent } from '@/api';
import { nextDiagnosticBatch, startDiagnosticSharing, stopDiagnosticSharing, type DiagnosticScope } from '@/diagnostic-events';
import { useSession } from '@/state';

type Settings = {
  enabled: boolean;
  ready: boolean;
  loadError: boolean;
  refresh(): void;
  setEnabled(value: boolean): Promise<void>;
};

const Context = createContext<Settings | undefined>(undefined);
const noticeVersion = 1;
const consent = (enabled: boolean) => ({ diagnosticsConsent: { enabled, noticeVersion } });
// A provider can restart before an offline withdrawal can be persisted or confirmed.
const withdrawals = new Set<string>();

export function DiagnosticsProvider({ children }: PropsWithChildren) {
  const { user, sessionId, demoMode } = useSession();
  const key = user && !demoMode ? `diagnostics.withdrawal.${user.id}` : undefined;
  const identity = key && sessionId ? JSON.stringify([key, sessionId]) : undefined;
  const [enabled, setEnabled] = useState(false);
  const [readyFor, setReadyFor] = useState<string>();
  const [errorFor, setErrorFor] = useState<string>();
  const change = useRef<Settings['setEnabled']>(undefined);
  const refresh = useRef<Settings['refresh']>(undefined);

  useEffect(() => {
    if (!key || !sessionId || !identity) return;
    const client = diagnosticsApi(sessionId);
    const lifecycle = new AbortController();
    const active = () => !lifecycle.signal.aborted && isApiSessionCurrent(sessionId);
    let scope: DiagnosticScope | undefined;
    let running = false;
    let updating = false;
    let revision = 0;
    let pendingWithdrawal = withdrawals.has(key);
    let withdrawing: Promise<void> | undefined;
    let needsRead = true;

    function apply(value: boolean) {
      if (!active()) return;
      if (value && !scope) scope = startDiagnosticSharing();
      if (!value && scope) {
        stopDiagnosticSharing(scope);
        scope = undefined;
      }
      setEnabled(value);
    }

    function withdraw() {
      withdrawing ??= (async () => {
        if (!active()) return;
        await AsyncStorage.setItem(key!, 'pending').catch(() => {});
        if (!active()) return;
        await client.setDiagnosticsConsent(consent(false), { signal: lifecycle.signal });
        if (!active()) return;
        await AsyncStorage.removeItem(key!);
        if (!active()) return;
        withdrawals.delete(key!);
        pendingWithdrawal = false;
      })().finally(() => { withdrawing = undefined; });
      return withdrawing;
    }

    async function sync() {
      if (running || updating || !active() || AppState.currentState !== 'active') return;
      running = true;
      const currentRevision = revision;
      try {
        const storedWithdrawal = !pendingWithdrawal && needsRead && await AsyncStorage.getItem(key!);
        if (!active() || currentRevision !== revision) return;
        if (storedWithdrawal) {
          pendingWithdrawal = true;
          withdrawals.add(key!);
        }
        if (!(await getNetworkStateAsync()).isConnected || !active() || AppState.currentState !== 'active') {
          if (active() && currentRevision === revision && needsRead) setErrorFor(identity);
          return;
        }
        if (currentRevision !== revision) return;
        if (pendingWithdrawal) {
          apply(false);
          await withdraw();
        }
        if (needsRead) {
          const value = await client.getDiagnosticsConsent({ signal: lifecycle.signal });
          if (!active() || currentRevision !== revision) return;
          apply(!pendingWithdrawal && value.noticeVersion === noticeVersion && value.enabled);
          needsRead = false;
          setReadyFor(identity);
          setErrorFor(undefined);
        }
        const current = scope;
        if (!current || !active()) return;
        const batch = nextDiagnosticBatch(current);
        if (!batch) return;
        const upload = new AbortController();
        current.upload = upload;
        current.nextUploadAt = Date.now() + 60_000;
        try {
          await client.submitMobileDiagnostics({ mobileDiagnosticBatch: batch }, { signal: upload.signal });
          current.batch = undefined;
        } catch (failure) {
          const status = failure instanceof ResponseError ? failure.response.status : undefined;
          if ((status === 401 || status === 403) && currentRevision === revision) {
            apply(false);
            needsRead = true;
          } else if (status === 429) {
            current.batch = undefined;
            current.events.length = 0;
            current.nextUploadAt = Date.now() + 24 * 60 * 60_000;
          } else if (status && status >= 400 && status < 500) {
            current.batch = undefined;
          }
        } finally {
          current.upload = undefined;
        }
      } catch {
        if (active() && currentRevision === revision && needsRead) setErrorFor(identity);
      } finally {
        running = false;
      }
    }

    change.current = async (next) => {
      if (!active() || updating) return;
      updating = true;
      revision++;
      try {
        if (!next) {
          apply(false);
          pendingWithdrawal = true;
          withdrawals.add(key);
          await withdraw();
          return;
        }
        if (pendingWithdrawal) await withdraw();
        await client.setDiagnosticsConsent(consent(true), { signal: lifecycle.signal });
        if (active()) apply(true);
      } finally {
        updating = false;
      }
    };

    refresh.current = () => { void sync(); };
    void sync();
    const interval = setInterval(() => { void sync(); }, 15_000);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
      else scope?.upload?.abort();
    });
    const network = addNetworkStateListener((state) => { if (state.isConnected) void sync(); });
    return () => {
      clearInterval(interval);
      foreground.remove();
      network.remove();
      lifecycle.abort();
      if (scope) stopDiagnosticSharing(scope);
      change.current = undefined;
      refresh.current = undefined;
    };
  }, [identity, key, sessionId]);

  const ready = Boolean(identity && readyFor === identity);
  const loadError = Boolean(identity && errorFor === identity);
  return <Context.Provider value={{ enabled: ready && enabled, ready, loadError, refresh: () => refresh.current?.(),
    setEnabled: async (value) => { await change.current?.(value); } }}>
    {children}
  </Context.Provider>;
}

export function useDiagnosticSettings() {
  const settings = useContext(Context);
  if (!settings) throw new Error('Diagnostic settings are unavailable.');
  return settings;
}
