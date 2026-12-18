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
import { TermsRecovery } from '@/features/account/terms-consent';
import { foregroundPush } from '@/foreground-notifications';

type Page<T> = { items: T[]; nextCursor?: string | null };
type DirectoryErrorKind = 'initial' | 'refresh' | 'more';
type LoadedPage<T> = Page<T> & { cursor?: string; stale?: boolean };
type Window<T> = Page<T> & { key: string; pages?: LoadedPage<T>[]; denied?: boolean; termsRequired?: boolean; loading?: boolean; restoring?: boolean; error?: string; errorKind?: DirectoryErrorKind; retryAt?: number };
type Rows = { people: PersonLookup; friends: ApiPerson; requests: FriendRequest; groups: GroupSummary; blocks: ApiPerson; templates: ApiTemplate };

// Relationship state can change on another phone while this directory remains open.
// Keep the live lists fresh without adding background traffic to the other directories.
const liveDirectoryKinds = new Set<keyof Rows>(['people', 'friends', 'requests', 'groups']);
const directoryPollMs = 15_000;
type ReadMode = 'explicit' | 'background' | 'visible' | 'restore';

export function useDirectory<K extends keyof Rows>(kind: K, search: string, enabled = true, groupId?: string,
  { membersOnly, requestId, onRefresh, restorePageDepth }: {
    membersOnly?: boolean; requestId?: string; onRefresh?: (committed: Promise<boolean>) => void; restorePageDepth?: boolean;
  } = {}) {
  const { sessionId, demoMode, user } = useSession();
  const demo = useData();
  const q = kind === 'templates' || kind === 'groups' ? search.trim() : search.trim().replace(/^@(?=.)/, '');
  const key = JSON.stringify([sessionId, user?.acceptedTermsVersion, kind, q, groupId, membersOnly, requestId, enabled]);
  type Row = Rows[K];
  const [window, setWindow] = useState<Window<Row>>();
  const active = useRef(false);
  const pending = useRef<{ request: AbortController; mode: ReadMode } | undefined>(undefined);
  const latest = useRef<Window<Row> | undefined>(undefined);
  const visible = useRef<Set<string> | undefined>(undefined);
  const wakeVisible = useRef<() => void>(undefined);
  const setVisible = useCallback((ids: string[]) => {
    visible.current = new Set(ids);
    wakeVisible.current?.();
  }, []);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { item: { id: string } }[] }) => {
    setVisible(viewableItems.map(({ item }) => item.id));
  }, [setVisible]);
  useLayoutEffect(() => { visible.current = undefined; }, [key]);
  const demoRef = useRef(demo);
  useLayoutEffect(() => { demoRef.current = demo; }, [demo]);

  const read = useCallback(async (cursor?: string, mode: ReadMode = 'explicit') => {
    if (!enabled || !active.current || (!sessionId && !demoMode)) return false;
    const cached = latest.current?.key === key ? latest.current : undefined;
    if (mode !== 'explicit' && (pending.current || cached?.denied || (cached?.retryAt ?? 0) > Date.now())) {
      if (mode === 'restore' && cached && !pending.current) {
        setWindow({ ...cached, items: [], loading: false, restoring: false,
          errorKind: 'initial', error: cached.error ?? 'Couldn’t load this list. Try again.' });
      }
      return false;
    }
    if (cursor && pending.current?.mode === 'explicit') return false;
    // An explicit read after a mutation must replace any pre-mutation snapshot.
    pending.current?.request.abort();
    const request = new AbortController();
    pending.current = { request, mode };
    const save = (next: Window<Row>) => { latest.current = next; setWindow(next); };
    if (mode === 'explicit' || mode === 'restore' || !cached) {
      save({ ...cached, items: mode === 'restore' ? [] : cached?.items ?? [], key, loading: true, restoring: mode === 'restore', error: undefined });
    }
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
          : kind === 'templates' ? templates.map(t => ({ ...t, editRevision: t.editRevision ?? 1, tagIds: new Set(t.tagIds), shareId: t.shareId ?? undefined, name: t.title, questions: t.questions.map(v => v.prompt), builtIn: false }))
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
      const previous = cached?.pages ?? [];
      const pages: LoadedPage<Row>[] = cursor ? [...previous] : [];
      const pagesToRead = !cursor && (restorePageDepth || mode !== 'explicit') ? Math.max(previous.length, 1) : 1;
      let nextCursor = cursor;
      for (let index = 0; index < pagesToRead; index++) {
        const old = previous[index];
        // Always check the head and follow changed boundaries using the new cursor.
        // An unchanged offscreen page can wait until it scrolls back into view.
        const viewport = visible.current;
        if (index > 0 && mode !== 'restore' && mode !== 'explicit' && old && old.cursor === nextCursor && viewport
            && !old.items.some(item => viewport.has(item.id))) {
          pages.push(mode === 'visible' ? old : { ...old, stale: true });
          nextCursor = old.nextCursor ?? undefined;
        } else {
          const page = await loadPage(nextCursor);
          if (request.signal.aborted) return false;
          pages.push({ items: page.items as Row[], cursor: nextCursor, nextCursor: page.nextCursor });
          nextCursor = page.nextCursor ?? undefined;
        }
        if (!nextCursor) break;
      }
      const rows = new Map<string, Row>();
      for (const page of pages) for (const row of page.items) rows.set(row.id, row);
      save({ key, pages, items: [...rows.values()], nextCursor });
      return true;
    } catch (failure) {
      if (request.signal.aborted) return false;
      const denied = accessDenialStatus(failure);
      if (denied) save({ key, items: [], loading: true, denied: true });
      const error = await describeApiError(failure, 'Couldn’t load this list.');
      const offline = !denied && await failedOffline(failure);
      if (request.signal.aborted) return false;
      const items = denied || mode === 'restore' ? [] : cached?.items ?? [];
      const errorKind = !items.length ? 'initial' : cursor ? 'more' : 'refresh';
      save({ key, items, denied: Boolean(denied), termsRequired: error.code === 'TERMS_REQUIRED', pages: denied ? undefined : cached?.pages,
        nextCursor: denied ? undefined : cursor ?? cached?.nextCursor, errorKind,
        error: offline ? offlineMessage('this list') : error.message,
        retryAt: error.retryAfterSeconds ? backgroundRetryAt(error.retryAfterSeconds) : undefined });
      return false;
    } finally {
      if (pending.current?.request === request) {
        pending.current = undefined;
        // A skipped page may have scrolled onscreen while a later page was loading.
        if (!latest.current?.error) wakeVisible.current?.();
      }
    }
  }, [enabled, sessionId, demoMode, kind, key, q, groupId, membersOnly, requestId, restorePageDepth]);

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
    if (live) wakeVisible.current = () => {
      const current = latest.current;
      if (foreground() && !disconnected && current?.key === key && current.pages?.some(page =>
        page.stale && page.items.some(item => visible.current?.has(item.id)))) {
        void read(undefined, 'visible');
      }
    };
    initialTimer = setTimeout(() => {
      if (!live || foreground()) {
        if (restorePageDepth) void read(undefined, 'restore');
        else void refresh();
      }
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
      wakeVisible.current = undefined;
      if (initialTimer !== undefined) clearTimeout(initialTimer);
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      appState?.remove();
      network?.remove();
      unsubscribe?.();
      active.current = false;
      pending.current?.request.abort();
      pending.current = undefined;
      if (restorePageDepth) setWindow(undefined);
    };
  }, [demoMode, enabled, key, kind, q, read, refresh, sessionId, restorePageDepth]));

  const current = window?.key === key && enabled ? window : undefined;
  const more = () => {
    if (current?.nextCursor && !current.error && !current.loading) void read(current.nextCursor);
  };
  const updateRow = (id: string, replacement?: Row) => {
    if (latest.current?.key !== key) return;
    pending.current?.request.abort();
    pending.current = undefined;
    const update = (items: Row[]) => replacement
      ? items.map(row => row.id === id ? replacement : row)
      : items.filter(row => row.id !== id);
    const next = { ...latest.current, loading: false, items: update(latest.current.items),
      pages: latest.current.pages?.map(page => ({ ...page, items: update(page.items) })) };
    latest.current = next;
    setWindow(next);
  };
  return { setVisible, onViewableItemsChanged, items: current?.items ?? [], loading: enabled && (!current || Boolean(current.loading)),
    restoring: Boolean(restorePageDepth && enabled && (!current || current.restoring)),
    termsRequired: current?.termsRequired, error: current?.error, errorKind: current?.errorKind, hasMore: Boolean(current?.nextCursor), more,
    retry: () => { if (current?.errorKind === 'more' && current.nextCursor) void read(current.nextCursor); else void refresh(); },
    refresh, remove: (id: string) => updateRow(id), replace: (row: Row) => updateRow(row.id, row) };
}

type Paging = { termsRequired?: boolean; loading: boolean; error?: string; errorKind?: DirectoryErrorKind; hasMore: boolean; more: () => void; retry: () => void };

export function PageControls({ page, label = 'Load more', placement, section }: {
  page: Paging; label?: string; placement?: 'header' | 'footer'; section?: boolean;
}) {
  if (page.error) {
    const location = page.errorKind === 'refresh' ? 'header' : 'footer';
    if (placement && placement !== location) return null;
    if (page.termsRequired) return <TermsRecovery />;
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
