import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { addNetworkStateListener } from 'expo-network';
import { randomUUID } from 'expo-crypto';
import { ResponseError } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { useSession } from '@/state';
import { foregroundPush } from '@/foreground-notifications';
import { backgroundRetryAt, staggeredPollMs } from '@/client-policy';

const unreadCountPollMs = 30_000;
const unreadCountCoalesceMs = 150;

type ReadAttempt = { failures: number; retryAt: number };
type ReadStatus = 'pending' | 'failed';

const ActivityReadContext = createContext<{
  markRead: (id: string) => void;
  readStatuses?: Record<string, ReadStatus>;
  revision: number;
  beginInboxVisit: () => string;
  claimInboxVisit: (visit: string) => (() => void) | undefined;
} | null>(null);

export function ActivityReadProvider({ children }: PropsWithChildren) {
  const { sessionId, demoMode } = useSession();
  const pendingReads = useRef(new Map<string, ReadAttempt>());
  useLayoutEffect(() => { pendingReads.current = new Map(); }, [sessionId, demoMode]);
  const pendingInboxVisit = useRef<{ id: string; sessionId?: string; claimed: boolean }>(undefined);
  const beginInboxVisit = useCallback(() => {
    const visit = randomUUID();
    pendingInboxVisit.current = { id: visit, sessionId, claimed: false };
    return visit;
  }, [sessionId]);
  const claimInboxVisit = useCallback((visit: string) => {
    const pending = pendingInboxVisit.current;
    if (!sessionId || pending?.sessionId !== sessionId || pending.id !== visit || pending.claimed) return;
    pending.claimed = true;
    return () => { pending.claimed = false; };
  }, [sessionId]);
  const flush = useRef<() => void>(undefined);
  const [revision, setRevision] = useState(0);
  const [statuses, setStatuses] = useState<{ sessionId: string; items: Record<string, ReadStatus> }>();
  const setReadStatus = useCallback((id: string, status?: ReadStatus) => {
    if (!sessionId) return;
    setStatuses(current => {
      const items = { ...(current?.sessionId === sessionId ? current.items : undefined) };
      if (status) items[id] = status;
      else delete items[id];
      return { sessionId, items };
    });
  }, [sessionId]);

  const markRead = useCallback((id: string) => {
    const queue = pendingReads.current;
    if (!sessionId || demoMode || !isApiSessionCurrent(sessionId) || queue.has(id)) return;
    queue.set(id, { failures: 0, retryAt: 0 });
    setReadStatus(id, 'pending');
    flush.current?.();
  }, [sessionId, demoMode, setReadStatus]);

  useEffect(() => {
    if (!sessionId || demoMode) return;
    const queue = pendingReads.current;
    const client = api.clients(sessionId).activity;
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    let rateLimitedUntil = 0;
    const isCurrent = () => !signal.aborted && pendingReads.current === queue;
    const inForeground = () => AppState.currentState === 'active' || AppState.currentState === null;

    function schedule() {
      clearTimeout(timer);
      if (!isCurrent() || !inForeground() || !queue.size) return;
      let firstRetry = Infinity;
      for (const attempt of queue.values()) firstRetry = Math.min(firstRetry, attempt.retryAt);
      timer = setTimeout(() => void send(), Math.min(2_147_483_647, Math.max(firstRetry, rateLimitedUntil) - Date.now()));
    }

    async function send() {
      if (running || !isCurrent() || !inForeground()) return;
      running = true;
      clearTimeout(timer);
      try {
        for (const [id, attempt] of queue) {
          if (!isCurrent() || !inForeground() || rateLimitedUntil > Date.now()) break;
          if (attempt.retryAt > Date.now()) continue;
          try {
            await client.markActivityRead({ id }, { signal });
            if (!isCurrent()) break;
            queue.delete(id);
            setReadStatus(id);
            setRevision(value => value + 1);
          } catch (error) {
            if (!isCurrent()) break;
            const problem = await describeApiError(error, 'Couldn’t mark the notification as read.');
            if (!isCurrent()) break;
            const wait = (problem.retryAfterSeconds ?? (problem.status === 429 ? 5 : 0)) * 1_000;
            if (wait) rateLimitedUntil = Date.now() + wait;
            if ((wait || writeOutcomeUncertain(problem.status)) && attempt.failures < 2) {
              attempt.retryAt = Date.now() + (wait || 1_000 * 2 ** attempt.failures);
              attempt.failures++;
            } else {
              queue.delete(id);
              setReadStatus(id, 'failed');
            }
          }
        }
      } finally {
        running = false;
        schedule();
      }
    }
    flush.current = () => { void send(); };
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void send();
      else clearTimeout(timer);
    });
    const network = addNetworkStateListener(state => { if (state.isConnected) void send(); });
    const arrival = foregroundPush.subscribe(sessionId, () => { setRevision(value => value + 1); });
    void send();
    return () => {
      controller.abort();
      clearTimeout(timer);
      flush.current = undefined;
      foreground.remove();
      network.remove();
      arrival();
    };
  }, [sessionId, demoMode, setReadStatus]);

  return <ActivityReadContext.Provider value={{ markRead, readStatuses: statuses && !demoMode && statuses.sessionId === sessionId ? statuses.items : undefined,
    revision, beginInboxVisit, claimInboxVisit }}>{children}</ActivityReadContext.Provider>;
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
  const invalidateCount = useRef<() => void>(undefined);
  const backoff = useRef<{ sessionId: string; until: number }>(undefined);
  useFocusEffect(useCallback(() => {
    if (!sessionId || !enabled) return;
    const session = sessionId;
    const client = api.clients(session).activity;
    let request: AbortController | undefined;
    let poll: ReturnType<typeof setTimeout> | undefined;
    let burst: ReturnType<typeof setTimeout> | undefined;
    let invalidated = false;
    const inForeground = () => AppState.currentState === 'active' || AppState.currentState === null;

    function retryDelay() {
      const limit = backoff.current;
      return limit?.sessionId === session ? Math.max(0, limit.until - Date.now()) : 0;
    }

    function schedule(delay: number, run: () => void) {
      return setTimeout(run, Math.min(2_147_483_647, Math.max(delay, retryDelay())));
    }

    function pause() {
      request?.abort();
      request = undefined;
      clearTimeout(poll);
      clearTimeout(burst);
      burst = undefined;
      invalidated = false;
    }

    function queueRefresh() {
      if (!inForeground() || invalidated) return;
      invalidated = true;
      burst = schedule(unreadCountCoalesceMs, () => {
        burst = undefined;
        void refresh();
      });
    }

    async function refresh() {
      if (request || !inForeground()) return;
      clearTimeout(poll);
      if (retryDelay()) {
        poll = schedule(0, () => void refresh());
        return;
      }
      clearTimeout(burst);
      burst = undefined;
      invalidated = false;
      request = new AbortController();
      const { signal } = request;
      try {
        const { unreadCount } = await client.getActivityUnreadCount({ includeAllVotesIn: true, includeRoundDelivery: true, includeApprovals: true, includeModeration: true, includeDataExports: true }, { signal });
        if (!signal.aborted) setSnapshot({ sessionId: session, count: unreadCount });
      } catch (error) {
        if (!signal.aborted && error instanceof ResponseError) {
          const { status } = error.response;
          if (status === 401 || status === 403 || status === 404) setSnapshot(undefined);
          else if (status === 429 || status === 503) {
            const { retryAfterSeconds } = await describeApiError(error, 'Couldn’t load the notification count.');
            if (!signal.aborted && retryAfterSeconds) {
              backoff.current = { sessionId: session, until: backgroundRetryAt(retryAfterSeconds) };
            }
          }
        }
      } finally {
        if (!signal.aborted) {
          request = undefined;
          // A newer event may have committed after the response snapshot was taken.
          if (invalidated && burst === undefined) void refresh();
          else poll = schedule(staggeredPollMs(unreadCountPollMs), () => void refresh());
        }
      }
    }
    invalidateCount.current = queueRefresh;
    if (inForeground()) void refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); else pause(); });
    return () => { invalidateCount.current = undefined; pause(); listener.remove(); };
  }, [sessionId, enabled]));
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    invalidateCount.current?.();
  }, [revision]);
  return enabled && snapshot && snapshot.sessionId === sessionId ? snapshot.count : 0;
}
