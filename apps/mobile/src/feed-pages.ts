import { privateViewTiming, staggeredPollMs } from './client-policy.ts';

export function hasCurrentFeedAccess(verifiedAt: number | undefined, now = performance.now()) {
  return verifiedAt !== undefined && now - verifiedAt < privateViewTiming.maxAgeMs;
}

export function showNotificationDot(item: { unread?: boolean | null; readAt?: string | null }, markedReadAt?: string) {
  return item.unread === true || (markedReadAt !== undefined && item.readAt === markedReadAt);
}

export function feedPollDelay(startedAt: number, now = performance.now(), random = Math.random()) {
  return Math.max(0, startedAt + staggeredPollMs(privateViewTiming.feedPollMs, random) - now);
}

export type FeedPage<T> = { items: T[]; next?: string; tag?: string; verifiedAt?: number };
type LoadPage<T> = (cursor?: string, tag?: string) => Promise<FeedPage<T> | undefined>;

export class FeedPageError<T> extends Error {
  readonly pages: FeedPage<T>[];
  readonly failure: unknown;

  constructor(pages: FeedPage<T>[], failure: unknown) {
    super('Could not revalidate all feed pages.');
    this.pages = pages;
    this.failure = failure;
  }
}

export async function updateFeedPages<T extends { id: string }>(
  previous: FeedPage<T>[], mode: 'refresh' | 'poll' | 'more', load: LoadPage<T>, visible: ReadonlySet<string>,
): Promise<FeedPage<T>[]> {
  if (mode === 'more') {
    const next = previous.at(-1)?.next;
    if (!next) return previous;
    const verifiedAt = performance.now();
    const page = await load(next);
    return page ? [...previous, { ...page, verifiedAt }] : previous;
  }

  const pages: FeedPage<T>[] = [];
  let cursor: string | undefined;
  for (let index = 0; index < Math.max(previous.length, 1); index += 1) {
    const previousCursor = index === 0 ? undefined : previous[index - 1]?.next;
    if (index > 0) {
      if (previousCursor !== cursor) break;
      if (!previous[index].items.some(item => visible.has(item.id))) {
        pages.push(previous[index]);
        cursor = previous[index].next;
        continue;
      }
    }
    const cached = mode === 'poll' && previousCursor === cursor ? previous[index] : undefined;
    let page: FeedPage<T> | undefined;
    const verifiedAt = performance.now();
    try {
      page = await load(cursor, cached?.tag) ?? cached;
      if (!page) throw new Error('The feed page could not be revalidated.');
    } catch (cause) {
      if (pages.length) throw new FeedPageError(pages, cause);
      throw cause;
    }
    pages.push({ ...page, verifiedAt });
    cursor = page.next;
    if (!cursor) break;
  }
  return pages;
}

export function feedSnapshot<T extends { id: string }>(pages: FeedPage<T>[]) {
  const verified = new Map<string, number | undefined>();
  const items: T[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (verified.has(item.id)) continue;
      verified.set(item.id, page.verifiedAt);
      items.push(item);
    }
  }
  return { items, verified };
}
