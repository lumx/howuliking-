export type FeedPage<T> = { items: T[]; next?: string; tag?: string };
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

export async function updateFeedPages<T>(
  previous: FeedPage<T>[], mode: 'refresh' | 'poll' | 'more', load: LoadPage<T>,
): Promise<FeedPage<T>[]> {
  if (mode === 'more') {
    const next = previous.at(-1)?.next;
    if (!next) return previous;
    const page = await load(next);
    return page ? [...previous, page] : previous;
  }

  const pages: FeedPage<T>[] = [];
  let cursor: string | undefined;
  for (let index = 0; index < Math.max(previous.length, 1); index += 1) {
    const previousCursor = index === 0 ? undefined : previous[index - 1]?.next;
    const cached = mode === 'poll' && previousCursor === cursor ? previous[index] : undefined;
    let page: FeedPage<T> | undefined;
    try {
      page = await load(cursor, cached?.tag) ?? cached;
      if (!page) throw new Error('The feed page could not be revalidated.');
    } catch (cause) {
      if (pages.length) throw new FeedPageError(pages, cause);
      throw cause;
    }
    pages.push(page);
    cursor = page.next;
    if (!cursor) break;
  }
  return pages;
}

export function feedItems<T extends { id: string }>(pages: FeedPage<T>[]) {
  const seen = new Set<string>();
  return pages.flatMap(({ items }) => items.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }));
}
