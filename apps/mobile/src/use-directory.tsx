import { failedOffline, offlineMessage } from '@/load-feedback';
import { backgroundRetryAt, searchDebounceMs, staggeredPollMs } from '@/client-policy';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { addNetworkStateListener } from 'expo-network';
import type { FriendRequest, GroupSummary, Person as ApiPerson, PersonLookup, Template as ApiTemplate } from '@howuliking/api-client';
import { api, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { Button, ErrorState, Notice } from '@/design-system/ui';
import { foregroundPush } from '@/foreground-notifications';

type Page<T> = { items: T[]; nextCursor?: string | null };
type DirectoryErrorKind = 'initial' | 'refresh' | 'more';
type Window<T> = Page<T> & { key: string; pageCount?: number; loading?: boolean; error?: string; errorKind?: DirectoryErrorKind; retryAt?: number };
type Rows = { people: PersonLookup; friends: ApiPerson; requests: FriendRequest; groups: GroupSummary; blocks: ApiPerson; templates: ApiTemplate };

// Relationship state can change on another phone while this directory remains open.
// Keep the live lists fresh without adding background traffic to the other directories.
const liveDirectoryKinds = new Set<keyof Rows>(['people', 'friends', 'requests', 'groups']);
const directoryPollMs = 15_000;
type ReadMode = 'explicit' | 'background';

export function useDirectory<K extends keyof Rows>(kind: K, search: string, enabled = true, groupId?: string,
  { membersOnly, requestId, onRefresh }: {
    membersOnly?: boolean; requestId?: string; onRefresh?: (committed: Promise<boolean>) => void;
  } = {}) {
  const { sessionId, demoMode } = useSession();
  const demo = useData();
  const q = kind === 'templates' || kind === 'groups' ? search.trim() : search.trim().replace(/^@(?=.)/, '');
  const key = JSON.stringify([sessionId, kind, q, groupId, membersOnly, requestId, enabled]);
  type Row = Rows[K];
  const [window, setWindow] = useState<Window<Row>>();
  const active = useRef(false);
  const pending = useRef<{ request: AbortController; mode: ReadMode } | undefined>(undefined);
  const latest = useRef<Window<Row> | undefined>(undefined);
  const demoRef = useRef(demo);
  useLayoutEffect(() => { demoRef.current = demo; }, [demo]);

  const read = useCallback(async (cursor?: string, mode: ReadMode = 'explicit') => {
    if (!enabled || !active.current || (!sessionId && !demoMode)) return false;
    const cached = latest.current?.key === key ? latest.current : undefined;
    if (mode === 'background' && (pending.current || (cached?.retryAt ?? 0) > Date.now())) return false;
    if (cursor && pending.current?.mode === 'explicit') return false;
    // An explicit read after a mutation must replace any pre-mutation snapshot.
    pending.current?.request.abort();
    const request = new AbortController();
    pending.current = { request, mode };
    const save = (next: Window<Row>) => { latest.current = next; setWindow(next); };
    if (mode === 'explicit' || !cached) save({ ...cached, items: cached?.items ?? [], key, loading: true, error: undefined });
    const loadPage = async (cursor?: string): Promise<Page<Rows[keyof Rows]>> => {
      const params = { q, cursor, groupId, membersOnly, requestId };
      const options = { signal: request.signal };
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
    };
    try {
      const rows = new Map((cursor ? cached?.items ?? [] : []).map(row => [row.id, row]));
      const pagesToRead = mode === 'background' ? cached?.pageCount ?? 1 : 1;
      let nextCursor = cursor;
      let pageCount = cursor ? cached?.pageCount ?? 1 : 0;
      for (let index = 0; index < pagesToRead; index++) {
        const page = await loadPage(nextCursor);
        if (request.signal.aborted) return false;
        for (const row of page.items) rows.set(row.id, row as Row);
        pageCount++;
        nextCursor = page.nextCursor ?? undefined;
        if (!nextCursor) break;
      }
      save({ key, pageCount, items: [...rows.values()], nextCursor });
      return true;
    } catch (failure) {
      if (request.signal.aborted) return false;
      const denied = accessDenialStatus(failure);
      if (denied) save({ key, items: [], loading: true });
      const error = await describeApiError(failure, 'Couldn’t load this list.');
      const offline = !denied && await failedOffline(failure);
      if (request.signal.aborted) return false;
      const items = denied ? [] : cached?.items ?? [];
      const errorKind = !items.length ? 'initial' : cursor ? 'more' : 'refresh';
      save({ key, items, pageCount: denied ? undefined : cached?.pageCount,
        nextCursor: denied ? undefined : cursor ?? cached?.nextCursor, errorKind,
        error: offline ? offlineMessage('this list') : error.message,
        retryAt: error.retryAfterSeconds ? backgroundRetryAt(error.retryAfterSeconds) : undefined });
      return false;
    } finally {
      if (pending.current?.request === request) pending.current = undefined;
    }
  }, [enabled, sessionId, demoMode, kind, key, q, groupId, membersOnly, requestId]);

  const refresh = useCallback(() => {
    const committed = read();
    onRefresh?.(committed);
    return committed;
  }, [onRefresh, read]);

  useFocusEffect(useCallback(() => {
    if (!enabled || (!sessionId && !demoMode)) return;
    active.current = true;
    const live = !demoMode && liveDirectoryKinds.has(kind);
    const foreground = () => AppState.currentState === null || AppState.currentState === 'active';
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let disconnected = false;
    const revalidate = () => read(undefined, 'background');
    const schedulePoll = () => {
      if (!live || stopped || !foreground() || pollTimer !== undefined) return;
      pollTimer = setTimeout(async () => {
        pollTimer = undefined;
        if (stopped) return;
        if (foreground() && !disconnected) await revalidate();
        schedulePoll();
      }, staggeredPollMs(directoryPollMs));
    };
    const wake = () => {
      if (foreground() && !disconnected) void revalidate();
      schedulePoll();
    };
    initialTimer = setTimeout(() => {
      if (!live || foreground()) void refresh();
      schedulePoll();
    }, q ? searchDebounceMs : 0);
    const appState = live ? AppState.addEventListener('change', state => {
      if (state === 'active') wake();
      else {
        if (pollTimer !== undefined) clearTimeout(pollTimer);
        pollTimer = undefined;
        pending.current?.request.abort();
        pending.current = undefined;
      }
    }) : undefined;
    const network = live ? addNetworkStateListener(state => {
      if (state.isConnected === undefined) return;
      const reconnected = disconnected && state.isConnected;
      disconnected = !state.isConnected;
      if (reconnected) wake();
    }) : undefined;
    const unsubscribe = live && sessionId ? foregroundPush.subscribe(sessionId, ({ notificationKind }) => {
      if (notificationKind === 'FRIEND_REQUEST' || notificationKind === 'FRIEND_ACCEPTED') wake();
    }) : undefined;
    return () => {
      stopped = true;
      if (initialTimer !== undefined) clearTimeout(initialTimer);
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      appState?.remove();
      network?.remove();
      unsubscribe?.();
      active.current = false;
      pending.current?.request.abort();
      pending.current = undefined;
    };
  }, [demoMode, enabled, kind, q, read, refresh, sessionId]));

  const current = window?.key === key && enabled ? window : undefined;
  const more = () => {
    if (current?.nextCursor && !current.error && !current.loading) void read(current.nextCursor);
  };
  const updateRow = (id: string, replacement?: Row) => {
    if (latest.current?.key !== key) return;
    pending.current?.request.abort();
    pending.current = undefined;
    const next = { ...latest.current, loading: false, items: replacement
      ? latest.current.items.map(row => row.id === id ? replacement : row)
      : latest.current.items.filter(row => row.id !== id) };
    latest.current = next;
    setWindow(next);
  };
  return { items: current?.items ?? [], loading: enabled && (!current || Boolean(current.loading)),
    error: current?.error, errorKind: current?.errorKind, hasMore: Boolean(current?.nextCursor), more,
    retry: () => { if (current?.errorKind === 'more' && current.nextCursor) void read(current.nextCursor); else void refresh(); },
    refresh, remove: (id: string) => updateRow(id), replace: (row: Row) => updateRow(row.id, row) };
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
  return { id: value.id, editRevision: value.editRevision, title: value.name, description: value.description, tagIds: [...(value.tagIds ?? [])], sourceId: value.sourceId,
    borrowed: value.borrowed, listed: value.listed, everListed: value.everListed, builtIn: value.builtIn, isPublic: Boolean(value.shareId), shareId: value.shareId,
    questions: value.questions.map((prompt, position) => ({ id: `${value.id}-${position}`, prompt, position })) };
}
