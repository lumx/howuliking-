import { failedOffline, offlineMessage } from '@/load-feedback';
import { backgroundRetryAt, onRetryDue, privateViewTiming, searchDebounceMs } from '@/client-policy';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import {
  ActivityApi, ResponseError, RoundsApi, type ActivityFeedView, type ActivityItem, type ActivityPage,
  type ApiResponse, type ListActivityFeedRequest, type ListRoundsRequest, type RoundCard, type RoundPage,
} from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { defaultRoundFilters, defaultVotingFilters, type HomeFilters, type HomeView, type RoundFilters } from '@/home-filters';
import { FeedPageError, feedSnapshot, feedPollDelay, hasCurrentFeedAccess, updateFeedPages, type FeedPage } from '@/feed-pages';
import { demoFeedItems, type DemoRoundCard } from './demo-data.ts';
import { useDemoRounds, useSession, hideDemoRound } from '@/state';
import { useRoundUpload } from '@/round-upload';

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

export type ActivityView = 'active' | 'notifications' | 'submitted';
type FeedView = HomeView | ActivityView;
type FeedRound = RoundCard | DemoRoundCard;
export type FeedItem = FeedRound | ActivityItem;
type FeedPageMode = 'refresh' | 'poll' | 'more';
type FeedVisit = {
  key: string;
  controller: AbortController;
  loading?: { request: AbortController; mode: FeedPageMode; openingInbox: boolean };
  recheckVisible?: boolean;
  waitingForNetwork?: boolean;
  updatingRound?: boolean;
};
type FeedError = {
  kind: 'initial' | 'refresh' | 'more' | 'denied';
  message: string;
  reference?: string;
  retryAt?: number;
};
type FeedWindow = {
  key: string;
  pages?: FeedPage<FeedItem>[];
  error?: FeedError;
};
type FeedWindows = Partial<Record<FeedView, FeedWindow>>;
export type FeedSection = { title: string; data: FeedItem[] };
type FeedViewport = { key: string; visible: Set<string> };

const activityOptions = {
  includeAllVotesIn: true, includeRoundDelivery: true, includeApprovals: true, includeModeration: true,
};

const activityViews: Record<ActivityView, ActivityFeedView> = {
  active: 'ACTIVE_VOTING',
  notifications: 'NOTIFICATIONS',
  submitted: 'SUBMITTED_VOTES',
};

export function useHomeFeed(view: FeedView, homeFilters?: HomeFilters, claimInboxOpening?: () => (() => void) | undefined) {
  const [searches, setSearches] = useState<Partial<Record<FeedView, string>>>({});
  const search = searches[view] ?? '';
  const setSearch = (value: string) => setSearches(current => ({ ...current, [view]: value }));
  const q = search.trim();
  const viewports = useRef<Partial<Record<FeedView, FeedViewport>>>({});
  const activeKey = useRef<string>(undefined);
  const [markedReadAt, setMarkedReadAt] = useState<string>();
  const [rowRevision, redrawVisibleRows] = useState(0);
  const { sessionId, demoMode } = useSession();
  const demoRounds = useDemoRounds();
  const { roundId } = useRoundUpload();
  const [pendingKey, setPendingKey] = useState<string>();
  const [windows, setWindows] = useState<FeedWindows>({});
  const [accessRevision, setAccessRevision] = useState(0);
  const lastWindows = useRef<FeedWindows>({});
  const focus = useRef<FeedVisit>(undefined);
  const checkedInboxOpening = useRef<typeof claimInboxOpening>(undefined);
  const [visibility, setVisibility] = useState<{ key: string; id: string; error?: string }>();
  const showingRounds = view === 'rounds';
  const showingActivity = view === 'notifications' || view === 'submitted';

  const { sort, includeHidden, status, year, month } = homeFilters?.view === 'rounds' ? homeFilters : defaultRoundFilters;
  const voting = homeFilters?.view === 'active' ? homeFilters : defaultVotingFilters;
  const roundQuery = useMemo<ListRoundsRequest>(() => ({
    sort,
    includeHidden,
    status: status === 'ALL' ? undefined : status,
    month: year !== undefined && month !== undefined
      ? `${year}-${String(month + 1).padStart(2, '0')}` : undefined,
    year: month === undefined ? year : undefined,
    timeZone,
  }), [sort, includeHidden, status, year, month]);
  const votingQuery = useMemo<Pick<ListActivityFeedRequest, 'status' | 'votingSort'>>(() => ({
    status: voting.status === 'OPEN' ? undefined : voting.status,
    votingSort: voting.sort === 'NEWEST' ? undefined : voting.sort,
  }), [voting.status, voting.sort]);
  const key = JSON.stringify([sessionId, demoMode, view, q, showingRounds ? roundQuery : view === 'active' ? votingQuery : undefined]);
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), activity: new ActivityApi(configuration) };
  }, [sessionId]);

  const saveWindow = useCallback((next: FeedWindow, clearPrivateData = false) => {
    if (clearPrivateData) {
      viewports.current = {};
      setAccessRevision(revision => revision + 1);
    }
    const updated = { ...(clearPrivateData ? {} : lastWindows.current), [view]: next };
    lastWindows.current = updated;
    setWindows(updated);
  }, [view]);

  useLayoutEffect(() => {
    activeKey.current = key;
    if (viewports.current[view]?.key !== key) {
      viewports.current[view] = { key, visible: new Set() };
    }
    return () => { activeKey.current = undefined; };
  }, [key, view]);

  const load = useCallback(async function load(mode: FeedPageMode): Promise<void> {
    const visit = focus.current;
    if (!visit || visit.key !== key || AppState.currentState !== 'active' || !sessionId || demoMode) return;
    const cached = lastWindows.current[view];
    const current = cached?.key === key ? cached : undefined;
    if ((current?.error?.retryAt ?? 0) > Date.now()) return;
    const running = visit.loading;
    if (running && !running.request.signal.aborted
        && (running.openingInbox || mode === 'poll' || (mode === 'more' && (!showingActivity || running.mode !== 'poll')))) return;
    const openInbox = mode !== 'more' && !q && checkedInboxOpening.current !== claimInboxOpening ? claimInboxOpening : undefined;
    running?.request.abort();
    const request = new AbortController();
    const { signal } = request;
    visit.loading = { request, mode, openingInbox: Boolean(openInbox) };
    const isCurrent = () => visit.loading?.request === request && !signal.aborted;
    if (mode !== 'poll') setPendingKey(key);

    const previous = current?.pages;
    const label = showingRounds ? 'rounds' : view === 'active' ? 'voting invites' : view === 'submitted' ? 'submitted votes' : 'notifications';
    try {
      let openingTimestamp: string | undefined;
      const pages = await updateFeedPages<FeedItem>(previous ?? [], mode, async (cursor, ifNoneMatch) => {
        if (showingRounds) return fetchPage(() => clients.rounds.listRoundsRaw({ ...roundQuery, q, cursor, ifNoneMatch }, { signal }));
        if (openInbox && !cursor) {
          const network = await getNetworkStateAsync().catch(() => undefined);
          if (signal.aborted) throw signal.reason;
          visit.waitingForNetwork = network?.isConnected === false;
          if (visit.waitingForNetwork) {
            if (visit.loading?.request === request) visit.loading.openingInbox = false;
          } else {
            const release = openInbox();
            checkedInboxOpening.current = openInbox;
            if (release) {
              try {
                const page = await clients.activity.openActivityInbox({ ...activityOptions, includeDataExports: true }, { signal });
                openingTimestamp = page.markedReadAt ?? undefined;
                return { items: page.items, next: page.nextCursor ?? undefined };
              } catch (error) {
                if (!(error instanceof ResponseError)) throw error;
                const response = error.response;
                const refused = response.status === 429 || (response.status === 503
                  && (await describeApiError(new ResponseError(response.clone()), '')).code === 'API_BUSY');
                // Release the visit only if the server refused the write before applying it.
                if (refused) {
                  release();
                  if (checkedInboxOpening.current === openInbox) checkedInboxOpening.current = undefined;
                }
                // An updated app can still read the inbox during a server rollout.
                if (![404, 405].includes(error.response.status)) throw error;
              }
            }
          }
        }
        return fetchPage(() => clients.activity.listActivityFeedRaw({
          view: activityViews[view], q, cursor, ifNoneMatch, ...activityOptions,
          includeDataExports: view === 'notifications' || undefined,
          ...(view === 'active' && votingQuery),
        }, { signal }));
      }, viewports.current[view]?.visible ?? new Set());
      if (isCurrent()) {
        const error = showingActivity && mode !== 'more' && current?.error?.kind === 'more'
          && previous?.at(-1)?.next === pages.at(-1)?.next ? current.error : undefined;
        if (openingTimestamp) setMarkedReadAt(openingTimestamp);
        saveWindow({ key, pages, error });
      }
    } catch (cause) {
      const partial = cause instanceof FeedPageError ? cause : undefined;
      const failure = partial ? partial.failure : cause;
      const more = mode === 'more' || Boolean(partial);
      if (!isCurrent()) return;
      const denied = accessDenialStatus(failure) !== undefined;
      if (denied) saveWindow({ key }, true);
      if (showingActivity && !denied && mode === 'poll' && !partial && current?.error?.kind === 'more') return;
      const kind = denied ? 'denied' : more ? 'more' : previous === undefined ? 'initial' : 'refresh';
      const operation = showingActivity && kind === 'refresh' ? 'refresh' : 'load';
      const page = more ? (showingActivity ? 'earlier ' : 'more ') : '';
      const fallback = showingActivity && denied ? `You can’t open ${label} with this account.`
        : `Couldn’t ${operation} ${page}${label}.`;
      const error = await describeApiError(failure, fallback);
      const offline = !denied && await failedOffline(failure);
      if (!isCurrent()) return;
      let message = offline ? offlineMessage(label) : error.message;
      if (showingActivity && !offline) {
        if (error.status === 429) message = error.retryAfterSeconds ? error.message : 'Try again in a little while.';
        else if (error.code === 'API_BUSY') message = 'The app is busy. Try again shortly.';
        else message = fallback;
      }
      if (kind === 'refresh') message = showingActivity ? `${message} This list may be out of date.`
        : `This list may be out of date. ${message}`;
      const samePollFailure = mode === 'poll' && current?.error?.kind === kind && current.error.message === message;
      const reference = showingActivity && failure instanceof ResponseError && failure.response.status >= 500
        ? (samePollFailure ? current?.error?.reference : undefined) ?? failure.response.headers.get('X-Request-Id') ?? undefined
        : undefined;
      const retryAfter = error.retryAfterSeconds;
      const retryAt = retryAfter
        ? mode === 'poll' ? backgroundRetryAt(retryAfter) : Date.now() + 1_000 * retryAfter
        : undefined;
      saveWindow({
        key,
        pages: denied ? undefined : partial?.pages ?? previous,
        error: {
          message,
          reference,
          kind,
          retryAt,
        },
      });
    } finally {
      if (focus.current === visit && visit.loading?.request === request) {
        visit.loading = undefined;
        setPendingKey(undefined);
        if (visit.recheckVisible) {
          visit.recheckVisible = false;
          void load('poll');
        }
      }
    }
  }, [claimInboxOpening, clients, demoMode, roundQuery, votingQuery, q, key, saveWindow, sessionId, showingActivity, showingRounds, view]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    const visit: FeedVisit = { controller, key };
    focus.current = visit;
    setPendingKey(undefined);
    setVisibility(undefined);
    let timer: ReturnType<typeof setTimeout>;
    let check = 0;
    const revalidate = (mode: 'refresh' | 'poll') => {
      const currentCheck = ++check;
      const startedAt = performance.now();
      void load(mode).finally(() => {
        if (controller.signal.aborted || AppState.currentState !== 'active' || demoMode || currentCheck !== check) return;
        timer = setTimeout(() => revalidate('poll'), feedPollDelay(startedAt));
      });
    };
    timer = setTimeout(() => revalidate('refresh'), q ? searchDebounceMs : 0);
    const listener = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') revalidate('refresh');
      else {
        check++;
        visit.recheckVisible = false;
        visit.loading?.request.abort();
      }
    });
    const network = claimInboxOpening ? addNetworkStateListener(state => {
      if (!state.isConnected || !visit.waitingForNetwork || AppState.currentState !== 'active') return;
      clearTimeout(timer);
      revalidate('refresh');
    }) : undefined;
    return () => {
      controller.abort();
      focus.current = undefined;
      visit.loading?.request.abort();
      clearTimeout(timer);
      listener.remove();
      network?.remove();
    };
  }, [claimInboxOpening, demoMode, key, load, q]));

  useEffect(() => {
    if (!showingRounds || !roundId) return;
    const visit = focus.current;
    queueMicrotask(() => { if (visit === focus.current) void load('refresh'); });
  }, [load, roundId, showingRounds]);

  const changeVisibility = useCallback(async (round: FeedRound) => {
    const visit = focus.current;
    if (!visit || visit.key !== key || visit.updatingRound) return;
    const { signal } = visit.controller;
    visit.updatingRound = true;
    setVisibility({ key, id: round.id });
    try {
      if (demoMode) {
        await hideDemoRound(round.id, !round.hidden);
      } else {
        await clients.rounds.setRoundHidden({ id: round.id, hiddenInput: { hidden: !round.hidden } }, { signal });
        if (!signal.aborted) await load('refresh');
      }
    } catch (cause) {
      const error = await describeApiError(cause, round.hidden ? 'Couldn’t unhide this round.' : 'Couldn’t hide this round.');
      if (signal.aborted) return;
      if (accessDenialStatus(cause)) {
        visit.loading?.request.abort();
        visit.loading = undefined;
        setPendingKey(undefined);
        saveWindow({ key, error: { message: error.message, kind: 'denied' } }, true);
      } else {
        setVisibility({ key, id: round.id, error: error.message });
      }
    } finally {
      visit.updatingRound = false;
      if (!signal.aborted) setVisibility(current => current?.error ? current : undefined);
    }
  }, [clients, demoMode, key, load, saveWindow]);

  const current = windows[view]?.key === key && !demoMode ? windows[view] : undefined;
  const retryAt = current?.error?.retryAt;
  useEffect(() => onRetryDue(retryAt, () => redrawVisibleRows(value => value + 1)), [retryAt]);
  useFocusEffect(useCallback(() => {
    if (!current?.pages) return;
    const now = performance.now();
    const next = Math.min(...current.pages.map(page => (page.verifiedAt ?? 0) + privateViewTiming.maxAgeMs)
      .filter(deadline => deadline > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => redrawVisibleRows(value => Math.max(value, rowRevision + 1)), Math.ceil(next - now));
    return () => clearTimeout(timer);
  }, [current?.pages, rowRevision]));

  const { items: rows, verified } = useMemo(() => feedSnapshot(current?.pages ?? []), [current?.pages]);
  const sections = useMemo<FeedSection[]>(() => {
    const items = demoMode ? demoFeedItems(demoRounds, view, q, homeFilters)
      : rows;
    if (!items.length) return [];
    if (!showingRounds || (sort === 'DATE' && month !== undefined)) return [{ title: '', data: items }];
    const groups = new Map<string, FeedRound[]>();
    for (const round of items) {
      if ('kind' in round) continue;
      const label = heading(round, sort);
      const group = groups.get(label);
      if (group) group.push(round);
      else groups.set(label, [round]);
    }
    return [...groups].map(([title, data]) => ({ title, data }));
  }, [rows, demoMode, demoRounds, homeFilters, month, q, showingRounds, sort, view]);

  const getViewport = () => {
    if (activeKey.current !== key) return undefined;
    return viewports.current[view] ??= { key, visible: new Set() };
  };
  const viewChanged = (ids: string[]) => {
    const viewport = getViewport();
    if (!viewport) return;
    const previous = viewport.visible;
    viewport.visible = new Set(ids);
    if (demoMode) return;
    if (ids.some(id => !previous.has(id) && !hasCurrentFeedAccess(verified.get(id)))) {
      redrawVisibleRows(value => value + 1);
      if (focus.current?.loading) focus.current.recheckVisible = true;
      else void load('poll');
    }
  };
  return {
    search, setSearch, viewChanged, verified, markedReadAt,
    scrollKey: showingActivity ? undefined : key,
    accessRevision, rowRevision,
    sections,
    error: current?.error?.reference
      ? `${current.error.message}\nSupport reference ${current.error.reference}.` : current?.error?.message,
    errorKind: current?.error?.kind,
    canRetry: (retryAt ?? 0) <= Date.now(),
    hasData: demoMode || Boolean(current?.pages),
    ready: demoMode || Boolean(current?.pages || current?.error),
    pending: pendingKey === key,
    hasMore: Boolean(current?.pages?.at(-1)?.next),
    sessionId,
    demoMode,
    refresh: () => load('refresh'),
    retry: () => {
      if (focus.current?.loading?.mode !== 'refresh') void load(current?.error?.kind === 'more' ? 'more' : 'refresh');
    },
    loadMore: () => { void load('more'); },
    changeVisibility,
    visibility: visibility?.key === key ? visibility : undefined,
  };
}

async function fetchPage(
  request: () => Promise<ApiResponse<RoundPage | ActivityPage>>,
): Promise<FeedPage<FeedItem> | undefined> {
  try {
    const response = await request();
    const page = await response.value();
    return { items: page.items, next: page.nextCursor ?? undefined, tag: response.raw.headers.get('ETag') ?? undefined };
  } catch (error) {
    if (error instanceof ResponseError && error.response.status === 304) return;
    throw error;
  }
}

function heading(round: FeedRound, sort: RoundFilters['sort']) {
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
