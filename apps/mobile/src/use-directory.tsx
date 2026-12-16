import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { useDirectoryClient, uniqueRows } from '@/directory-query';
import { failedOffline, offlineMessage } from '@/load-feedback';
import { backgroundRetryAt, searchDebounceMs } from '@/client-policy';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { FriendRequest, GroupSummary, Person as ApiPerson, PersonLookup, Template as ApiTemplate } from '@howuliking/api-client';
import { api, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { Button, ErrorState, Notice } from '@/design-system/ui';

type Page<T> = { items: T[]; nextCursor?: string | null };
type DirectoryErrorKind = 'initial' | 'refresh' | 'more';
type DirectoryFailure = Error & { retryAt?: number };
type Rows = { people: PersonLookup; friends: ApiPerson; requests: FriendRequest; groups: GroupSummary; blocks: ApiPerson; templates: ApiTemplate };

// Relationship state can change on another phone while this directory remains open.
// Keep the live lists fresh without adding background traffic to the other directories.
const liveDirectoryKinds = new Set<keyof Rows>(['people', 'friends', 'requests', 'groups']);
type ReadMode = 'initial' | 'explicit' | 'background';

export function useDirectory<K extends keyof Rows>(kind: K, search: string, enabled = true, groupId?: string,
  { membersOnly, requestId, onRefresh }: {
    membersOnly?: boolean; requestId?: string; onRefresh?: (committed: Promise<boolean>) => void;
  } = {}) {
  const { sessionId, demoMode } = useSession();
  const demo = useData();
  const q = kind === 'templates' || kind === 'groups' ? search.trim() : search.trim().replace(/^@(?=.)/, '');
  const key = JSON.stringify([sessionId, demoMode, kind, q, groupId, membersOnly, requestId, enabled]);
  type Row = Rows[K];
  const { client, retain, observe } = useDirectoryClient();
  const queryKey = useMemo(() => [key], [key]);
  const active = useRef(false);
  const latestRead = useRef<((cursor?: string, mode?: ReadMode) => Promise<boolean>) | undefined>(undefined);
  const latestRefreshNotice = useRef(onRefresh);
  const demoRef = useRef(demo);
  useLayoutEffect(() => { demoRef.current = demo; }, [demo]);

  const loadPage = useCallback(async (cursor: string | undefined, signal: AbortSignal): Promise<Page<Rows[keyof Rows]>> => {
    const params = { q, cursor, groupId, membersOnly, requestId };
    const options = { signal };
    if (demoMode) {
      const { people, groups, templates } = demoRef.current;
      const memberIds = groups.find(g => g.id === groupId)?.memberIds;
      const items = kind === 'people' ? people
        .filter(person => [person.username, person.displayName].some(value => value.toLowerCase().includes(q.toLowerCase())))
        .slice(0, 20).map(person => ({ ...person, relationship: 'FRIENDS' as const }))
        : kind === 'friends' ? people.map(p => ({ ...p, avatarId: p.avatarId ?? undefined, groupMember: Boolean(memberIds?.includes(p.id)) }))
        .filter(person => !membersOnly || person.groupMember)
        : kind === 'groups' ? groups.map(g => ({ ...g, memberCount: g.members.length }))
        : kind === 'templates' ? templates.map(t => ({ ...t, editRevision: t.editRevision ?? 1, tagIds: new Set(t.tagIds), shareId: t.shareId ?? undefined, name: t.title, questions: t.questions.map(v => v.prompt), builtIn: t.id.startsWith('t-') }))
        : [];
      return { items: kind === 'people' ? items : items.filter(item => JSON.stringify(item).toLowerCase().includes(q.toLowerCase())) };
    }
    const clients = api.clients(sessionId!);
    switch (kind) {
      case 'people': return { items: await clients.people.searchPeople({ q }, options) };
      case 'friends': return clients.people.pageFriends(params, options);
      case 'requests': return clients.people.pageRequests(params, options);
      case 'groups': return clients.groups.pageGroups(params, options);
      case 'blocks': return clients.people.pageBlocks(params, options);
      case 'templates': return clients.templates.pageTemplates(params, options);
      default: throw new Error('Unknown directory');
    }
  }, [demoMode, sessionId, q, kind, groupId, membersOnly, requestId]);

  const options = useMemo(() => ({
    queryKey, initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Page<Row>) => page.nextCursor ?? undefined,
    queryFn: async ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) => {
      try {
        return await loadPage(pageParam, signal) as Page<Row>;
      } catch (failure) {
        if (signal.aborted) throw failure;
        const denied = accessDenialStatus(failure);
        if (denied) {
          client.setQueryData(queryKey, { pages: [], pageParams: [] });
          throw new Error((await describeApiError(failure, 'Couldn’t load this list.')).message);
        }
        const error = await describeApiError(failure, 'Couldn’t load this list.');
        const offline = await failedOffline(failure);
        throw Object.assign(new Error(offline ? offlineMessage('this list') : error.message), {
          retryAt: error.retryAfterSeconds ? backgroundRetryAt(error.retryAfterSeconds) : undefined,
        });
      }
    },
  }), [client, queryKey, loadPage]);
  // Explicit refresh returns to page one. Background refresh follows the current
  // cursor chain so a relationship change doesn't drop the visible pages.
  const { data, error, isPending, isFetching, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } =
    useInfiniteQuery({ ...options, enabled: false }, client);
  const read = useCallback(async (cursor?: string, mode: ReadMode = 'explicit') => {
    if (!active.current) return false;
    const state = client.getQueryState<InfiniteData<Page<Row>>, DirectoryFailure>(queryKey);
    if (mode === 'background') {
      if (state?.fetchStatus === 'fetching' || (state?.error?.retryAt ?? 0) > Date.now()) return false;
      return (await refetch()).isSuccess;
    }
    if (cursor) return (await fetchNextPage({ cancelRefetch: false })).isSuccess;
    if (mode === 'explicit') void client.cancelQueries({ queryKey });
    try {
      await client.fetchInfiniteQuery({ ...options, pages: 1 });
      return true;
    } catch { return false; }
  }, [client, queryKey, options, refetch, fetchNextPage]);
  useLayoutEffect(() => { latestRead.current = read; latestRefreshNotice.current = onRefresh; }, [read, onRefresh]);

  const refresh = useCallback(() => {
    const committed = read();
    onRefresh?.(committed);
    return committed;
  }, [onRefresh, read]);

  useFocusEffect(useCallback(() => {
    if (!enabled || (!sessionId && !demoMode)) return;
    const release = retain(key);
    active.current = true;
    const live = !demoMode && liveDirectoryKinds.has(kind);
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    initialTimer = setTimeout(() => {
      if (!live || AppState.currentState === null || AppState.currentState === 'active') {
        const committed = latestRead.current?.(undefined, 'initial') ?? Promise.resolve(false);
        latestRefreshNotice.current?.(committed);
      }
    }, q ? searchDebounceMs : 0);
    const stopSync = live && sessionId ? observe(key, sessionId, {
      read: () => { void latestRead.current?.(undefined, 'background'); },
      pause: () => { void client.cancelQueries({ queryKey }); },
    }) : undefined;
    return () => {
      if (initialTimer !== undefined) clearTimeout(initialTimer);
      stopSync?.();
      active.current = false;
      release();
    };
  }, [client, key, retain, observe, queryKey, demoMode, enabled, kind, q, sessionId]));

  const items = useMemo(() => enabled && data ? uniqueRows(data) : [], [data, enabled]);
  const cursor = data?.pages.at(-1)?.nextCursor;
  const errorKind: DirectoryErrorKind | undefined = !error ? undefined : !items.length ? 'initial' : isFetchNextPageError ? 'more' : 'refresh';
  function remove(id: string) {
    void client.cancelQueries({ queryKey });
    client.setQueryData<InfiniteData<Page<Row>>>(queryKey, previous => previous && ({
      ...previous, pages: previous.pages.map(page => ({ ...page, items: page.items.filter(row => row.id !== id) })),
    }));
  }
  return { items, loading: enabled && (isPending || isFetching), error: error?.message, errorKind,
    hasMore: hasNextPage, more: () => { if (cursor && !error && !isFetching) void read(cursor); },
    retry: () => { if (errorKind === 'more' && cursor) void read(cursor); else void refresh(); },
    refresh, remove };
}

type Paging = { loading: boolean; error?: string; errorKind?: DirectoryErrorKind; hasMore: boolean; more: () => void; retry: () => void };

export function PageControls({ page, label = 'Load more', placement, section }: {
  page: Paging; label?: string; placement?: 'header' | 'footer'; section?: boolean;
}) {
  if (page.error) {
    const location = page.errorKind === 'refresh' ? 'header' : 'footer';
    if (placement && placement !== location) return null;
    const Feedback = page.errorKind === 'initial' && !section ? ErrorState : Notice;
    return <Feedback message={page.error} action={{ label: 'Retry', onPress: page.retry }} />;
  }
  if (placement !== 'header' && page.hasMore) {
    return <Button label={label} disabled={page.loading} variant="secondary" onPress={page.more} />;
  }
  return null;
}

export function templateRow(value: ApiTemplate): Template & { builtIn: boolean } {
  return { id: value.id, coverId: value.coverId, editRevision: value.editRevision, title: value.name, description: value.description, tagIds: [...(value.tagIds ?? [])], sourceId: value.sourceId,
    borrowed: value.borrowed, listed: value.listed, everListed: value.everListed, builtIn: value.builtIn, isPublic: Boolean(value.shareId), shareId: value.shareId,
    questions: value.questions.map((prompt, position) => ({ id: `${value.id}-${position}`, prompt, position })) };
}
