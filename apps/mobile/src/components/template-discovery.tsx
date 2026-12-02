import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DiscoveryApi, TemplatesApi, type Listing, type ListingPage, type PublicTemplate, type TemplateSort } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy } from '@/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/save-template';
import { Button, ButtonRow, Divider, ErrorState, IconButton, Notice, SearchField, useSelectionColors } from './ui';
import { searchDebounceMs } from '@/client-policy';
import { Dialog } from './dialog';
import { SafetyReportDialog } from './safety-report-dialog';
import { ChoiceRow } from './action-row';
import { GalleryIcon } from './gallery-icon';
import { TemplateHighlight, templatePositions, type TemplatePosition } from './listing-podium';
import { StarPicker } from './star-score';
import { TemplateCover, TemplateThumbnail } from './template-art';
import { TagPicker, TemplateTags, templateTagLabel } from './template-tags';
import { listRowInsets, radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { useFocusedReload } from '@/use-focused-reload';

type CardProps = { sessionId: string; owner: string; onUse: (id: string) => void; onAuthor: (name: string) => void };
const sortLabels: Record<TemplateSort, string> = {
  match: 'Best match',
  newest: 'Newest',
  rated: 'Top rated',
  used: 'Most used',
};
const sorts = Object.keys(sortLabels) as TemplateSort[];
type DefaultSort = Exclude<TemplateSort, 'match'>;
const defaultDiscoverSort: DefaultSort = 'used';

function isDefaultSort(value: string | null): value is DefaultSort {
  return value !== null && value !== 'match' && Object.hasOwn(sortLabels, value);
}
function ratingSummary(subject: 'Template' | 'Portfolio', sum: number, count: number) {
  return count ? `${subject} rating ${(sum / count).toFixed(1)} out of 5 (${count} ${count === 1 ? 'rating' : 'ratings'})`
    : `No ${subject.toLowerCase()} ratings yet`;
}

export function publicTemplateUnavailable(status?: number) {
  return status === 400 || status === 403 || status === 404 || status === 410;
}

export function ListingCard({ summary, initial, position, podiumList = false, showUses = false, compact = false, discovery = false, keepActionsVisible = false, sessionId, owner, signal, onUse, onAuthor, onChange, onUnavailable, onPortfolioChanged }: CardProps & {
  summary: Listing; initial?: PublicTemplate; position?: TemplatePosition; podiumList?: boolean; showUses?: boolean; compact?: boolean; discovery?: boolean; keepActionsVisible?: boolean; signal: AbortSignal; onChange?: (row: Listing) => void; onUnavailable: () => void; onPortfolioChanged?: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [detail, setDetail] = useState(initial);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reporting, setReporting] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const live = useRef(false);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const current = () => live.current && !signal.aborted && isApiSessionCurrent(sessionId);
  const row = detail?.listing ?? summary;
  const { shareId } = row;
  const config = createApiConfiguration({ sessionId });
  const directory = new DiscoveryApi(config);
  async function read(afterRating = false) {
    try {
      const fresh = await new TemplatesApi(config).getPublicTemplate({ shareId }, { signal });
      if (!current()) return;
      if (!fresh.listing) throw new Error('Missing listing');
      setDetail(fresh);
      setRefreshRequired(false);
      onChange?.(fresh.listing);
      if (!afterRating && (fresh.listing.ratingCount !== row.ratingCount || fresh.listing.starSum !== row.starSum
          || fresh.listing.listed !== row.listed)) onPortfolioChanged?.();
      return fresh;
    } catch (cause) {
      if (!current()) return;
      const failure = await describeApiError(cause, 'Couldn’t load this template.');
      if (!current()) return;
      if (publicTemplateUnavailable(failure.status)) {
        setDetail(undefined);
        onUnavailable();
      } else {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
        }
        setError(failure.message);
      }
    }
  }
  async function recheckAccess(message: string) {
    setDetail(undefined);
    setRefreshRequired(true);
    const fresh = await read();
    if (fresh && current()) setError(row.listed && !fresh.listing?.listed ? 'This template is now shared by link only.' : message);
  }
  async function act(action: () => Promise<void>) {
    if (busy.current || !current()) return;
    busy.current = true;
    setWorking(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t finish. Try again.');
      if (current()) {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
          setError(failure.message);
        } else if (failure.status === 403 || failure.status === 404) {
          await recheckAccess(failure.message);
        } else setError(failure.message);
      }
    } finally { busy.current = false; if (current()) setWorking(false); }
  }
  async function save(use: boolean) {
    const fresh = await read();
    if (!fresh || !current()) return;
    let id = fresh.listing?.owned ? fresh.listing.id : undefined;
    if (use && fresh.listing?.privateCopyId) {
      try {
        const copy = await new TemplatesApi(config).getTemplate({ id: fresh.listing.privateCopyId }, { signal });
        if (matchesPublicSnapshot(templateRow(copy), fresh)) id = copy.id;
      } catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
      if (!current()) return;
    }
    id ??= await savePhoneCopy(owner, sessionId, fresh);
    if (!current()) return;
    if (use) onUse(id);
    else if (await read() && current()) setNotice('Saved in My templates.');
  }
  function changeRating(value?: number) {
    void act(async () => {
      if (value) await directory.rateTemplate({ shareId, templateStars: { stars: value } });
      else await directory.removeTemplateRating({ shareId });
      if (!current()) return;
      onPortfolioChanged?.();
      await read(true);
    });
  }
  const loadError = <Notice message={error} action={error && !detail && (expanded || refreshRequired) && !working
    ? { label: 'Retry', onPress: () => void act(async () => { await read(); }) } : undefined} />;
  if (refreshRequired) return <View style={[styles.card, !initial && styles.listCard]}>
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
  </View>;
  const count = `${row.questionCount} ${row.questionCount === 1 ? 'question' : 'questions'}`;
  const rating = row.listed ? ratingSummary('Template', row.starSum, row.ratingCount) : undefined;
  const uses = !discovery || row.useCount > 0 ? `${row.useCount} measured ${row.useCount === 1 ? 'use' : 'uses'}` : undefined;
  const listDetail = [count, showUses && uses, rating].filter(Boolean).join(' · ');
  const compactDetail = podiumList ? [count, uses].filter(Boolean).join(' · ') : listDetail;
  const highlightDetail = [row.author && '@' + row.author, count, !podiumList && showUses && uses, !podiumList && rating].filter(Boolean).join(' · ');
  const label = podiumList
    ? [position && `Rank ${position}`, row.name, uses, highlightDetail].filter(Boolean).join(', ')
    : [row.name, row.description, listDetail, ...row.tagIds.map(templateTagLabel)].filter(Boolean).join(', ');
  return <View style={[styles.card, !initial && !position && styles.listCard]}>
    {!initial && <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
      disabled={working} style={({ pressed }) => [!position && styles.summary, compact && styles.compactSummary, pressed && styles.pressed]} onPress={() => {
        setExpanded(!expanded);
        if (!expanded) void act(async () => { await read(); });
      }}>
      {position ? <TemplateHighlight position={position} template={row} title={row.name} useCount={podiumList ? row.useCount : undefined}
        detail={highlightDetail} expanded={expanded} discovery={discovery} preferTopic={discovery}>
        {!podiumList && <TemplateTags ids={row.tagIds} />}
      </TemplateHighlight> : <>
        {!compact && <TemplateThumbnail template={row} preferTopic={discovery} />}
        <View style={styles.fill}>
          <Text style={styles.heading}>{row.name}</Text>
          {compact ? <Text style={styles.meta}>{compactDetail}</Text> : <>
            {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
            <Text style={styles.meta}>{listDetail}</Text>
            <TemplateTags ids={row.tagIds} />
          </>}
        </View>
        {compact && <TemplateThumbnail template={row} size={26} preferTopic={discovery} />}
        <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={16} color={colors.muted} />
      </>}
    </Pressable>}
    {(initial || ((podiumList || compact || position) && expanded)) && <>
      {initial && detail && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
      {rating && (initial || podiumList) && <Text style={styles.meta}>{rating}</Text>}
      {(!position || podiumList) && <TemplateTags ids={row.tagIds} />}
    </>}
    {(!podiumList || keepActionsVisible || expanded) && <View style={styles.actions}>
      {Boolean(row.author) && <Button label={'@' + row.author} variant="ghost" onPress={() => onAuthor(row.author)} />}
      {row.listed && <IconButton label={row.favourited ? 'Remove from favourites' : 'Add to favourites'}
        icon={row.favourited ? 'heart' : 'heart-outline'} disabled={working} onPress={() => void act(async () => {
          if (row.favourited) await directory.unfavouriteTemplate({ shareId });
          else await directory.favouriteTemplate({ shareId });
          await read();
        })} />}
      {!row.owned && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost"
        disabled={working} onPress={() => { setNotice(''); setError(''); setReporting(true); }} />}
    </View>}
    {expanded && detail && <>
      <Text accessibilityRole="header" style={styles.section}>Questions in this set</Text>
      {detail.questions.map((prompt, i) => <View key={i} style={styles.prompt} accessible accessibilityLabel={`Question ${i + 1}, ${prompt}`}>
        <Text style={[styles.body, styles.fill]}>{prompt}</Text><Text style={styles.heading}>{i + 1}</Text>
      </View>)}
      {row.listed && <Text style={styles.meta}>{[uses, `${row.favouriteCount} ${row.favouriteCount === 1 ? 'favourite' : 'favourites'}`].filter(Boolean).join(' · ')}</Text>}
      {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost"
        onPress={() => router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId! } })} />}
      <ButtonRow>
        <Button label="Use template" disabled={working} onPress={() => void act(() => save(true))} />
        {!row.owned && <Button label="Save to phone" variant="secondary" disabled={working} onPress={() => void act(() => save(false))} />}
      </ButtonRow>
      {!row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={() => void act(async () => {
        await copyOrRetryTemplate(new TemplatesApi(config), owner, shareId);
        if (current() && await read() && current()) setNotice('Saved privately online in My templates.');
      })} />}
      {!row.owned && <Button label="Customize a copy" variant="secondary" disabled={working} onPress={() => void act(async () => {
        const fresh = await read();
        if (!fresh || !current()) return;
        const id = await savePhoneCopy(owner, sessionId, fresh);
        if (current()) router.push({ pathname: '/templates', params: { editPhone: id } });
      })} />}
      {row.listed && row.saved && !row.owned && <>
        <Text style={styles.meta}>Your template rating</Text>
        <StarPicker label={row.name} value={row.myRating} disabled={working} onChange={changeRating} />
        {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
      </>}
      <Button label="Share link" variant="ghost" onPress={() => void act(async () => { await Share.share({ message: apiBaseUrl.replace(/\/$/, '') + '/t/' + shareId }); })} />
    </>}
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
    <Notice tone="success" message={notice} />
    {reporting && <SafetyReportDialog type="TEMPLATE" target={shareId} onClose={() => setReporting(false)}
      onUnavailable={() => {
        if (!current()) return;
        setReporting(false);
        void act(() => recheckAccess('Couldn’t report this template.'));
      }}
      onSent={() => { if (current()) { setReporting(false); setNotice('Report sent.'); } }} />}
  </View>;
}

export function DirectoryBrowser({ sessionId, owner, onUse, favourites, header, initialAuthor, starterSuggestions }: Omit<CardProps, 'onAuthor'> & {
  favourites: boolean; header: ReactNode; initialAuthor?: string; starterSuggestions?: ReactNode;
}) {
  const styles = useStyles();
  const selection = useSelectionColors();
  const [q, setQ] = useState(initialAuthor ? '@' + initialAuthor : '');
  const [tags, setTags] = useState<string[]>([]);
  const [browseSort, setBrowseSort] = useState<TemplateSort>();
  const [searchSort, setSearchSort] = useState<TemplateSort>('match');
  const [defaultSort, setDefaultSort] = useState<{ owner: string; sort: DefaultSort }>();
  const [savingDefault, setSavingDefault] = useState(false);
  const [defaultError, setDefaultError] = useState('');
  const [defaultNotice, setDefaultNotice] = useState('');
  const preferenceKey = 'hul-discover-sort:' + owner;
  const hasSearch = Boolean(q.trim());
  const preferenceReady = favourites || defaultSort?.owner === owner;
  const canLoad = preferenceReady || hasSearch;
  const sort = hasSearch ? searchSort : browseSort ?? (preferenceReady ? defaultSort?.sort : undefined) ?? 'match';
  const changeQuery = (value: string) => {
    if (!value.trim() || !hasSearch) setSearchSort('match');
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
    setDefaultError('');
    setDefaultNotice('');
    if (hasSearch) setSearchSort(next);
    else setBrowseSort(next);
  }
  const queryKey = JSON.stringify([sessionId, q.trim(), tags, sort, favourites]);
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
      const fresh = await new DiscoveryApi(createApiConfiguration({ sessionId })).searchListings({ q: q.trim(), tags: tags.join(','), sort, favourites, cursor }, { signal });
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
  }, [sessionId, q, tags, sort, favourites, queryKey]);
  const retry = useFocusedReload(useCallback(() => {
    if (!canLoad) return;
    const request = new AbortController();
    active.current = request; loadingPage.current = false; setLoading(true); setPage(undefined); setError(undefined); setPortfolioError('');
    const timer = setTimeout(() => void read(request.signal), searchDebounceMs);
    return () => { request.abort(); portfolioRead.current?.abort(); clearTimeout(timer); active.current = null; setPage(undefined); };
  }, [read, canLoad]));
  async function refreshPortfolio() {
    const scope = active.current;
    if (!scope || scope.signal.aborted || !isApiSessionCurrent(sessionId) || !q.trim().startsWith('@')) return;
    portfolioRead.current?.abort();
    const request = new AbortController();
    portfolioRead.current = request;
    const current = () => !request.signal.aborted && !scope.signal.aborted && isApiSessionCurrent(sessionId);
    setPortfolioError('');
    try {
      const stats = await new DiscoveryApi(createApiConfiguration({ sessionId })).getTemplateAuthorStats(
        { username: q.trim().slice(1) }, { signal: request.signal });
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
  const browseByUse = sort === 'used' && !hasSearch;
  const discoverByUse = !favourites && browseByUse;
  const leaders = currentPage && browseByUse
    ? currentPage.items.filter(row => row.useCount > 0).slice(0, templatePositions.length)
    : [];
  const showPodium = leaders.length > 0;
  const highlightList = showPodium || (favourites && !hasSearch && Boolean(currentPage));
  const showStarterSuggestions = Boolean(starterSuggestions && discoverByUse && !tags.length && currentPage && !error && !showPodium);
  const directoryStart = discoverByUse && showPodium ? currentPage?.items.findIndex(row => !(row.useCount > 0)) : undefined;
  const firstPosterId = discoverByUse && leaders.length > 1 ? leaders[0].id : undefined;
  const separateRows = useCallback(({ leadingItem }: { leadingItem: Listing }) => leadingItem.id === firstPosterId ? null : <Divider />, [firstPosterId]);
  const signal = active.current?.signal;
  const next = () => { if (active.current && currentPage?.nextCursor) void read(active.current.signal, currentPage.nextCursor); };
  const baseSort = !favourites && !hasSearch ? defaultSort?.sort ?? defaultDiscoverSort : 'match';
  const filtersApplied = sort !== baseSort || tags.length > 0;
  const filterLabel = 'Filter and sort' + (sort === 'match' ? '' : ' · ' + sortLabels[sort]) + (tags.length ? ' · ' + tags.map(templateTagLabel).join(', ') : '');
  return <FlatList data={currentPage?.items ?? []} keyExtractor={item => item.id} ItemSeparatorComponent={firstPosterId ? separateRows : Divider} contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled" onEndReached={error ? undefined : next} ListHeaderComponent={<>{header}
      <SearchField outlined label={favourites ? 'Search templates' : 'Search titles or @username'} value={q} onChangeText={changeQuery} />
      {favourites ? <Button label={filterLabel} variant={filtersApplied ? 'primary' : 'secondary'} onPress={openFilters} />
        : <Pressable accessibilityRole="button" accessibilityLabel={filterLabel} onPress={openFilters}
          style={({ pressed }) => [styles.filter, filtersApplied && { backgroundColor: selection.fill, borderColor: selection.ink }, pressed && styles.pressed]}>
          <Text style={[styles.filterLabel, filtersApplied && { color: selection.ink }]}>{filterLabel}</Text>
        </Pressable>}
      {filters && <Dialog title="Filter and sort" closeLabel="Done" fixedHeader onClose={() => setFilters(false)}>
        <Text style={styles.heading}>Sort by</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Sort by">
          {sorts.map(option => <ChoiceRow key={option} role="radio"
            label={!favourites && option === defaultSort?.sort ? sortLabels[option] + ' · Default' : sortLabels[option]}
            checked={sort === option} onPress={() => selectSort(option)} />)}
        </View>
        {sort === 'rated' && <Text style={styles.meta}>Rank considers both the average and the number of ratings.</Text>}
        {!favourites && <Button label="Set as my default" variant="secondary" busy={savingDefault}
          disabled={!preferenceReady || savingDefault || !isDefaultSort(sort)}
          onPress={() => { if (isDefaultSort(sort)) void saveDefault(sort); }} />}
        {!favourites && !isDefaultSort(sort) && <Text style={styles.meta}>Choose Newest, Top rated, or Most used to save a default.</Text>}
        {defaultError && <Notice message={defaultError} />}
        {defaultNotice && <Notice message={defaultNotice} tone="success" />}
        <TagPicker inline sessionId={sessionId} value={tags} onChange={setTags} />
      </Dialog>}
      {currentPage?.authorTemplateCount !== undefined && <Text style={styles.body}>
        {`@${q.trim().slice(1)} · ${currentPage.authorTemplateCount} ${currentPage.authorTemplateCount === 1 ? 'template' : 'templates'} · ${ratingSummary('Portfolio', currentPage.authorStarSum ?? 0, currentPage.authorRatingCount ?? 0)}`}
      </Text>}
      {portfolioError && <Notice message={portfolioError} action={{ label: 'Retry', onPress: () => {
        if (page) void refreshPortfolio(); else retry();
      } }} />}
      {showStarterSuggestions && starterSuggestions}
      {Boolean(currentPage?.items.length) && <Text accessibilityRole="header" dynamicTypeRamp="title3" style={[styles.section, showPodium && styles.podiumHeading]}>
        {showPodium ? 'Most-used templates' : favourites ? 'Favourited listings' : 'From the directory'}
      </Text>}
    </>}
    renderItem={({ item, index }) => {
      if (!signal) return null;
      const positionIndex = showPodium ? leaders.findIndex(row => row.id === item.id) : index;
      const position = highlightList ? templatePositions[positionIndex] : undefined;
      return <>
        {index === directoryStart && <Text accessibilityRole="header" style={styles.section}>From the directory</Text>}
        <ListingCard summary={item} owner={owner} sessionId={sessionId} signal={signal}
          podiumList={showPodium} showUses={sort === 'used'} position={position} compact={highlightList && !position}
          discovery={discoverByUse} keepActionsVisible={favourites}
          onUse={onUse} onAuthor={name => changeQuery('@' + name)}
          onPortfolioChanged={() => void refreshPortfolio()}
          onUnavailable={() => {
            setPage(p => p && ({ ...p, items: p.items.filter(t => t.id !== item.id) }));
            void refreshPortfolio();
          }}
          onChange={row => setPage(p => p && ({ ...p,
            items: !row.listed || (favourites && !row.favourited) ? p.items.filter(t => t.id !== row.id) : p.items.map(t => t.id === row.id ? row : t),
          }))} />
      </>;
    }}
    ListEmptyComponent={error && !error.cursor ? <ErrorState message={error.message} action={{ label: 'Retry', onPress: retry }} />
      : !error && !loading && !portfolioError && currentPage && !showStarterSuggestions ? <View style={styles.card}>
        <Text style={styles.body}>{favourites && !filtersApplied && !q.trim() ? 'No favourites yet.' : favourites ? 'No matching favourites.' : 'No matching templates.'}</Text>
        {(filtersApplied || Boolean(q.trim())) && <Button label="Clear search and filters" variant="secondary" onPress={() => {
          changeQuery(''); setTags([]); setBrowseSort(undefined);
        }} />}
      </View> : undefined}
    ListFooterComponent={error?.cursor ? <Notice message={error.message} action={{ label: 'Retry', onPress: () => {
      if (active.current) void read(active.current.signal, error.cursor);
    } }} /> : loading ? <ActivityIndicator accessibilityLabel="Loading templates" />
      : !error && currentPage?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />;
}

const useStyles = themedStyles(colors => ({
  content: { paddingBottom: spacing.lg },
  filter: { minHeight: 48, borderRadius: radius.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginVertical: spacing.xs },
  filterLabel: { ...typography.button, textAlign: 'center', color: colors.action },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  listCard: listRowInsets,
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 55 },
  compactSummary: { minHeight: 48, gap: spacing.sm },
  pressed: { opacity: 0.72 },
  section: { ...typography.caption, color: colors.ink, fontWeight: '800', marginTop: spacing.sm },
  podiumHeading: { ...typography.section, marginTop: spacing.md },
  prompt: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fill: { flex: 1, minWidth: 0, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
