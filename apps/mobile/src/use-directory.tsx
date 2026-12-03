import { searchDebounceMs } from '@/client-policy';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { FriendRequest, GroupSummary, Person as ApiPerson, PersonLookup, Template as ApiTemplate } from '@howuliking/api-client';
import { api, type Template } from '@/api';
import { useData, useSession } from '@/state';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { Button, ErrorState, Notice } from '@/components/ui';

type Page<T> = { items: T[]; nextCursor?: string | null };
type DirectoryErrorKind = 'initial' | 'refresh' | 'more';
type Window<T> = Page<T> & { key: string; loading?: boolean; error?: string; errorKind?: DirectoryErrorKind };
type Rows = { people: PersonLookup; friends: ApiPerson; requests: FriendRequest; groups: GroupSummary; blocks: ApiPerson; templates: ApiTemplate };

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
  const active = useRef<AbortController | undefined>(undefined);
  const pending = useRef<AbortController | undefined>(undefined);
  const latest = useRef<Window<Row> | undefined>(undefined);
  const demoRef = useRef(demo);
  useLayoutEffect(() => { demoRef.current = demo; }, [demo]);

  const read = useCallback(async (cursor?: string) => {
    if (!enabled || !active.current || (!sessionId && !demoMode)) return false;
    if (cursor && pending.current) return false;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const cached = latest.current?.key === key ? latest.current : undefined;
    const save = (next: Window<Row>) => { latest.current = next; setWindow(next); };
    save({ ...cached, items: cached?.items ?? [], key, loading: true, error: undefined });
    try {
      const params = { q, cursor, groupId, membersOnly, requestId };
      const options = { signal: request.signal };
      let page: Page<Rows[keyof Rows]>;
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
        page = { items: kind === 'people' ? items : items.filter(item => JSON.stringify(item).toLowerCase().includes(q.toLowerCase())) };
      } else {
        const clients = api.clients(sessionId!);
        switch (kind) {
          case 'people': page = { items: await clients.people.searchPeople({ q }, options) }; break;
          case 'friends': page = await clients.people.pageFriends(params, options); break;
          case 'requests': page = await clients.people.pageRequests(params, options); break;
          case 'groups': page = await clients.groups.pageGroups(params, options); break;
          case 'blocks': page = await clients.people.pageBlocks(params, options); break;
          case 'templates': page = await clients.templates.pageTemplates(params, options); break;
          default: throw new Error('Unknown directory');
        }
      }
      if (request.signal.aborted) return false;
      const rows = new Map((cursor ? cached?.items ?? [] : []).map(row => [row.id, row]));
      for (const row of page.items) rows.set(row.id, row as Row);
      save({ key, items: [...rows.values()], nextCursor: page.nextCursor });
      return true;
    } catch (failure) {
      if (request.signal.aborted) return false;
      const denied = accessDenialStatus(failure);
      if (denied) save({ key, items: [], loading: true });
      const error = await describeApiError(failure, 'Couldn’t load this list.');
      if (request.signal.aborted) return false;
      const items = denied ? [] : cached?.items ?? [];
      const errorKind = !items.length ? 'initial' : cursor ? 'more' : 'refresh';
      save({ key, items, nextCursor: denied ? undefined : cursor, error: error.message, errorKind });
      return false;
    } finally {
      if (pending.current === request) pending.current = undefined;
    }
  }, [enabled, sessionId, demoMode, kind, key, q, groupId, membersOnly, requestId]);

  const refresh = useCallback(() => {
    const committed = read();
    onRefresh?.(committed);
    return committed;
  }, [onRefresh, read]);

  useFocusEffect(useCallback(() => {
    active.current = new AbortController();
    const timer = setTimeout(() => void refresh(), q ? searchDebounceMs : 0);
    return () => {
      clearTimeout(timer);
      active.current = undefined;
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [q, refresh]));

  const current = window?.key === key && enabled ? window : undefined;
  const more = () => {
    if (current?.nextCursor && !current.error && !current.loading) void read(current.nextCursor);
  };
  const remove = (id: string) => {
    if (latest.current?.key !== key) return;
    pending.current?.abort();
    pending.current = undefined;
    const next = { ...latest.current, loading: false, items: latest.current.items.filter(row => row.id !== id) };
    latest.current = next;
    setWindow(next);
  };
  return { items: current?.items ?? [], loading: enabled && (!current || Boolean(current.loading)),
    error: current?.error, errorKind: current?.errorKind, hasMore: Boolean(current?.nextCursor), more,
    retry: () => { if (current?.nextCursor) void read(current.nextCursor); else void refresh(); },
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
  return { id: value.id, editRevision: value.editRevision, title: value.name, description: value.description, tagIds: [...(value.tagIds ?? [])], sourceId: value.sourceId,
    borrowed: value.borrowed, listed: value.listed, everListed: value.everListed, builtIn: value.builtIn, isPublic: Boolean(value.shareId), shareId: value.shareId,
    questions: value.questions.map((prompt, position) => ({ id: `${value.id}-${position}`, prompt, position })) };
}
