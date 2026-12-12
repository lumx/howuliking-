import { averageFormat } from '@/score-format';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DiscoveryApi, TemplatesApi, type Listing, type ListingPage, type PublicTemplate, type TemplateSort } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy, savePhoneSnapshot, syncReceipt, type PhoneTemplate } from '@/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/save-template';
import { Button, ButtonRow, Divider, ErrorState, FormSection, IconButton, iconButtonSize, KeyboardLayout, Notice, RowGroup, SearchField, SectionHeading } from './ui';
import { searchDebounceMs } from '@/client-policy';
import { Dialog } from './dialog';
import { SafetyReportDialog } from './safety-report-dialog';
import { ChoiceRow } from './action-row';
import { FilterChip, FilterChipGroup } from './filter-chip';
import { GalleryIcon } from './gallery-icon';
import { TemplateHighlight, TemplatePreviewChevron, templatePositions, templatePosterInk, type TemplatePosition } from './listing-podium';
import { StarPicker } from './star-score';
import { TemplateCover, TemplateThumbnail } from './template-art';
import { TagPicker, TemplateTags, templateTagLabel } from './template-tags';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '@/theme';
import { useFocusedReload } from '@/use-focused-reload';
import { TemplateFavouriteButton, writeTemplateFavourite } from './template-favourite';

type CardProps = { sessionId: string; owner: string; picker?: string; onUse: (id: string) => void; onAuthor: (name: string) => void };
const sortLabels: Record<TemplateSort, string> = {
  match: 'Best match',
  newest: 'Newest',
  rated: 'Top rated',
  used: 'Most used',
};
const sortDescriptions: Record<TemplateSort, string> = {
  match: 'Exact title matches come first. Available only for title searches.',
  newest: 'Shows the most recently listed templates first.',
  rated: 'Ranks rated templates by their average and number of ratings.',
  used: 'Shows templates with the most measured round uses first.',
};
const sorts = Object.keys(sortLabels) as TemplateSort[];
const minimumRatings = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
const filterStarSize = 12;
type DefaultSort = Exclude<TemplateSort, 'match'>;
const defaultDiscoverSort: DefaultSort = 'used';

function isDefaultSort(value: string | null): value is DefaultSort {
  return value !== null && value !== 'match' && Object.hasOwn(sortLabels, value);
}
function roundedRating(sum: number, count: number) {
  return Math.round(sum * 10 / count) / 10;
}
function ratingSummary(subject: 'Template' | 'Portfolio', sum: number, count: number) {
  return count ? `${subject} rating ${averageFormat.format(roundedRating(sum, count))} out of 5 (${count} ${count === 1 ? 'rating' : 'ratings'})`
    : `No ${subject.toLowerCase()} ratings yet`;
}

export function publicTemplateUnavailable(status?: number) {
  return status === 400 || status === 403 || status === 404 || status === 410;
}

export function ListingCard({ summary, initial, position, podiumList = false, showUses = false, compact = false, discovery = false, keepActionsVisible = false, sessionId, owner, picker, signal, onUse, onAuthor, onChange, onUnavailable, onPortfolioChanged }: CardProps & {
  summary: Listing; initial?: PublicTemplate; position?: TemplatePosition; podiumList?: boolean; showUses?: boolean; compact?: boolean; discovery?: boolean; keepActionsVisible?: boolean; signal: AbortSignal; onChange?: (row: Listing) => void; onUnavailable: () => void; onPortfolioChanged?: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [detail, setDetail] = useState(initial);
  const [confirmedInteraction, setConfirmedInteraction] = useState<Partial<Pick<Listing, 'favourited' | 'myRating'>>>();
  const [pendingRatingCopy, setPendingRatingCopy] = useState<PhoneTemplate>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ message: string; retryRead?: boolean }>();
  const [notice, setNotice] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const live = useRef(false);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const current = () => live.current && !signal.aborted && isApiSessionCurrent(sessionId);
  const row = { ...(detail?.listing ?? summary), ...confirmedInteraction };
  const { shareId } = row;
  const config = createApiConfiguration({ sessionId });
  const directory = new DiscoveryApi(config);
  async function read(afterRating = false) {
    try {
      const fresh = await new TemplatesApi(config).getPublicTemplate({ shareId }, { signal });
      if (!current()) return;
      if (!fresh.listing) throw new Error('Missing listing');
      setDetail(fresh);
      setConfirmedInteraction(undefined);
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
        setError({ message: failure.message, retryRead: true });
      }
    }
  }
  async function recheckAccess(message: string) {
    setDetail(undefined);
    setRefreshRequired(true);
    const fresh = await read();
    if (fresh && current()) setError({ message: row.listed && !fresh.listing?.listed ? 'This template is now shared by link only.' : message });
  }
  async function act(action: () => Promise<void>) {
    if (busy.current || !current()) return;
    busy.current = true;
    setWorking(true); setError(undefined); setNotice('');
    try { await action(); }
    catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t finish. Try again.');
      if (current()) {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
          setError({ message: failure.message, retryRead: true });
        } else if (failure.status === 403 || failure.status === 404) {
          await recheckAccess(failure.message);
        } else setError({ message: failure.message });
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
    else {
      setNotice('Saved in My templates.');
      await read();
    }
  }
  async function saveForRating() {
    const fresh = await read();
    if (!fresh?.listing?.listed || fresh.listing.owned || !current()) return;
    if (!fresh.listing.saved) {
      const copy = pendingRatingCopy ?? savePhoneSnapshot(owner, fresh);
      setPendingRatingCopy(copy);
      await syncReceipt(owner, sessionId, copy, { signal });
      if (!current()) return;
      const saved = { ...fresh.listing, saved: true };
      setDetail({ ...fresh, listing: saved });
      onChange?.(saved);
    } else if (!pendingRatingCopy) return;
    setPendingRatingCopy(undefined);
    setNotice('Saved in My templates.');
  }
  function changeRating(value?: number) {
    void act(async () => {
      if (value) await directory.rateTemplate({ shareId, templateStars: { stars: value } });
      else await directory.removeTemplateRating({ shareId });
      if (!current()) return;
      confirmInteraction({ myRating: value });
      setNotice(value ? 'Rating submitted.' : 'Rating removed.');
      onPortfolioChanged?.();
      await read(true);
    });
  }
  function confirmInteraction(change: Partial<Pick<Listing, 'favourited' | 'myRating'>>) {
    setConfirmedInteraction(previous => ({ ...previous, ...change }));
    onChange?.({ ...row, ...change });
  }
  const loadError = <Notice message={error?.message ?? ''} action={error?.retryRead && !working
    ? { label: 'Retry', onPress: () => void act(async () => { await read(); }) } : undefined} />;
  if (refreshRequired) return <View style={[styles.card, !initial && styles.listCard]}>
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
  </View>;
  const author = row.author && `@${row.author}`;
  const count = `${row.questionCount} ${row.questionCount === 1 ? 'question' : 'questions'}`;
  const rating = row.listed ? ratingSummary('Template', row.starSum, row.ratingCount) : undefined;
  const canRate = row.listed && !row.owned;
  const previewAction = expanded ? undefined : keepActionsVisible ? 'View questions'
    : canRate ? (row.myRating ? 'Edit your rating' : 'Rate template') : undefined;
  const saveToRate = canRate && !row.saved;
  const uses = `${row.useCount.toLocaleString()} measured ${row.useCount === 1 ? 'use' : 'uses'}`;
  const authorAndCount = [author, count].filter(Boolean).join(' · ');
  const listDetail = [authorAndCount, showUses && uses, rating].filter(Boolean).join(' · ');
  const label = podiumList
    ? [position && `Rank ${position}`, row.name, uses, authorAndCount, rating, previewAction].filter(Boolean).join(', ')
    : [row.name, row.description, listDetail, ...row.tagIds.map(templateTagLabel), previewAction].filter(Boolean).join(', ');
  const togglePreview = () => {
    setOptionsOpen(false);
    setExpanded(!expanded);
    if (!expanded) void act(async () => { await read(); });
  };
  const rankUses = podiumList ? row.useCount : undefined;
  const posterInk = templatePosterInk(position, rankUses);
  const posterText = posterInk && { color: posterInk };
  const previewShortcut = previewAction && <Text style={[styles.ratingAction, posterText]}>{previewAction}</Text>;
  const detailText = [styles.meta, posterText];
  const cardDetail = <View style={styles.detailRow}>
    {author ? <Text numberOfLines={1} style={[...detailText, styles.shrink]}>{author}</Text> : null}
    <Text style={[...detailText, styles.shrink]}>{`${author ? '· ' : ''}${count}${row.listed ? ' ·' : ''}`}</Text>
    {row.listed && <View style={styles.detailRow}>
      <GalleryIcon name="star" size={14} color={posterInk ?? colors.muted} />
      <Text style={detailText}>{row.ratingCount ? averageFormat.format(roundedRating(row.starSum, row.ratingCount)) : '0'}</Text>
    </View>}
  </View>;
  const usesLine = <Text style={detailText}>{uses}</Text>;
  const authorAction = expanded && author ? <Button label={author} variant="ghost" onPress={() => onAuthor(row.author)} /> : null;
  const showOptions = keepActionsVisible && !row.owned;
  const showReport = !row.owned && (keepActionsVisible ? optionsOpen : !podiumList || expanded);
  const favourite = row.listed ? <TemplateFavouriteButton name={row.name} favourited={row.favourited}
    color={posterInk} disabled={working} onPress={() => void act(async () => {
    const favourited = !row.favourited;
    await writeTemplateFavourite(directory, shareId, favourited, signal);
    if (!current()) return;
    confirmInteraction({ favourited });
    await read();
    })} /> : null;
  return <View style={[styles.card, !initial && (!position || discovery) && styles.listCard]}>
    {!initial && (position ? <TemplateHighlight position={position} template={row} title={row.name} useCount={rankUses}
      detail={cardDetail} expanded={expanded} discovery={discovery}
      preview={{ label, onPress: togglePreview, disabled: working, trailingAction: favourite }}>
      {!podiumList && showUses && usesLine}
      {!discovery && !podiumList && <TemplateTags ids={row.tagIds} />}
      {previewShortcut}
    </TemplateHighlight> : <View style={styles.summaryRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
        disabled={working} style={({ pressed }) => [styles.summary, pressed && styles.pressed]} onPress={togglePreview}>
        <View style={styles.fill}>
          <Text style={styles.heading}>{row.name}</Text>
          {!compact && !discovery && row.description ? <Text style={styles.body}>{row.description}</Text> : null}
          {cardDetail}
          {(podiumList || showUses) && usesLine}
          {!compact && !discovery && <TemplateTags ids={row.tagIds} />}
          {previewShortcut}
        </View>
        <TemplateThumbnail template={row} />
        {!discovery && <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={16} color={colors.muted} />}
      </Pressable>
      {favourite}
      {discovery && <TemplatePreviewChevron expanded={expanded} color={colors.muted} disabled={working} onPress={togglePreview} />}
    </View>)}
    {(initial || ((podiumList || compact || position) && expanded)) && <View style={styles.metadata}>
      {initial && detail && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
      {rating && (initial || (podiumList && !discovery)) && <Text style={styles.meta}>{rating}</Text>}
      {(!position || podiumList) && <TemplateTags ids={row.tagIds} />}
    </View>}
    {expanded && detail && <View style={styles.expandedContent}>
      <FormSection title="Questions in this set"><View>
        {detail.questions.map((prompt, i) => <View key={i} style={[styles.prompt, i < detail.questions.length - 1 && styles.promptDivider]}
          accessible accessibilityLabel={`Question ${i + 1}, ${prompt}`}>
          <Text style={[styles.body, styles.fill]}>{prompt}</Text><Text style={styles.heading}>{i + 1}</Text>
        </View>)}
      </View></FormSection>
      <View style={styles.expandedActions}>
        <ButtonRow>
          <Button label="Use template" disabled={working} onPress={() => void act(() => save(true))} />
          {!row.owned && !saveToRate && <Button label="Save to phone" variant="secondary" disabled={working} onPress={() => void act(() => save(false))} />}
        </ButtonRow>
        {!row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={() => void act(async () => {
          await copyOrRetryTemplate(new TemplatesApi(config), owner, shareId);
          if (!current()) return;
          setNotice('Saved privately online in My templates.');
          await read();
        })} />}
        {!row.owned && <Button label="Customize a copy" variant="secondary" disabled={working} onPress={() => void act(async () => {
          const fresh = await read();
          if (!fresh || !current()) return;
          const id = await savePhoneCopy(owner, sessionId, fresh);
          if (current()) router.push({ pathname: '/templates', params: { editPhone: id, picker } });
        })} />}
        <Button label="Share link" variant="ghost" onPress={() => void act(async () => { await Share.share({ message: apiBaseUrl.replace(/\/$/, '') + '/t/' + shareId }); })} />
      </View>
      {canRate && <FormSection title="Your rating">
        {saveToRate ? (pendingRatingCopy ? (
          <Notice tone="info" message="Saved on this phone. Finish syncing to rate this template."
            action={{ label: 'Retry sync', disabled: working, onPress: () => void act(saveForRating) }} />
        ) : <>
          <Text style={styles.body}>Save this template to leave a rating.</Text>
          <Button label="Save to phone to rate" variant="secondary" disabled={working} onPress={() => void act(saveForRating)} />
        </>) : <>
          <StarPicker label={row.name} value={row.myRating} disabled={working} onChange={changeRating} />
          {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
        </>}
      </FormSection>}
      {row.listed && <Text style={styles.meta}>{[uses, `${row.favouriteCount} ${row.favouriteCount === 1 ? 'favourite' : 'favourites'}`].filter(Boolean).join(' · ')}</Text>}
      {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost"
        onPress={() => router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId! } })} />}
    </View>}
    {(Boolean(authorAction) || Boolean(initial && favourite) || showOptions || showReport) && <View style={styles.actions}>
      {authorAction}
      {initial && favourite}
      {showOptions && <IconButton label={`Options for ${row.name}`} icon="ellipsis-horizontal"
        disabled={working} expanded={optionsOpen} onPress={() => setOptionsOpen(!optionsOpen)} />}
      {showReport && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost"
        disabled={working} onPress={() => { setNotice(''); setError(undefined); setReporting(true); }} />}
    </View>}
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

export function DirectoryBrowser({ sessionId, owner, picker, onUse, favourites, header, initialAuthor }: Omit<CardProps, 'onAuthor'> & {
  favourites: boolean; header: ReactNode; initialAuthor?: string;
}) {
  const styles = useStyles();
  const [q, setQ] = useState(initialAuthor ? '@' + initialAuthor : '');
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
          <SearchField label={favourites ? 'Search templates' : 'Search titles or @username'} value={q} onChangeText={changeQuery}
            filter={{ label: `Filter and sort · ${filterSummary}`, summary: filterSummary,
              active: minRating !== undefined || (favourites && filtersApplied), onPress: openFilters }} />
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
              podiumList={podiumList} showUses={sort === 'used'} position={position} compact={highlightList && !position}
              discovery={!favourites} keepActionsVisible={favourites}
              onUse={onUse} onAuthor={name => changeQuery('@' + name)}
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
              changeQuery(''); setTags([]); setBrowseSort(undefined); setMinRating(undefined);
            }} />}
          </View> : undefined}
        ListFooterComponent={error?.cursor ? <Notice message={error.message} action={{ label: 'Retry', onPress: () => {
          if (active.current) void read(active.current.signal, error.cursor);
        } }} /> : loading ? <ActivityIndicator accessibilityLabel="Loading templates" />
          : !error && currentPage?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />
    </KeyboardLayout>
    {filters && <Dialog title="Filter and sort" closeLabel="Done" fixedHeader onClose={() => setFilters(false)}>
      <Text accessibilityRole="header" style={styles.heading}>Sort by</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Sort by">
        <RowGroup>{sorts.map(option => <ChoiceRow key={option} role="radio"
          label={!favourites && option === savedSort ? sortLabels[option] + ' · Default' : sortLabels[option]}
          detail={option === 'match' ? 'Available for title searches.' : undefined}
          checked={sort === option} disabled={option === 'match' && !hasTitleSearch} onPress={() => selectSort(option)} />)}</RowGroup>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.sortDescription}>{sortDescriptions[sort]}</Text>
      {!favourites && <Button label="Set as my default" variant="secondary" busy={savingDefault}
        disabled={!preferenceReady || savingDefault || !isDefaultSort(sort)}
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

const useStyles = themedStyles(colors => ({
  content: { paddingBottom: spacing.lg },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  listCard: listRowInsets,
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  summary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: iconButtonSize },
  pressed: { opacity: 0.72 },
  sortDescription: { ...typography.caption, color: colors.muted, marginTop: spacing.sm, minHeight: 2 * typography.caption.lineHeight },
  metadata: { gap: spacing.sm },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  shrink: { minWidth: 0, flexShrink: 1 },
  filterStars: { flexDirection: 'row', gap: 1 },
  halfStar: { position: 'absolute', top: 0, start: 0, width: filterStarSize / 2, overflow: 'hidden', alignItems: 'flex-start' },
  ratingAction: { ...typography.caption, color: colors.action, fontWeight: '700' },
  expandedContent: { gap: spacing.md, marginVertical: spacing.sm },
  expandedActions: { gap: spacing.xs },
  prompt: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm },
  promptDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fill: { flex: 1, minWidth: 0, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
