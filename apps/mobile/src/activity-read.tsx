import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { addNetworkStateListener } from 'expo-network';
import { randomUUID } from 'expo-crypto';
import { ResponseError } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { useSession } from '@/state';
import { useFocusedReload } from '@/use-focused-reload';
import { foregroundPush } from '@/foreground-notifications';

const ActivityReadContext = createContext<{
  markRead: (id: string) => void;
  revision: number;
  beginInboxVisit: () => string;
  claimInboxVisit: (visit: string) => boolean;
} | null>(null);

export function ActivityReadProvider({ children }: PropsWithChildren) {
  const { sessionId, demoMode } = useSession();
  const queue = useRef(new Set<string>());
  const pendingInboxVisit = useRef<string>(undefined);
  const beginInboxVisit = useCallback(() => {
    const visit = randomUUID();
    pendingInboxVisit.current = visit;
    return visit;
  }, []);
  const claimInboxVisit = useCallback((visit: string) => {
    if (pendingInboxVisit.current !== visit) return false;
    pendingInboxVisit.current = undefined;
    return true;
  }, []);
  const flush = useRef<() => void>(undefined);
  const [revision, setRevision] = useState(0);
  const markRead = useCallback((id: string) => {
    if (!sessionId || demoMode || !isApiSessionCurrent(sessionId)) return;
    queue.current.add(id);
    flush.current?.();
  }, [sessionId, demoMode]);

  useEffect(() => {
    if (!sessionId || demoMode) return;
    const client = api.clients(sessionId).activity;
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    async function send() {
      if (running || signal.aborted || AppState.currentState !== 'active') return;
      running = true;
      let changed = false;
      try {
        for (const id of queue.current) {
          if (signal.aborted || AppState.currentState !== 'active') break;
          try {
            await client.markActivityRead({ id }, { signal });
            if (signal.aborted) break;
            changed = true;
          } catch (error) {
            if (signal.aborted || !(error instanceof ResponseError)
              || ![400, 403, 404].includes(error.response.status)) break;
          }
          queue.current.delete(id);
        }
      } finally {
        running = false;
        if (changed && !signal.aborted) setRevision(value => value + 1);
      }
    }
    flush.current = () => { void send(); };
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void send(); });
    const network = addNetworkStateListener(state => { if (state.isConnected) void send(); });
    const arrival = foregroundPush.subscribe(sessionId, () => { setRevision(value => value + 1); });
    void send();
    return () => {
      controller.abort();
      flush.current = undefined;
      foreground.remove();
      network.remove();
      arrival();
    };
  }, [sessionId, demoMode]);

  return <ActivityReadContext.Provider value={{ markRead, revision, beginInboxVisit, claimInboxVisit }}>{children}</ActivityReadContext.Provider>;
}

export function useActivityRead() {
  const context = useContext(ActivityReadContext);
  if (!context) throw new Error('ActivityReadProvider is missing');
  return context;
}

export function useMarkActivityAfterLoad(id: string | undefined, loaded: boolean) {
  const { markRead } = useActivityRead();
  const { sessionId } = useSession();
  const marked = useRef<string>(undefined);
  useEffect(() => {
    if (!sessionId || !id || !loaded) return;
    const key = `${sessionId}:${id}`;
    if (marked.current === key) return;
    marked.current = key;
    markRead(id);
  }, [sessionId, id, loaded, markRead]);
}

export function useActivityUnreadCount() {
  const { sessionId, demoMode, user } = useSession();
  const enabled = Boolean(user?.username) && !demoMode;
  const { revision } = useActivityRead();
  const [snapshot, setSnapshot] = useState<{ sessionId: string; count: number }>();
  const reload = useFocusedReload(useCallback(() => {
    if (!sessionId || !enabled) return;
    const session = sessionId;
    const client = api.clients(session).activity;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function pause() {
      request?.abort();
      clearTimeout(timer);
    }
    async function refresh() {
      pause();
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      try {
        const { unreadCount } = await client.getActivityUnreadCount({ includeAllVotesIn: true, includeRoundDelivery: true }, { signal });
        if (!signal.aborted) setSnapshot({ sessionId: session, count: unreadCount });
      } catch (error) {
        if (!signal.aborted && error instanceof ResponseError && [401, 403, 404].includes(error.response.status)) {
          setSnapshot(undefined);
        }
      } finally {
        if (!signal.aborted && AppState.currentState === 'active') timer = setTimeout(() => void refresh(), 30_000);
      }
    }
    if (AppState.currentState === 'active' || AppState.currentState === null) void refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); else pause(); });
    return () => { pause(); listener.remove(); };
  }, [sessionId, enabled]));
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    reload();
  }, [revision, reload]);
  return enabled && snapshot && snapshot.sessionId === sessionId ? snapshot.count : 0;
}
