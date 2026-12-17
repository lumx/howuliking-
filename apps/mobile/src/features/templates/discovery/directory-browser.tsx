import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { FlatList, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DiscoveryApi, type ListingPage, type TemplateSort } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import {
  Button, ChoiceRow, Dialog, Divider, ErrorState, LoadingState, FilterChip, FilterChipGroup, FormSection,
  GalleryIcon, KeyboardLayout, Notice, RowGroup, SearchField, SectionHeading,
} from '@/design-system/ui';
import { searchDebounceMs } from '@/client-policy';
import { templatePositions } from '@/features/templates/listing-podium';
import { TagPicker, templateTagLabel } from '@/features/templates/template-tags';
import { useFocusedReload } from '@/use-focused-reload';
import { useStyles } from './styles';
import {
  defaultDiscoverSort, filterStarSize, isDefaultSort, minimumRatings, ratingSummary, roundedRating,
  sortDescriptions, sortLabels, sorts, type CardProps, type DefaultSort,
} from './constants';
import { ListingCard } from './listing-card';

export function DirectoryBrowser({ sessionId, owner, picker, onUse, favourites, header, initialAuthor }: Omit<CardProps, 'onAuthor'> & {
  favourites: boolean; header: ReactNode; initialAuthor?: string;
}) {
  const styles = useStyles();
  const router = useRouter();
  const [q, setQ] = useState(!favourites && initialAuthor ? '@' + initialAuthor : '');
  const [tags, setTags] = useState<string[]>([]);
  const [minRating, setMinRating] = useState<number>();
  const [browseSort, setBrowseSort] = useState<DefaultSort>();
  const [searchSort, setSearchSort] = useState<TemplateSort>();
  const [defaultSort, setDefaultSort] = useState<{ owner: string; sort: DefaultSort }>();
  const [savingDefault, setSavingDefault] = useState(false);
  const [defaultError, setDefaultError] = useState('');
  const [defaultNotice, setDefaultNotice] = useState('');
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
    if (!hasSearch || !next || next.startsWith('@') !== (author !== undefined)) setSearchSort(undefined);
    setQ(value);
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
  async function saveDefault(next: DefaultSort) {
    setSavingDefault(true);
    setDefaultError('');
    setDefaultNotice('');
    try {
      await AsyncStorage.setItem(preferenceKey, next);
      setDefaultSort({ owner, sort: next });
      setBrowseSort(current => current === browseSort ? undefined : current);
      setDefaultNotice('Default sort saved.');
    } catch {
      setDefaultError('Couldn’t save your default sort. Try again.');
    } finally {
      setSavingDefault(false);
    }
  }
  const [filters, setFilters] = useState(false);
  function openFilters() {
    setDefaultError('');
    setDefaultNotice('');
    setFilters(true);
  }
  function selectSort(next: TemplateSort) {
    if (next === 'match' && !hasTitleSearch) return;
    setDefaultError('');
    setDefaultNotice('');
    if (hasSearch) setSearchSort(next);
    else if (isDefaultSort(next)) setBrowseSort(next);
  }
  const queryKey = JSON.stringify([sessionId, query, tags, sort, favourites, minRating]);
  const [page, setPage] = useState<ListingPage & { queryKey: string }>();
  const [error, setError] = useState<{ message: string; cursor?: string }>();
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const loadingPage = useRef(false);
  const portfolioRead = useRef<AbortController | null>(null);
  const [portfolioError, setPortfolioError] = useState('');
  const read = useCallback(async (signal: AbortSignal, cursor?: string) => {
    const current = () => !signal.aborted && isApiSessionCurrent(sessionId);
    if (!current() || loadingPage.current) return;
    loadingPage.current = true;
    setLoading(true); setError(undefined);
    try {
      const fresh = await new DiscoveryApi(createApiConfiguration({ sessionId })).searchListings(
        { q: query, tags: tags.join(','), sort, favourites, minRating, cursor }, { signal });
      if (current()) setPage(previous => {
        if (!cursor) return { ...fresh, queryKey };
        if (!previous || previous.queryKey !== queryKey || previous.nextCursor !== cursor) return previous;
        const rows = new Map([...previous.items, ...fresh.items].map(item => [item.id, item]));
        return { ...previous, nextCursor: fresh.nextCursor, items: [...rows.values()] };
      });
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t load templates.');
      if (current()) {
        const denied = accessDenialStatus(cause);
        if (denied) setPage(undefined);
        setError({ message: failure.message, cursor: denied ? undefined : cursor });
      }
    } finally {
      if (current()) { loadingPage.current = false; setLoading(false); }
    }
  }, [sessionId, query, tags, sort, favourites, minRating, queryKey]);
  const retry = useFocusedReload(useCallback(() => {
    if (!canLoad) return;
    const request = new AbortController();
    active.current = request; loadingPage.current = false; setLoading(true); setPage(undefined); setError(undefined); setPortfolioError('');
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
        setPage(p => accessDenialStatus(cause) ? undefined : p && ({
          ...p, authorTemplateCount: undefined, authorRatingCount: undefined, authorStarSum: undefined,
        }));
        setPortfolioError(failure.message);
      }
    }
  }
  const currentPage = page?.queryKey === queryKey ? page : undefined;
  const favouriteLeaders = favourites && sort === 'used' && !hasSearch
    ? currentPage?.items.filter(row => row.useCount > 0).slice(0, templatePositions.length) ?? []
    : [];
  const rankedFavourites = favouriteLeaders.length > 0;
  const podiumList = !favourites || rankedFavourites;
  const highlightList = !favourites || !hasSearch;
  const signal = active.current?.signal;
  const next = () => { if (active.current && currentPage?.nextCursor) void read(active.current.signal, currentPage.nextCursor); };
  const filtersApplied = sort !== baseSort || tags.length > 0 || minRating !== undefined;
  function resetFilters() {
    setTags([]);
    setMinRating(undefined);
    setBrowseSort(undefined);
    setSearchSort(undefined);
    setDefaultError('');
    setDefaultNotice('');
  }
  const filterSummary = [sortLabels[sort], minRating === undefined ? undefined : `${minRating}+ stars`, ...tags.map(templateTagLabel)]
    .filter(Boolean).join(' · ');
  const heading = favourites ? (rankedFavourites ? 'Most-used templates' : 'Favourited listings') : 'From the directory';
  const emptyMessage = sort === 'rated'
    ? (favourites ? 'No rated favourites match.' : 'No rated templates match.')
    : !favourites ? 'No matching templates.' : (filtersApplied || hasSearch ? 'No matching favourites.' : 'No favourites yet.');
  return <>
    <KeyboardLayout>
      <FlatList data={currentPage?.items ?? []} keyExtractor={item => item.id}
        ItemSeparatorComponent={highlightList ? undefined : Divider} contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled" onEndReached={error ? undefined : next} ListHeaderComponent={<>{header}
          <SearchField label="Search titles or @username" value={q} onChangeText={changeQuery}
            filter={{ label: `Filter and sort · ${filterSummary}`, summary: filterSummary,
              active: filtersApplied, onPress: openFilters }} />
          {currentPage?.authorTemplateCount !== undefined && <Text style={styles.body}>
            {`@${author} · ${currentPage.authorTemplateCount} ${currentPage.authorTemplateCount === 1 ? 'template' : 'templates'} · ${ratingSummary('Portfolio', currentPage.authorStarSum ?? 0, currentPage.authorRatingCount ?? 0)}`}
          </Text>}
          {portfolioError && <Notice message={portfolioError} action={{ label: 'Retry', onPress: () => {
            if (page) void refreshPortfolio(); else retry();
          } }} />}
          {Boolean(currentPage?.items.length) && <SectionHeading title={heading} divided />}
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
              discovery={!favourites} favourites={favourites}
              onUse={onUse} onAuthor={!favourites && author?.toLowerCase() === item.author?.toLowerCase()
                ? undefined : name => router.push({ pathname: '/templates', params: { author: name, picker } })}
              onPortfolioChanged={() => void refreshPortfolio()}
              onUnavailable={() => {
                setPage(p => p && ({ ...p, items: p.items.filter(t => t.id !== item.id) }));
                void refreshPortfolio();
              }}
              onChange={row => setPage(p => p && ({ ...p,
                items: !row.listed || (favourites && !row.favourited)
                  || ((sort === 'rated' || minRating !== undefined) && row.ratingCount === 0)
                  || (minRating !== undefined && roundedRating(row.starSum, row.ratingCount) < minRating)
                  ? p.items.filter(t => t.id !== row.id)
                  : p.items.map(t => t.id === row.id ? row : t),
              }))} />
          </>;
        }}
        ListEmptyComponent={error && !error.cursor ? <ErrorState message={error.message} action={{ label: 'Retry', onPress: retry }} />
          : !error && !loading && !portfolioError && currentPage ? <View style={styles.card}>
            <Text style={styles.body}>{emptyMessage}</Text>
            {(filtersApplied || hasSearch) && <Button label="Clear search and filters" variant="secondary" onPress={() => {
              changeQuery(''); resetFilters();
            }} />}
          </View> : undefined}
        ListFooterComponent={error?.cursor ? <Notice message={error.message} action={{ label: 'Retry', onPress: () => {
          if (active.current) void read(active.current.signal, error.cursor);
        } }} /> : loading ? <LoadingState message="Loading templates" />
          : !error && currentPage?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />
    </KeyboardLayout>
    {filters && <Dialog title="Filter and sort" closeLabel="Done" fixedHeader onClose={() => setFilters(false)}
      titleAction={<Button label="Reset" accessibilityLabel="Reset filters and sort"
        variant="ghost" disabled={!filtersApplied || savingDefault} onPress={resetFilters} />}>
      <Text accessibilityRole="header" style={styles.heading}>Sort by</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Sort by">
        <RowGroup>{sorts.map(option => <ChoiceRow key={option} role="radio"
          label={!favourites && option === savedSort ? sortLabels[option] + ' · Default' : sortLabels[option]}
          detail={option === 'match' ? 'Available for title searches.' : undefined}
          checked={sort === option} disabled={option === 'match' && !hasTitleSearch} onPress={() => selectSort(option)} />)}</RowGroup>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.sortDescription}>{sortDescriptions[sort]}</Text>
      {!favourites && <Button label="Set as my default" variant="secondary" busy={savingDefault}
        disabled={!preferenceReady || savingDefault || sort === savedSort || !isDefaultSort(sort)}
        onPress={() => { if (isDefaultSort(sort)) void saveDefault(sort); }} />}
      {defaultError && <Notice transient message={defaultError} />}
      {defaultNotice && <Notice message={defaultNotice} tone="success" />}
      <FormSection>
        <FilterChipGroup label="Minimum rating" inline={
          <FilterChip label="Any rating" checked={minRating === undefined} onPress={() => setMinRating(undefined)} />
        }>
          {minimumRatings.map(value => <FilterChip equalWidth iconOnly key={value} label={`${value}+ stars`} checked={minRating === value}
            icon={(_size, color) => <View style={styles.filterStars}>
              {Array.from({ length: Math.ceil(value) }, (_, index) => index + 1 <= value
                ? <GalleryIcon key={index} name="star" size={filterStarSize} color={color} />
                : <View key={index}>
                  <GalleryIcon name="star-outline" size={filterStarSize} color={color} />
                  <View style={styles.halfStar}>
                    <GalleryIcon name="star" size={filterStarSize} color={color} />
                  </View>
                </View>)}
            </View>}
            onPress={() => setMinRating(value)} />)}
        </FilterChipGroup>
      </FormSection>
      <TagPicker inline sessionId={sessionId} value={tags} onChange={setTags} />
    </Dialog>}
  </>;
}
