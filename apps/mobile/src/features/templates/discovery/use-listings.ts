import { useCallback, useMemo, useRef, useState } from 'react';
import { type InfiniteData, useInfiniteQuery } from '@tanstack/react-query';
import { DiscoveryApi, type ListingPage, type SearchListingsRequest } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { searchDebounceMs } from '@/client-policy';
import { useDirectoryClient, uniqueRows } from '@/directory-query';
import { useFocusedReload } from '@/use-focused-reload';

export function useListings(sessionId: string, params: SearchListingsRequest, enabled: boolean, author?: string) {
  const { client } = useDirectoryClient();
  const key = JSON.stringify(['discovery', sessionId, params]);
  const [scope, setScope] = useState<{ key: string; signal: AbortSignal }>();
  const signal = scope?.key === key ? scope.signal : undefined;
  const portfolioRead = useRef<AbortController | null>(null);
  const [portfolioError, setPortfolioError] = useState('');
  const retry = useFocusedReload(useCallback(() => {
    if (!enabled) return;
    const request = new AbortController();
    setPortfolioError('');
    const timer = setTimeout(() => setScope({ key, signal: request.signal }), searchDebounceMs);
    return () => {
      clearTimeout(timer);
      request.abort();
      portfolioRead.current?.abort();
      // The focused observer releases its own request when the key changes.
      setScope(undefined);
    };
  }, [key, enabled]));
  const queryKey = [key, Boolean(signal)];
  const query = useInfiniteQuery({
    queryKey, enabled: Boolean(signal && !signal.aborted && isApiSessionCurrent(sessionId)),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      try {
        return await new DiscoveryApi(createApiConfiguration({ sessionId })).searchListings(
          { ...params, cursor: pageParam }, { signal });
      } catch (cause) {
        if (signal.aborted) throw cause;
        const denied = accessDenialStatus(cause);
        if (denied && !signal.aborted) client.setQueryData(queryKey, { pages: [], pageParams: [] });
        const failure = await describeApiError(cause, 'Couldn’t load templates.');
        throw Object.assign(new Error(failure.message), { cursor: denied ? undefined : pageParam });
      }
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
  }, client);
  const currentPage = useMemo(() => {
    const data = query.data;
    if (!signal || signal.aborted || !data?.pages.length || !isApiSessionCurrent(sessionId)) return;
    return { ...data.pages[0], items: uniqueRows(data), nextCursor: data.pages.at(-1)?.nextCursor };
  }, [query.data, sessionId, signal]);
  function updatePages(change?: (page: ListingPage) => ListingPage, stop = false) {
    if (!signal || signal.aborted || !isApiSessionCurrent(sessionId)) return;
    if (stop) void client.cancelQueries({ queryKey });
    client.setQueryData<InfiniteData<ListingPage>>(queryKey, data => data && (change
      ? { ...data, pages: data.pages.map(change) } : { pages: [], pageParams: [] }));
  }
  async function refreshPortfolio() {
    if (!signal || signal.aborted || !isApiSessionCurrent(sessionId) || !author) return;
    portfolioRead.current?.abort();
    const request = new AbortController();
    portfolioRead.current = request;
    const current = () => !request.signal.aborted && !signal.aborted && isApiSessionCurrent(sessionId);
    setPortfolioError('');
    try {
      const stats = await new DiscoveryApi(createApiConfiguration({ sessionId })).getTemplateAuthorStats(
        { username: author }, { signal: request.signal });
      if (current()) updatePages(p => ({
        ...p, ...stats,
        ...(stats.authorTemplateCount === 0 && { items: [], nextCursor: undefined }),
      }), stats.authorTemplateCount === 0);
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t refresh author ratings.');
      if (current()) {
        if (accessDenialStatus(cause)) updatePages(undefined, true);
        else updatePages(p => ({
          ...p, authorTemplateCount: undefined, authorRatingCount: undefined, authorStarSum: undefined,
        }));
        setPortfolioError(failure.message);
      }
    }
  }
  return { signal, portfolioError, refreshPortfolio, currentPage, updatePages,
    error: query.error as (Error & { cursor?: string }) | null,
    loading: query.isPending || query.isFetching, retry,
    next: () => { if (currentPage?.nextCursor && !query.isFetching) void query.fetchNextPage({ cancelRefetch: false }); } };
}
