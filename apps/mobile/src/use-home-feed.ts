import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  ActivityApi, FetchError, ResponseError, RoundsApi, type ActivityItem, type ListActivityFeedViewEnum, type ListRoundsRequest,
  type RoundCard,
} from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { describeApiError } from '@/api-errors';
import { ApiSessionError } from '@/api-transport';
import { defaultRoundFilters, type HomeView, type RoundFilters } from '@/components/feed-filters';
import { FeedPageError, feedItems, updateFeedPages, type FeedPage } from '@/feed-pages';
import { useSession } from '@/state';
import { useRoundUpload } from '@/round-upload';

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

export type ActivityView = 'active' | 'notifications' | 'submitted';
type FeedView = HomeView | ActivityView;
type FeedItem = RoundCard | ActivityItem;
type FeedPageMode = 'refresh' | 'poll' | 'more';
type FeedWindow = {
  key: string;
  pages?: FeedPage<FeedItem>[];
  error?: { message: string; mode: FeedPageMode };
};
type FeedWindows = Partial<Record<FeedView, FeedWindow>>;
type FeedSection = { title: string; data: FeedItem[] };

const activityViews: Record<ActivityView, ListActivityFeedViewEnum> = {
  active: 'ACTIVE_VOTING',
  notifications: 'NOTIFICATIONS',
  submitted: 'SUBMITTED_VOTES',
};

export function useHomeFeed(view: FeedView, roundFilters = defaultRoundFilters) {
  const { sessionId, demoMode } = useSession();
  const { roundId } = useRoundUpload();
  const [pendingKey, setPendingKey] = useState<string>();
  const [windows, setWindows] = useState<FeedWindows>({});
  const lastWindows = useRef<FeedWindows>({});
  const loading = useRef<AbortController>(undefined);
  const focus = useRef<AbortController>(undefined);
  const showingRounds = view === 'rounds';

  const effectiveFilters = showingRounds ? roundFilters : defaultRoundFilters;
  const { sort, includeHidden, year, month } = effectiveFilters;
  const filters = useMemo<ListRoundsRequest>(() => ({
    sort,
    includeHidden,
    month: sort === 'DATE' && year !== undefined && month !== undefined
      ? `${year}-${String(month + 1).padStart(2, '0')}` : undefined,
    year: sort === 'DATE' && month === undefined ? year : undefined,
    timeZone,
  }), [sort, includeHidden, year, month]);
  const key = JSON.stringify([sessionId, view, showingRounds ? filters : undefined]);
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), activity: new ActivityApi(configuration) };
  }, [sessionId]);

  const saveWindow = useCallback((next: FeedWindow, clearPrivateData = false) => {
    const updated = { ...(clearPrivateData ? {} : lastWindows.current), [view]: next };
    lastWindows.current = updated;
    setWindows(updated);
  }, [view]);

  const load = useCallback(async (mode: FeedPageMode, focusSignal?: AbortSignal) => {
    if (!sessionId || demoMode || !focusSignal || focusSignal.aborted || (mode !== 'refresh' && loading.current)) return;
    loading.current?.abort();
    const request = new AbortController();
    const { signal } = request;
    const abort = () => request.abort();
    focusSignal.addEventListener('abort', abort);
    loading.current = request;
    const isCurrent = () => loading.current === request && !signal.aborted;
    if (mode !== 'poll') setPendingKey(key);

    const cached = lastWindows.current[view];
    const previous = cached?.key === key ? cached.pages : undefined;
    const label = showingRounds ? 'rounds' : view === 'active' ? 'voting invites' : view === 'submitted' ? 'submitted votes' : 'notifications';
    try {
      const pages = await updateFeedPages<FeedItem>(previous ?? [], mode, (cursor, ifNoneMatch) => showingRounds
        ? fetchPage(() => clients.rounds.listRoundsRaw({ ...filters, cursor, ifNoneMatch }, { signal }))
        : fetchPage(() => clients.activity.listActivityFeedRaw({ view: activityViews[view], cursor, ifNoneMatch }, { signal })));
      if (isCurrent()) saveWindow({ key, pages });
    } catch (cause) {
      const partial = cause instanceof FeedPageError ? cause : undefined;
      const failure = partial ? partial.failure : cause;
      const more = mode === 'more' || Boolean(partial);
      const error = await describeApiError(failure, `Couldn’t load ${more ? 'more ' : ''}${label}.`);
      if (!isCurrent()) return;
      const denied = isAccessDenied(failure, error.status);
      const stale = !denied && !more && previous !== undefined;
      saveWindow({
        key,
        pages: denied ? undefined : partial?.pages ?? previous,
        error: {
          message: stale ? `This list may be out of date. ${error.message}` : error.message,
          mode: !denied && more ? 'more' : 'refresh',
        },
      }, denied);
    } finally {
      focusSignal.removeEventListener('abort', abort);
      if (loading.current === request) {
        loading.current = undefined;
        setPendingKey(undefined);
      }
    }
  }, [clients, demoMode, filters, key, saveWindow, sessionId, showingRounds, view]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    focus.current = controller;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      if (controller.signal.aborted || AppState.currentState !== 'active' || demoMode) return;
      timer = setTimeout(() => {
        void load('poll', controller.signal).finally(schedule);
      }, 30_000);
    };
    void load('refresh', controller.signal).finally(schedule);
    const listener = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') void load('poll', controller.signal).finally(schedule);
    });
    return () => {
      controller.abort();
      focus.current = undefined;
      loading.current = undefined;
      clearTimeout(timer);
      listener.remove();
    };
  }, [demoMode, load]));

  useEffect(() => {
    if (showingRounds && roundId) void load('refresh', focus.current?.signal);
  }, [load, roundId, showingRounds]);

  const changeVisibility = async (round: RoundCard) => {
    const signal = focus.current?.signal;
    if (!signal || signal.aborted) return;
    try {
      await clients.rounds.setRoundHidden({ id: round.id, hiddenInput: { hidden: !round.hidden } }, { signal });
      await load('refresh', signal);
    } catch (cause) {
      const error = await describeApiError(cause, 'Try again in a moment.');
      if (signal.aborted) return;
      if (isAccessDenied(cause, error.status)) {
        loading.current?.abort();
        loading.current = undefined;
        setPendingKey(undefined);
        saveWindow({ key, error: { message: error.message, mode: 'refresh' } }, true);
      } else {
        Alert.alert('Couldn’t update this round', error.message);
      }
    }
  };

  const current = windows[view]?.key === key && !demoMode ? windows[view] : undefined;
  const sections = useMemo<FeedSection[]>(() => {
    const items = feedItems(current?.pages ?? []);
    if (!items.length) return [];
    if (!showingRounds || (sort === 'DATE' && month !== undefined)) return [{ title: '', data: items }];
    const groups = new Map<string, RoundCard[]>();
    for (const round of items) {
      if ('kind' in round) continue;
      const label = heading(round, sort);
      const group = groups.get(label);
      if (group) group.push(round);
      else groups.set(label, [round]);
    }
    return [...groups].map(([title, data]) => ({ title, data }));
  }, [current, month, showingRounds, sort]);

  return {
    sections,
    listKey: key,
    error: current?.error?.message,
    hasData: Boolean(current?.pages),
    ready: demoMode || Boolean(current),
    pending: pendingKey === key,
    hasMore: Boolean(current?.pages?.at(-1)?.next),
    sessionId,
    refresh: () => { void load('refresh', focus.current?.signal); },
    retry: () => { void load(current?.error?.mode ?? 'refresh', focus.current?.signal); },
    loadMore: () => { void load('more', focus.current?.signal); },
    changeVisibility,
  };
}

function isAccessDenied(cause: unknown, status?: number) {
  const failure = cause instanceof FetchError ? cause.cause : cause;
  return failure instanceof ApiSessionError || status === 401 || status === 403 || status === 404;
}

async function fetchPage<T>(
  request: () => Promise<{ raw: Response; value(): Promise<{ items: T[]; nextCursor?: string | null }> }>,
): Promise<FeedPage<T> | undefined> {
  try {
    const response = await request();
    const page = await response.value();
    return { items: page.items, next: page.nextCursor ?? undefined, tag: response.raw.headers.get('ETag') ?? undefined };
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 304) return;
    throw error;
  }
}

function heading(round: RoundCard, sort: RoundFilters['sort']) {
  if (sort === 'DATE') return monthYear.format(round.openedAt);
  if (sort === 'COMPLETION') {
    if (round.invitedCount === 0) return 'No tracked invites';
    const percent = Math.floor(100 * round.votedCount / round.invitedCount);
    if (percent >= 100) return '100%';
    const lower = Math.floor(percent / 10) * 10;
    return `${lower}–${lower + 9}%`;
  }
  if (round.average == null) return 'No ratings yet';
  if (round.average === 5) return '5.0 stars';
  const lower = Math.floor(round.average * 2) / 2;
  return `${lower.toFixed(1)}–${(lower + 0.4).toFixed(1)} stars`;
}
