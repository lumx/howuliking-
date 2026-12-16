import { addNetworkStateListener } from 'expo-network';
import { AppState } from 'react-native';
import { staggeredPollMs } from '@/client-policy';
import { foregroundPush } from '@/foreground-notifications';

type Reader = { read: () => void; pause: () => void };
type Entry = {
  readers: Set<Reader>;
  sessionId: string;
  timer?: ReturnType<typeof setTimeout>;
};

// The owner has the same lifetime as the account's QueryClient. One observer
// can refresh or cancel the shared query on behalf of all its focused readers.
export function createDirectorySync() {
  const entries = new Map<string, Entry>();
  const pushes = new Map<string, () => void>();
  let stopListening: (() => void) | undefined;
  let offline = false;

  function pauseTimer(entry: Entry) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
  }

  function wake(entry: Entry, refresh = true) {
    if (offline || (AppState.currentState !== null && AppState.currentState !== 'active')) return;
    if (refresh) entry.readers.values().next().value?.read();
    if (entry.timer === undefined && entry.readers.size) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        wake(entry);
      }, staggeredPollMs(15_000));
    }
  }

  function listen() {
    const app = AppState.addEventListener('change', state => {
      for (const entry of entries.values()) {
        if (state === 'active') wake(entry);
        else {
          pauseTimer(entry);
          entry.readers.values().next().value?.pause();
        }
      }
    });
    const network = addNetworkStateListener(({ isConnected }) => {
      if (isConnected === undefined || offline === !isConnected) return;
      offline = !isConnected;
      for (const entry of entries.values()) {
        if (offline) pauseTimer(entry);
        else wake(entry);
      }
    });
    return () => {
      app.remove();
      network.remove();
      offline = false;
    };
  }

  return function observe(key: string, sessionId: string, reader: Reader) {
    const entry = entries.get(key) ?? { sessionId, readers: new Set<Reader>() };
    entries.set(key, entry);
    entry.readers.add(reader);
    stopListening ??= listen();
    if (!pushes.has(sessionId)) {
      pushes.set(sessionId, foregroundPush.subscribe(sessionId, ({ notificationKind }) => {
        if (notificationKind !== 'FRIEND_REQUEST' && notificationKind !== 'FRIEND_ACCEPTED') return;
        for (const item of entries.values()) if (item.sessionId === sessionId) wake(item);
      }));
    }
    wake(entry, false);
    return () => {
      entry.readers.delete(reader);
      if (entry.readers.size) return;
      pauseTimer(entry);
      entries.delete(key);
      if (![...entries.values()].some(item => item.sessionId === sessionId)) {
        pushes.get(sessionId)?.();
        pushes.delete(sessionId);
      }
      if (!entries.size) {
        stopListening?.();
        stopListening = undefined;
      }
    };
  };
}
