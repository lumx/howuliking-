import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DiscoveryApi, TemplatesApi, type Listing, type ListingPage, type PublicTemplate, type TemplateTag } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy } from '@/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/save-template';
import { Button, ButtonRow, Divider, ErrorState, IconButton, Notice, SearchField } from './ui';
import { searchDebounceMs } from '@/client-policy';
import { Dialog } from './dialog';
import { SafetyReportDialog } from './safety-report-dialog';
import { ChoiceRow } from './action-row';
import { GalleryIcon, TopicIcon } from './gallery-icon';
import { StarPicker } from './star-score';
import { TemplateCover, TemplateThumbnail } from './template-art';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { useFocusedReload } from '@/use-focused-reload';

function tagLabel(id: string) {
  const words = id.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function TagPicker({ value, onChange, sessionId, inline = false }: { inline?: boolean; value: string[]; onChange: (ids: string[]) => void; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ sessionId: string; tags: TemplateTag[] }>();
  const [failure, setFailure] = useState<{ sessionId: string; retry: number }>();
  const [retry, setRetry] = useState(0);
  const catalog = result?.sessionId === sessionId ? result.tags : [];
  const error = failure?.sessionId === sessionId && failure.retry === retry;
  const styles = useStyles();
  useEffect(() => {
    if (!open && !inline) return;
    const request = new AbortController();
    new DiscoveryApi(createApiConfiguration({ sessionId })).templateTags({ signal: request.signal })
      .then(tags => { if (!request.signal.aborted && isApiSessionCurrent(sessionId)) setResult({ sessionId, tags }); })
      .catch(() => { if (!request.signal.aborted && isApiSessionCurrent(sessionId)) setFailure({ sessionId, retry }); });
    return () => request.abort();
  }, [open, inline, sessionId, retry]);
  const colors = useColors();
  const choices = <>
      {error && <Notice message="Couldn’t load available tags." action={{ label: 'Retry', onPress: () => setRetry(n => n + 1) }} />}
      {value.filter(id => !catalog.some(tag => tag.id === id)).map(id => <ChoiceRow key={id} label={tagLabel(id)} leading={<TopicIcon id={id} color={colors.muted} />} checked onPress={() => onChange(value.filter(t => t !== id))} />)}
      {catalog.map((tag, i) => <View key={tag.id}>
        {catalog[i - 1]?.groupName !== tag.groupName && <Text style={styles.heading}>{tag.groupName}</Text>}
        <ChoiceRow label={tag.label} leading={<TopicIcon id={tag.id} color={colors.ink} />} checked={value.includes(tag.id)} disabled={!value.includes(tag.id) && value.length >= 3}
          onPress={() => onChange(value.includes(tag.id) ? value.filter(t => t !== tag.id) : [...value, tag.id])} />
      </View>)}
  </>;
  if (inline) return choices;
  return <>
    <Button label={value.length ? 'Tags · ' + value.map(id => catalog.find(tag => tag.id === id)?.label ?? tagLabel(id)).join(', ') : 'Choose tags'} variant="secondary" onPress={() => { setFailure(undefined); setOpen(true); }} />
    {open && <Dialog title="Choose up to three tags" closeLabel="Done" onClose={() => setOpen(false)}>
      {choices}
    </Dialog>}
  </>;
}

type CardProps = { sessionId: string; owner: string; onUse: (id: string) => void; onAuthor: (name: string) => void };
function ratingSummary(subject: 'Template' | 'Portfolio', sum: number, count: number) {
  return count ? `${subject} rating ${(sum / count).toFixed(1)} out of 5 (${count} ${count === 1 ? 'rating' : 'ratings'})`
    : `No ${subject.toLowerCase()} ratings yet`;
}

export function publicTemplateUnavailable(status?: number) {
  return status === 400 || status === 403 || status === 404 || status === 410;
}

export function ListingCard({ summary, initial, sessionId, owner, signal, onUse, onAuthor, onChange, onUnavailable, onPortfolioChanged }: CardProps & {
  summary: Listing; initial?: PublicTemplate; signal: AbortSignal; onChange?: (row: Listing) => void; onUnavailable: () => void; onPortfolioChanged?: () => void;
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
  if (refreshRequired) return <View style={styles.card}>
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
  </View>;
  const count = `${row.questionCount} ${row.questionCount === 1 ? 'question' : 'questions'}`;
  const rating = row.listed ? ratingSummary('Template', row.starSum, row.ratingCount) : undefined;
  return <View style={styles.card}>
    {!initial && <Pressable accessibilityRole="button" accessibilityLabel={[row.name, row.description, count, rating].filter(Boolean).join(', ')}
      accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
      disabled={working} style={({ pressed }) => [styles.summary, pressed && styles.pressed]} onPress={() => {
        setExpanded(!expanded);
        if (!expanded) void act(async () => { await read(); });
      }}>
      <TemplateThumbnail template={row} />
      <View style={styles.fill}>
        <Text style={styles.heading}>{row.name}</Text>
        {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
        <Text style={styles.meta}>{count}{rating ? ' · ' + rating : ''}</Text>
      </View>
      <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={16} color={colors.muted} />
    </Pressable>}
    {initial && <>
      {detail && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
      {rating && <Text style={styles.meta}>{rating}</Text>}
    </>}
    <View style={styles.actions}>
      {Boolean(row.author) && <Button label={'@' + row.author} variant="ghost" onPress={() => onAuthor(row.author)} />}
      {row.listed && <IconButton label={row.favourited ? 'Remove from favourites' : 'Add to favourites'}
        icon={row.favourited ? 'heart' : 'heart-outline'} disabled={working} onPress={() => void act(async () => {
          if (row.favourited) await directory.unfavouriteTemplate({ shareId });
          else await directory.favouriteTemplate({ shareId });
          await read();
        })} />}
      {!row.owned && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost"
        disabled={working} onPress={() => { setNotice(''); setError(''); setReporting(true); }} />}
    </View>
    {expanded && detail && <>
      <Text accessibilityRole="header" style={styles.section}>Questions in this set</Text>
      {detail.questions.map((prompt, i) => <View key={i} style={styles.prompt} accessible accessibilityLabel={`Question ${i + 1}, ${prompt}`}>
        <Text style={[styles.body, styles.fill]}>{prompt}</Text><Text style={styles.heading}>{i + 1}</Text>
      </View>)}
      {row.tagIds.length > 0 && <View style={styles.topicList}>{row.tagIds.map(id =>
        <View key={id} style={styles.topic}><TopicIcon id={id} color={colors.muted} /><Text style={styles.meta}>{tagLabel(id)}</Text></View>)}</View>}
      {row.listed && <Text style={styles.meta}>{row.useCount} measured {row.useCount === 1 ? 'use' : 'uses'} · {row.favouriteCount} {row.favouriteCount === 1 ? 'favourite' : 'favourites'}</Text>}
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

export function DirectoryBrowser({ sessionId, owner, onUse, favourites, header, initialAuthor }: Omit<CardProps, 'onAuthor'> & {
  favourites: boolean; header: ReactNode; initialAuthor?: string;
}) {
  const styles = useStyles();
  const [q, setQ] = useState(initialAuthor ? '@' + initialAuthor : '');
  const [tags, setTags] = useState<string[]>([]);
  const [sort, setSort] = useState('match');
  const [filters, setFilters] = useState(false);
  const [page, setPage] = useState<ListingPage>();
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
        if (!cursor) return fresh;
        if (!previous || previous.nextCursor !== cursor) return previous;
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
  }, [sessionId, q, tags, sort, favourites]);
  const retry = useFocusedReload(useCallback(() => {
    const request = new AbortController();
    active.current = request; loadingPage.current = false; setLoading(true); setPage(undefined); setError(undefined); setPortfolioError('');
    const timer = setTimeout(() => void read(request.signal), searchDebounceMs);
    return () => { request.abort(); portfolioRead.current?.abort(); clearTimeout(timer); active.current = null; setPage(undefined); };
  }, [read]));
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
  const signal = active.current?.signal;
  const next = () => { if (active.current && page?.nextCursor) void read(active.current.signal, page.nextCursor); };
  const sorts = [{ key: 'match', label: 'Best match' }, { key: 'newest', label: 'Newest' }, { key: 'rated', label: 'Top rated' }, { key: 'used', label: 'Most used' }];
  return <FlatList data={page?.items ?? []} keyExtractor={item => item.id} ItemSeparatorComponent={Divider} contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled" onEndReached={error ? undefined : next} ListHeaderComponent={<>{header}
      <SearchField outlined label={favourites ? 'Search templates' : 'Search titles or @username'} value={q} onChangeText={setQ} />
      <Button label={'Filter and sort' + (sort === 'match' ? '' : ' · ' + sorts.find(s => s.key === sort)?.label) + (tags.length ? ' · ' + tags.join(', ') : '')} variant="secondary" onPress={() => setFilters(true)} />
      {filters && <Dialog title="Filter and sort" closeLabel="Done" onClose={() => setFilters(false)}>
        <Text style={styles.heading}>Sort by</Text>
        {sorts.map(s => <ChoiceRow key={s.key} label={s.label} checked={sort === s.key} onPress={() => setSort(s.key)} />)}
        <Text style={styles.heading}>Filter by tag</Text>
        <TagPicker inline sessionId={sessionId} value={tags} onChange={setTags} />
      </Dialog>}
      {page?.authorTemplateCount !== undefined && <Text style={styles.body}>
        {`@${q.trim().slice(1)} · ${page.authorTemplateCount} ${page.authorTemplateCount === 1 ? 'template' : 'templates'} · ${ratingSummary('Portfolio', page.authorStarSum ?? 0, page.authorRatingCount ?? 0)}`}
      </Text>}
      {portfolioError && <Notice message={portfolioError} action={{ label: 'Retry', onPress: () => {
        if (page) void refreshPortfolio(); else retry();
      } }} />}
      {Boolean(page?.items.length) && <Text accessibilityRole="header" style={styles.section}>{favourites ? 'Favourited listings' : 'From the directory'}</Text>}
    </>}
    renderItem={({ item }) => signal ? <ListingCard summary={item} owner={owner} sessionId={sessionId} signal={signal} onUse={onUse} onAuthor={name => setQ('@' + name)}
      onPortfolioChanged={() => void refreshPortfolio()}
      onUnavailable={() => {
        setPage(p => p && ({ ...p, items: p.items.filter(t => t.id !== item.id) }));
        void refreshPortfolio();
      }}
      onChange={row => setPage(p => p && ({ ...p,
        items: !row.listed || (favourites && !row.favourited) ? p.items.filter(t => t.id !== row.id) : p.items.map(t => t.id === row.id ? row : t),
      }))} /> : null}
    ListEmptyComponent={error && !error.cursor ? <ErrorState message={error.message} action={{ label: 'Retry', onPress: retry }} />
      : !error && !loading && !portfolioError ? <Text style={styles.body}>{favourites ? 'No matching favourites.' : 'No matching templates.'}</Text> : undefined}
    ListFooterComponent={error?.cursor ? <Notice message={error.message} action={{ label: 'Retry', onPress: () => {
      if (active.current) void read(active.current.signal, error.cursor);
    } }} /> : loading ? <ActivityIndicator accessibilityLabel="Loading templates" />
      : !error && page?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />;
}

const useStyles = themedStyles(colors => ({
  content: { paddingBottom: spacing.lg },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 55 },
  pressed: { opacity: 0.72 },
  topicList: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  topic: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  section: { ...typography.caption, color: colors.ink, fontWeight: '800', marginTop: spacing.sm },
  prompt: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fill: { flex: 1, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
