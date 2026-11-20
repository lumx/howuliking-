import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  ActivityApi, ResponseError, RoundsApi, type ActivityItem, type ListActivityFeedViewEnum, type ListRoundsRequest, type RoundCard,
} from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { defaultRoundFilters, type FeedView, type RoundFilters } from '@/components/feed-filters';
import { useSession } from '@/state';
import { describeApiError } from '@/api-errors';
import { feedItems, updateFeedPages, type FeedPage } from '@/feed-pages';

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

type FeedWindow<T> = { key: string; pages: FeedPage<T>[] };
type FeedError = { key: string; message: string; more: boolean };
const activityViews: Record<Exclude<FeedView, 'rounds'>, ListActivityFeedViewEnum> = {
  active: 'ACTIVE_VOTING', todo: 'PENDING', history: 'HISTORY',
};
type LoadMode = 'refresh' | 'poll' | 'moreRounds' | 'moreActivity';
type FeedItem = RoundCard | ActivityItem;
type FeedSection = { title: string; data: FeedItem[] };

export function useHomeFeed(view: FeedView, roundFilters: RoundFilters) {
  const { sessionId, demoMode } = useSession();
  const showRounds = view === 'active' || view === 'rounds';
  const showActivity = view !== 'rounds';
  const [pending, setPending] = useState(false);
  const [roundError, setRoundError] = useState<FeedError>();
  const [activityError, setActivityError] = useState<FeedError>();
  const [roundList, setRoundList] = useState<FeedWindow<RoundCard>>();
  const [activityList, setActivityList] = useState<FeedWindow<ActivityItem>>();
  const lastRounds = useRef<FeedWindow<RoundCard>>(undefined);
  const lastActivity = useRef<FeedWindow<ActivityItem>>(undefined);
  const loading = useRef<AbortController>(undefined);
  const focus = useRef<AbortController>(undefined);

  const effectiveFilters = view === 'rounds' ? roundFilters : defaultRoundFilters;
  const openOnly = view === 'active';
  const filters = useMemo<ListRoundsRequest>(() => {
    const { sort, includeHidden, year, month } = effectiveFilters;
    return {
      sort,
      includeHidden,
      openOnly: openOnly || undefined,
      month: sort === 'DATE' && year !== undefined && month !== undefined
        ? `${year}-${String(month + 1).padStart(2, '0')}` : undefined,
      year: sort === 'DATE' && month === undefined ? year : undefined,
      timeZone,
    };
  }, [effectiveFilters, openOnly]);
  const key = JSON.stringify([sessionId, filters]);
  const activityView = view === 'rounds' ? undefined : activityViews[view];
  const activityKey = JSON.stringify([sessionId, activityView]);
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), activity: new ActivityApi(configuration) };
  }, [sessionId]);

  const load = useCallback(async (mode: LoadMode, focusSignal?: AbortSignal) => {
    if (!sessionId || demoMode || !focusSignal || focusSignal.aborted || (mode !== 'refresh' && loading.current)) return;
    loading.current?.abort();
    const request = new AbortController();
    const { signal } = request;
    const abort = () => request.abort();
    focusSignal.addEventListener('abort', abort);
    loading.current = request;
    const isCurrent = () => loading.current === request && !signal.aborted;
    if (mode !== 'poll') setPending(true);

    async function loadRounds() {
      const previous = lastRounds.current?.key === key ? lastRounds.current.pages : [];
      try {
        const pages = await updateFeedPages(previous, mode === 'moreRounds' ? 'more' : mode === 'poll' ? 'poll' : 'refresh',
          (cursor, ifNoneMatch) => fetchPage(() => clients.rounds.listRoundsRaw({ ...filters, cursor, ifNoneMatch }, { signal })));
        if (!isCurrent()) return;
        const next = { key, pages };
        lastRounds.current = next;
        setRoundList(next);
        setRoundError(undefined);
      } catch (cause) {
        const error = await describeApiError(cause, mode === 'moreRounds' ? 'Couldn’t load more rounds.' : 'Couldn’t load rounds.');
        if (!isCurrent()) return;
        const denied = isAccessDenied(error.status);
        if (denied) {
          lastRounds.current = undefined;
          setRoundList(undefined);
        }
        setRoundError({ key, message: error.message, more: !denied && mode === 'moreRounds' });
      }
    }

    async function loadActivity(view: ListActivityFeedViewEnum) {
      const previous = lastActivity.current?.key === activityKey ? lastActivity.current.pages : [];
      try {
        const pages = await updateFeedPages(previous, mode === 'moreActivity' ? 'more' : mode === 'poll' ? 'poll' : 'refresh',
          (cursor, ifNoneMatch) => fetchPage(() => clients.activity.listActivityFeedRaw({ view, cursor, ifNoneMatch }, { signal })));
        if (!isCurrent()) return;
        const next = { key: activityKey, pages };
        lastActivity.current = next;
        setActivityList(next);
        setActivityError(undefined);
      } catch (cause) {
        const error = await describeApiError(cause, mode === 'moreActivity' ? 'Couldn’t load more activity.' : 'Couldn’t load activity.');
        if (!isCurrent()) return;
        const denied = isAccessDenied(error.status);
        if (denied) {
          lastActivity.current = undefined;
          setActivityList(undefined);
        }
        setActivityError({ key: activityKey, message: error.message, more: !denied && mode === 'moreActivity' });
      }
    }

    try {
      await Promise.all([
        showRounds && mode !== 'moreActivity' && loadRounds(),
        activityView && mode !== 'moreRounds' && loadActivity(activityView),
      ]);
    } finally {
      focusSignal.removeEventListener('abort', abort);
      if (loading.current === request) {
        loading.current = undefined;
        setPending(false);
      }
    }
  }, [activityKey, activityView, clients, demoMode, filters, key, sessionId, showRounds]);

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

  const changeVisibility = async (round: RoundCard) => {
    const signal = focus.current?.signal;
    try {
      await clients.rounds.setRoundHidden({ id: round.id, hiddenInput: { hidden: !round.hidden } });
      await load('refresh', signal);
    } catch {
      Alert.alert('Couldn’t update this round', 'Try again in a moment.');
    }
  };

  const current = showRounds && roundList?.key === key ? roundList : undefined;
  const currentActivity = showActivity && activityList?.key === activityKey ? activityList : undefined;
  const sections = useMemo<FeedSection[]>(() => {
    const rounds = current ? feedItems(current.pages) : [];
    const activity = currentActivity ? feedItems(currentActivity.pages) : [];
    if (view === 'active') {
      return [
        { title: 'Invited to vote', data: activity },
        { title: 'Rounds you host', data: rounds },
      ].filter((section) => section.data.length > 0);
    }
    if (view !== 'rounds') return activity.length ? [{ title: '', data: activity }] : [];
    if (roundFilters.sort === 'DATE' && roundFilters.month !== undefined) {
      return rounds.length ? [{ title: '', data: rounds }] : [];
    }
    const groups = new Map<string, RoundCard[]>();
    for (const round of rounds) {
      const label = heading(round, roundFilters.sort);
      const group = groups.get(label);
      if (group) group.push(round);
      else groups.set(label, [round]);
    }
    return [...groups].map(([title, data]) => ({ title, data }));
  }, [current, currentActivity, roundFilters.month, roundFilters.sort, view]);

  const roundsFailed = showRounds && roundError?.key === key ? roundError : undefined;
  const activityFailed = showActivity && activityError?.key === activityKey ? activityError : undefined;
  const ready = demoMode || ((!showRounds || current || roundsFailed) && (!showActivity || currentActivity || activityFailed));
  return {
    sections,
    listKey: view + ':' + key,
    error: roundsFailed?.message ?? activityFailed?.message,
    ready: Boolean(ready),
    pending,
    hasMoreRounds: Boolean(current?.pages.at(-1)?.next),
    hasMoreActivity: Boolean(currentActivity?.pages.at(-1)?.next),
    sessionId,
    refresh: () => { void load('refresh', focus.current?.signal); },
    retry: () => {
      const mode = roundsFailed?.more ? 'moreRounds' : activityFailed?.more ? 'moreActivity' : 'refresh';
      void load(mode, focus.current?.signal);
    },
    loadMoreRounds: () => { void load('moreRounds', focus.current?.signal); },
    loadMoreActivity: () => { void load('moreActivity', focus.current?.signal); },
    changeVisibility,
  };
}

function isAccessDenied(status?: number) {
  return status === 401 || status === 403;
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
