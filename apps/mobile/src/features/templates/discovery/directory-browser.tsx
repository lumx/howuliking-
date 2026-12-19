import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { FlatList, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DiscoveryApi, type Listing, type ListingPage, type TemplateSort } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import {
  Button, ChoiceRow, Dialog, Divider, ErrorState, LoadingState, IconButton, FormSection,
  KeyboardLayout, Notice, RowGroup, SearchField, SectionHeading,
} from '@/design-system/ui';
import { searchDebounceMs } from '@/client-policy';
import { templatePositions } from '@/features/templates/listing-podium';
import { TagPicker, templateTagLabel } from '@/features/templates/template-tags';
import { useTemplateListScroll, type ListPosition } from '../template-list-scroll';
import { useFocusedReload } from '@/use-focused-reload';
import { useStyles } from './styles';
import {
  defaultDiscoverSort, isDefaultSort, minimumRatings, ratingSummary, roundedRating,
  sortDescriptions, sortLabels, sorts, type CardProps, type DefaultSort,
} from './constants';
import { TermsRecovery } from '@/features/account/terms-consent';
import { ListingCard } from './listing-card';
import { DirectorySkeleton } from './directory-skeleton';

type DirectoryFilters = { q: string; tags: string[]; minRating?: number; browseSort?: DefaultSort; searchSort?: TemplateSort };
type DirectoryView = ListPosition & { loaded?: { key: string; depth: number } };

export function useDirectoryView(author?: string) {
  const viewRef = useRef<DirectoryView>({ offset: 0 });
  const [applied, setApplied] = useState<DirectoryFilters>({ q: author ? '@' + author : '', tags: [] });
  return { viewRef, applied, setApplied };
}

function forgetResults(view: DirectoryView) {
  view.loaded = undefined;
  view.key = undefined;
  view.offset = 0;
}

function appendPage(head: ListingPage, tail: ListingPage): ListingPage {
  const rows = new Map([...head.items, ...tail.items].map(item => [item.id, item]));
  return { ...head, nextCursor: tail.nextCursor, items: [...rows.values()] };
}

export function DirectoryBrowser({ sessionId, owner, picker, onUse, favourites, header, view }: Omit<CardProps, 'onAuthor'> & {
  favourites: boolean; header: ReactNode; view: ReturnType<typeof useDirectoryView>;
}) {
  const styles = useStyles();
  const router = useRouter();
  const { viewRef, applied, setApplied } = view;
  const { q, tags, minRating, browseSort, searchSort } = applied;
  const [defaultSort, setDefaultSort] = useState<{ owner: string; sort: DefaultSort }>();
  const [savingDefault, setSavingDefault] = useState(false);
  const [defaultError, setDefaultError] = useState('');
  const preferenceKey = 'hul-discover-sort:' + owner;
  const query = q.trim();
  const hasSearch = Boolean(query);
  const author = query.startsWith('@') ? query.slice(1) : undefined;
  const hasTitleSearch = hasSearch && author === undefined;
  const savedSort = defaultSort?.owner === owner ? defaultSort.sort : undefined;
  const preferenceReady = favourites || savedSort !== undefined;
  const canLoad = preferenceReady || hasSearch;
  const baseSort = hasTitleSearch ? 'match' : hasSearch || favourites ? 'newest' : savedSort ?? defaultDiscoverSort;
  const sort = (hasSearch ? searchSort : browseSort) ?? baseSort;
  const changeQuery = (value: string) => {
    const next = value.trim();
    const sameKind = hasSearch && next && next.startsWith('@') === (author !== undefined);
    setApplied({ ...applied, q: value, searchSort: sameKind ? searchSort : undefined });
  };
  useEffect(() => {
    if (favourites) return;
    let active = true;
    const apply = (value: string | null) => {
      if (active) setDefaultSort({ owner, sort: isDefaultSort(value) ? value : defaultDiscoverSort });
    };
    void AsyncStorage.getItem(preferenceKey).then(apply, () => apply(null));
    return () => { active = false; };
  }, [favourites, owner, preferenceKey]);
  const [filters, setFilters] = useState<{
    sort: TemplateSort; tags: string[]; minRating?: number; makeDefault?: boolean;
  }>();
  const ratingIndex = minimumRatings.indexOf(filters?.minRating ?? 0);
  const [advancedFilters, setAdvancedFilters] = useState(false);
  function openFilters() {
    setDefaultError('');
    setAdvancedFilters(tags.length > 0 || minRating !== undefined);
    setFilters({ sort, tags, minRating });
  }

  async function applyFilters() {
    if (!filters || savingDefault) return;
    const next = filters.sort;
    if (filters.makeDefault && isDefaultSort(next)) {
      setSavingDefault(true);
      try {
        await AsyncStorage.setItem(preferenceKey, next);
        setDefaultSort({ owner, sort: next });
      } catch {
        setDefaultError('Couldn’t save your default sort. Try again or uncheck the default option.');
        return;
      } finally {
        setSavingDefault(false);
      }
    }
    const override = next === baseSort ? undefined : next;
    const updated = { ...applied, tags: filters.tags, minRating: filters.minRating };
    if (hasSearch) updated.searchSort = override;
    if (filters.makeDefault) updated.browseSort = undefined;
    else if (!hasSearch && isDefaultSort(next)) updated.browseSort = next === baseSort ? undefined : next;
    setApplied(updated);
    setFilters(undefined);
  }
  const queryKey = JSON.stringify([sessionId, owner, query, tags, sort, favourites, minRating]);
  const [page, setPage] = useState<ListingPage & { queryKey: string; signal: AbortSignal }>();
  const [error, setError] = useState<{ key: string; message: string; termsRequired?: boolean; cursor?: string }>();
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const loadingPage = useRef(false);
  const portfolioRead = useRef<AbortController | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [portfolioError, setPortfolioError] = useState('');
  const read = useCallback(async (signal: AbortSignal, cursor?: string) => {
    const current = () => !signal.aborted && isApiSessionCurrent(sessionId);
    if (!current() || loadingPage.current) return;
    loadingPage.current = true;
    setLoading(true); setError(undefined);
    try {
      const api = new DiscoveryApi(createApiConfiguration({ sessionId }));
      const load = (cursor?: string) => api.searchListings(
        { q: query, tags: tags.join(','), sort, favourites, minRating, cursor }, { signal });
      const depth = viewRef.current.loaded?.key === queryKey ? viewRef.current.loaded.depth : 1;
      let fresh = await load(cursor);
      let loaded = 1;
      // Rebuild the visited window using fresh cursor boundaries after tab switches and route focus.
      while (!cursor && loaded < depth && fresh.nextCursor && current()) {
        fresh = appendPage(fresh, await load(fresh.nextCursor));
        loaded++;
      }
      if (!current()) return;
      viewRef.current.loaded = { key: queryKey, depth: cursor ? depth + 1 : loaded };
      setPage(previous => {
        if (!cursor) return { ...fresh, queryKey, signal };
        if (!previous || previous.queryKey !== queryKey || previous.nextCursor !== cursor) return previous;
        return { ...appendPage(previous, fresh), queryKey, signal };
      });
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t load templates.');
      if (current()) {
        const denied = accessDenialStatus(cause);
        if (denied) {
          forgetResults(viewRef.current);
          setPage(undefined);
        }
        setError({ key: queryKey, message: failure.message, termsRequired: failure.code === 'TERMS_REQUIRED', cursor: denied ? undefined : cursor });
      }
    } finally {
      if (current()) { loadingPage.current = false; setLoading(false); }
    }
  }, [sessionId, query, tags, sort, favourites, minRating, queryKey, viewRef]);
  const retry = useFocusedReload(useCallback(() => {
    if (!canLoad) return;
    const request = new AbortController();
    active.current = request; loadingPage.current = false; setLoading(true); setPage(undefined); setError(undefined); setPortfolioError(''); setUnavailable(false);
    const timer = setTimeout(() => void read(request.signal), searchDebounceMs);
    return () => { request.abort(); portfolioRead.current?.abort(); clearTimeout(timer); active.current = null; setPage(undefined); };
  }, [read, canLoad]));
  async function refreshPortfolio() {
    const scope = active.current;
    if (!scope || scope.signal.aborted || !isApiSessionCurrent(sessionId) || !author) return;
    portfolioRead.current?.abort();
    const request = new AbortController();
    portfolioRead.current = request;
    const current = () => !request.signal.aborted && !scope.signal.aborted && isApiSessionCurrent(sessionId);
    setPortfolioError('');
    try {
      const stats = await new DiscoveryApi(createApiConfiguration({ sessionId })).getTemplateAuthorStats(
        { username: author }, { signal: request.signal });
      if (current()) setPage(p => p && ({
        ...p, ...stats,
        ...(stats.authorTemplateCount === 0 && { items: [], nextCursor: undefined }),
      }));
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t refresh author ratings.');
      if (current()) {
        const denied = accessDenialStatus(cause);
        if (denied) forgetResults(viewRef.current);
        setPage(p => denied ? undefined : p && ({
          ...p, authorTemplateCount: undefined, authorRatingCount: undefined, authorStarSum: undefined,
        }));
        setPortfolioError(failure.message);
      }
    }
  }
  const currentPage = canLoad && page?.queryKey === queryKey ? page : undefined;
  const currentError = error?.key === queryKey ? error : undefined;
  const scroll = useTemplateListScroll<Listing>(viewRef, canLoad ? queryKey : undefined, Boolean(currentPage));
  const favouriteLeaders = favourites && sort === 'used' && !hasSearch
    ? currentPage?.items.filter(row => row.useCount > 0).slice(0, templatePositions.length) ?? []
    : [];
  const rankedFavourites = favouriteLeaders.length > 0;
  const podiumList = !favourites || rankedFavourites;
  const highlightList = !favourites || !hasSearch;
  const signal = currentPage?.signal;
  const next = () => { if (active.current && currentPage?.nextCursor) void read(active.current.signal, currentPage.nextCursor); };
  const filtersApplied = sort !== baseSort || tags.length > 0 || minRating !== undefined;
  const emptyPicker = picker && currentPage && !currentPage.items.length && !currentPage.nextCursor
    && !loading && !currentError && !portfolioError && !hasSearch && !filtersApplied && sort !== 'rated';
  if (currentError?.termsRequired) return <KeyboardLayout>{header}<TermsRecovery onAccepted={retry}
    message={favourites ? 'Review the updated terms to see your favourite templates.'
      : 'Review the updated terms to browse templates shared by others.'} /></KeyboardLayout>;
  const filterSummary = [sortLabels[sort], minRating === undefined ? undefined : `${minRating}+ stars`, ...tags.map(templateTagLabel)]
    .filter(Boolean).join(' · ');
  const heading = favourites ? (rankedFavourites ? 'Most-used templates' : 'Favourited listings')
    : hasSearch ? 'Search results' : undefined;
  const emptyMessage = sort === 'rated'
    ? (favourites ? 'No rated favourites match.' : 'No rated templates match.')
    : filtersApplied || hasSearch ? (favourites ? 'No matching favourites.' : 'No matching templates.')
    : favourites ? 'Tap the heart on a template in Discover to save it here.' : 'No public templates yet. You can create one in My templates.';
  return <>
    <KeyboardLayout>
      {unavailable && <Notice message="This template is no longer available in Discover." persistent
        action={{ label: 'Dismiss', onPress: () => setUnavailable(false) }} />}
      <FlatList {...scroll} data={currentPage?.items ?? []} keyExtractor={item => item.id}
        ItemSeparatorComponent={highlightList ? undefined : Divider} contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled" onEndReached={currentError ? undefined : next} ListHeaderComponent={<>{header}
          {!emptyPicker && <SearchField wrapLabel label="Search by title or @username" value={q} onChangeText={changeQuery}
            filter={{ label: `Filter and sort · ${filterSummary}`, summary: filterSummary, interactiveSummary: true,
              active: filtersApplied, onPress: openFilters }} />}
          {currentPage?.authorTemplateCount !== undefined && <Text style={styles.body}>
            {`@${author} · ${currentPage.authorTemplateCount} ${currentPage.authorTemplateCount === 1 ? 'template' : 'templates'} · ${ratingSummary('Portfolio', currentPage.authorStarSum ?? 0, currentPage.authorRatingCount ?? 0)}`}
          </Text>}
          {portfolioError && <Notice message={portfolioError} action={{ label: 'Retry', onPress: () => {
            if (page) void refreshPortfolio(); else retry();
          } }} />}
          {heading && Boolean(currentPage?.items.length) && <SectionHeading title={heading} divided />}
        </>}
        renderItem={({ item, index }) => {
          if (!signal) return null;
          const positionIndex = rankedFavourites ? favouriteLeaders.findIndex(row => row.id === item.id) : index;
          const position = highlightList ? templatePositions[positionIndex] : undefined;
          const previousId = currentPage?.items[index - 1]?.id;
          const followsPlainRow = rankedFavourites
            ? !favouriteLeaders.some(leader => leader.id === previousId)
            : index > templatePositions.length;
          return <>
            {highlightList && !position && index > 0 && followsPlainRow && <Divider />}
            <ListingCard summary={item} owner={owner} sessionId={sessionId} picker={picker} signal={signal}
              podiumList={podiumList} showUses={sort === 'used'} position={position}
              discovery={!favourites}
              onUse={onUse} onAuthor={!favourites && author?.toLowerCase() === item.author?.toLowerCase()
                ? undefined : name => router.push({ pathname: '/templates', params: { author: name, picker } })}
              onPortfolioChanged={() => void refreshPortfolio()}
              onUnavailable={() => {
                setUnavailable(true);
                setPage(p => p && ({ ...p, items: p.items.filter(t => t.id !== item.id) }));
                void refreshPortfolio();
              }}
              onChange={row => {
                if (!row.listed) setUnavailable(true);
                setPage(p => p && ({ ...p,
                  items: !row.listed || (favourites && !row.favourited)
                    || ((sort === 'rated' || minRating !== undefined) && row.ratingCount === 0)
                    || (minRating !== undefined && roundedRating(row.starSum, row.ratingCount) < minRating)
                    ? p.items.filter(t => t.id !== row.id)
                    : p.items.map(t => t.id === row.id ? row : t),
                }));
              }} />
          </>;
        }}
        ListEmptyComponent={currentError && !currentError.cursor ? <ErrorState message={currentError.message} action={{ label: 'Retry', onPress: retry }} />
          : !currentError && !currentPage && !portfolioError ? (favourites ? <LoadingState message="Loading templates" /> : <DirectorySkeleton />)
          : !currentError && !loading && !portfolioError && currentPage ? <View style={styles.card}>
            <Text style={styles.body}>{emptyMessage}</Text>
            {(filtersApplied || hasSearch) && <Button label="Clear search and filters" variant="secondary" onPress={() => {
              setApplied({ q: '', tags: [] });
              setDefaultError('');
            }} />}
          </View> : undefined}
        ListFooterComponent={currentError?.cursor ? <Notice message={currentError.message} action={{ label: 'Retry', onPress: () => {
          if (active.current) void read(active.current.signal, currentError.cursor);
        } }} /> : loading && currentPage ? (favourites ? <LoadingState message="Loading templates" /> : <DirectorySkeleton more />)
          : !currentError && currentPage?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />
    </KeyboardLayout>
    {filters && <Dialog title="Filter and sort" fixedHeader onClose={() => { if (!savingDefault) setFilters(undefined); }}
      primaryAction={<Button label="Apply filters" disabled={savingDefault} busy={savingDefault} onPress={() => void applyFilters()} />}
      titleAction={<Button label="Reset" accessibilityLabel="Reset filters and sort"
        variant="ghost" disabled={savingDefault} onPress={() => {
          setFilters({ sort: baseSort, tags: [] });
          setDefaultError('');
        }} />}>
      <View pointerEvents={savingDefault ? 'none' : 'auto'}>
        <Text accessibilityRole="header" style={styles.heading}>Sort by</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Sort by">
          <RowGroup>{sorts.map(option => <ChoiceRow key={option} role="radio"
            label={!favourites && option === savedSort ? sortLabels[option] + ' · Default' : sortLabels[option]}
            detail={option === 'match' ? 'Available for title searches.' : undefined}
            checked={filters.sort === option} disabled={option === 'match' && !hasTitleSearch} onPress={() => {
              setDefaultError('');
              setFilters({ ...filters, sort: option, makeDefault: false });
            }} />)}</RowGroup>
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.sortDescription}>{sortDescriptions[filters.sort]}</Text>
        {!favourites && preferenceReady && filters.sort !== savedSort && isDefaultSort(filters.sort) &&
          <ChoiceRow label="Use this sort by default" checked={!!filters.makeDefault} onPress={() => {
            setDefaultError('');
            setFilters({ ...filters, makeDefault: !filters.makeDefault });
          }} />}
        {defaultError && <Notice transient message={defaultError} />}
        <Button label={advancedFilters ? 'Hide advanced filters' : 'Advanced filters'}
          icon={advancedFilters ? 'chevron-up' : 'chevron-down'} variant="ghost"
          onPress={() => setAdvancedFilters(!advancedFilters)} />
        {advancedFilters && <>
          <FormSection>
            <SectionHeading title="Minimum rating" />
            <View style={styles.ratingPicker}>
              <IconButton icon="chevron-back" label="Lower minimum rating" disabled={filters.minRating === undefined}
                onPress={() => setFilters({ ...filters, minRating: minimumRatings[ratingIndex - 1] })} />
              <Text style={styles.ratingValue} accessibilityLiveRegion="polite">
                {filters.minRating === undefined ? 'Any rating' : filters.minRating === 5 ? '5 stars' : `${filters.minRating}+ stars`}
              </Text>
              <IconButton icon="chevron-forward" label="Raise minimum rating" disabled={ratingIndex === minimumRatings.length - 1}
                onPress={() => setFilters({ ...filters, minRating: minimumRatings[ratingIndex + 1] })} />
            </View>
          </FormSection>
          <TagPicker inline sessionId={sessionId} value={filters.tags} onChange={update => setFilters(current => current && ({ ...current, tags: update(current.tags) }))} />
        </>}
      </View>
    </Dialog>}
  </>;
}
