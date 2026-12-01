import { addNetworkStateListener } from 'expo-network';
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { Button } from '@/components/ui';
import { AppDialog } from '@/components/dialog';
import { useSession } from '@/state';
import { cleanSignedOutPhone, phoneSubscription, type PhoneState } from '@/push';
import { firebasePush, pushEnabled } from '@/push-platform';

type Controls = { state: PhoneState; sync: (enabled?: boolean) => Promise<void> };
const idle: Controls = { state: 'unavailable', sync: async () => {} };
const Context = createContext<Controls>(idle);

export function PushSettingsProvider({ children }: PropsWithChildren) {
  const { user, sessionId, providerSessionId, sessionAccountId, sessionError, loading } = useSession();
  const profileReady = Boolean(user?.username);
  // A verified identity can withdraw even when its profile could not be loaded.
  const owner = profileReady || sessionError ? sessionAccountId : undefined;
  const subscription = useRef<ReturnType<typeof phoneSubscription>>(undefined);
  const [result, setResult] = useState<{ session: string; state: PhoneState }>();
  const [offer, setOffer] = useState<{ session: string; enable: () => void }>();
  useEffect(() => {
    if (loading) return;
    if (!sessionId) {
      if (sessionError) return;
      const cleanup = () => { void cleanSignedOutPhone().catch(() => {}); };
      cleanup();
      const network = addNetworkStateListener(state => { if (state.isConnected) cleanup(); });
      return () => network.remove();
    }
    if (!owner || !providerSessionId) return;
    let active = true;
    const phone = phoneSubscription(owner, providerSessionId, sessionId, state => setResult({ session: sessionId, state }));
    subscription.current = phone;
    const offer = profileReady ? () => setOffer({ session: sessionId, enable: () => void phone.sync(true) }) : undefined;
    const refresh = () => {
      if (AppState.currentState === 'active') void phone.sync(undefined, offer);
    };
    refresh();
    const foreground = AppState.addEventListener('change', refresh);
    const network = addNetworkStateListener(state => { if (state.isConnected) refresh(); });
    let unsubscribe: (() => void) | undefined;
    if (firebasePush) void import('@react-native-firebase/messaging').then(({ getMessaging, onTokenRefresh }) => {
      if (active) unsubscribe = onTokenRefresh(getMessaging(), () => void phone.sync());
    }).catch(() => {});
    return () => {
      active = false;
      phone.close();
      foreground.remove();
      network.remove();
      unsubscribe?.();
      subscription.current = undefined;
    };
  }, [loading, owner, profileReady, providerSessionId, sessionError, sessionId]);
  const state = pushEnabled && owner && sessionId ? (result?.session === sessionId ? result.state : 'loading') : 'unavailable';
  return <Context.Provider value={{ state, sync: (enabled) => subscription.current?.sync(enabled) ?? Promise.resolve() }}>
    {children}
    {owner && offer && offer.session === sessionId &&
      <AppDialog title="Turn on notifications for this account on this phone?" closeLabel="Keep off"
        onClose={() => setOffer(undefined)}>
        <Button label="Turn on notifications" onPress={() => {
          setOffer(undefined);
          offer.enable();
        }} />
      </AppDialog>}
  </Context.Provider>;
}

export const usePushSettings = () => useContext(Context);
