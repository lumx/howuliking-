import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, Share, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { DiscoveryApi, ModerationApi, TemplatesApi, type Listing, type ListingPage, type PublicTemplate, type TemplateTag } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy } from '@/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/save-template';
import { Button, ButtonRow, Divider, IconButton, Notice, SearchField } from './ui';
import { searchDebounceMs } from '@/client-policy';
import { Dialog } from './dialog';
import { ChoiceRow } from './action-row';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export function TagPicker({ value, onChange, sessionId, inline = false }: { inline?: boolean; value: string[]; onChange: (ids: string[]) => void; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<TemplateTag[]>([]);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const styles = useStyles();
  useEffect(() => {
    if (!open && !inline) return;
    const request = new AbortController();
    setError(false);
    new DiscoveryApi(createApiConfiguration({ sessionId })).templateTags({ signal: request.signal })
      .then(setCatalog).catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [open, inline, sessionId, retry]);
  const choices = <>
      {error && <Notice message="Couldn’t load available tags." action={{ label: 'Retry', onPress: () => setRetry(n => n + 1) }} />}
      {value.filter(id => !catalog.some(tag => tag.id === id)).map(id => <ChoiceRow key={id} label={id} checked onPress={() => onChange(value.filter(t => t !== id))} />)}
      {catalog.map((tag, i) => <View key={tag.id}>
        {catalog[i - 1]?.groupName !== tag.groupName && <Text style={styles.heading}>{tag.groupName}</Text>}
        <ChoiceRow label={tag.label} checked={value.includes(tag.id)} disabled={!value.includes(tag.id) && value.length >= 3}
          onPress={() => onChange(value.includes(tag.id) ? value.filter(t => t !== tag.id) : [...value, tag.id])} />
      </View>)}
  </>;
  if (inline) return choices;
  return <>
    <Button label={value.length ? 'Tags · ' + value.join(', ') : 'Choose tags'} variant="secondary" onPress={() => setOpen(true)} />
    {open && <Dialog title="Choose up to three tags" closeLabel="Done" onClose={() => setOpen(false)}>
      {choices}
    </Dialog>}
  </>;
}

type CardProps = { sessionId: string; owner: string; onUse: (id: string) => void; onAuthor: (name: string) => void };
function stars(sum: number, count: number) {
  return count ? '★ ' + (sum / count).toFixed(1) + ' (' + count + (count === 1 ? ' rating)' : ' ratings)') : 'No ratings yet';
}

export function ListingCard({ summary, initial, sessionId, owner, onUse, onAuthor, onChange, onUnavailable }: CardProps & {
  summary: Listing; initial?: PublicTemplate; onChange?: (row: Listing) => void; onUnavailable: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [detail, setDetail] = useState(initial);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const live = useRef(false);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const current = () => live.current && isApiSessionCurrent(sessionId);
  const row = detail?.listing ?? summary;
  const { shareId } = row;
  const config = createApiConfiguration({ sessionId });
  const directory = new DiscoveryApi(config);
  async function read() {
    const fresh = await new TemplatesApi(config).getPublicTemplate({ shareId });
    if (current()) {
      setDetail(fresh);
      if (fresh.listing) onChange?.(fresh.listing);
    }
    return fresh;
  }
  async function act(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t finish. Try again.');
      if (current()) {
        if (failure.status === 401 || failure.status === 404) {
          setDetail(undefined); onUnavailable();
        } else if (failure.status === 403) {
          try { await read(); setError(failure.message); }
          catch { setDetail(undefined); onUnavailable(); }
        } else setError(failure.message);
      }
    } finally { busy.current = false; if (current()) setWorking(false); }
  }
  async function save(use: boolean) {
    const fresh = await read();
    if (!current()) return;
    let id = fresh.listing?.owned ? fresh.listing.id : undefined;
    if (use && fresh.listing?.privateCopyId) {
      try {
        const copy = await new TemplatesApi(config).getTemplate({ id: fresh.listing.privateCopyId });
        if (matchesPublicSnapshot(templateRow(copy), fresh)) id = copy.id;
      } catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
      if (!current()) return;
    }
    id ??= await savePhoneCopy(owner, sessionId, fresh);
    if (!current()) return;
    if (use) onUse(id);
    else { await read(); setNotice('Saved in My templates.'); }
  }
  function changeRating(value?: number) {
    void act(async () => {
      if (value) await directory.rateTemplate({ shareId, templateStars: { stars: value } });
      else await directory.removeTemplateRating({ shareId });
      await read();
    });
  }
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={[row.name, row.description, row.questionCount + (row.questionCount === 1 ? ' question' : ' questions'), row.listed ? stars(row.starSum, row.ratingCount) : undefined].filter(Boolean).join(', ')}
      accessibilityState={{ expanded }} disabled={working} style={styles.summary} onPress={() => {
        setExpanded(!expanded);
        if (!expanded) void act(async () => { await read(); });
      }}>
      <View style={styles.fill}>
        <Text style={styles.heading}>{row.name}</Text>
        {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
        <Text style={styles.meta}>{row.questionCount} {row.questionCount === 1 ? 'question' : 'questions'}{row.listed ? ' · ' + stars(row.starSum, row.ratingCount) : ''}</Text>
      </View>
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={colors.muted} />
    </Pressable>
    <View style={styles.actions}>
      {Boolean(row.author) && <Button label={'@' + row.author} variant="ghost" onPress={() => onAuthor(row.author)} />}
      {row.listed && <IconButton label={row.favourited ? 'Remove from favourites' : 'Add to favourites'}
        icon={row.favourited ? 'heart' : 'heart-outline'} disabled={working} onPress={() => void act(async () => {
          if (row.favourited) await directory.unfavouriteTemplate({ shareId });
          else await directory.favouriteTemplate({ shareId });
          await read();
        })} />}
    </View>
    {expanded && detail && <>
      {detail.questions.map((prompt, i) => <Text key={i} style={styles.body}>{i + 1}. {prompt}</Text>)}
      {row.tagIds.length > 0 && <Text style={styles.meta}>{row.tagIds.join(' · ')}</Text>}
      {row.listed && <Text style={styles.meta}>{row.useCount} measured {row.useCount === 1 ? 'use' : 'uses'} · {row.favouriteCount} {row.favouriteCount === 1 ? 'favourite' : 'favourites'}</Text>}
      {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost"
        onPress={() => router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId! } })} />}
      <ButtonRow>
        <Button label="Use template" disabled={working} onPress={() => void act(() => save(true))} />
        {!row.owned && <Button label="Save to phone" variant="secondary" disabled={working} onPress={() => void act(() => save(false))} />}
      </ButtonRow>
      {!row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={() => void act(async () => {
        await copyOrRetryTemplate(new TemplatesApi(config), owner, shareId);
        await read();
        if (current()) setNotice('Saved privately online in My templates.');
      })} />}
      {!row.owned && <Button label="Customize a copy" variant="secondary" disabled={working} onPress={() => void act(async () => {
        const fresh = await read();
        if (!current()) return;
        const id = await savePhoneCopy(owner, sessionId, fresh);
        if (current()) router.push({ pathname: '/templates', params: { editPhone: id } });
      })} />}
      {row.listed && row.saved && !row.owned && <>
        <Text style={styles.meta}>{row.myRating ? `Your rating · ${row.myRating} of 5 stars` : 'Your rating'}</Text>
        <View style={styles.actions}>{[1, 2, 3, 4, 5].map(n => <IconButton key={n} label={'Rate ' + n + (n === 1 ? ' star' : ' stars')}
          disabled={working} icon={n <= (row.myRating ?? 0) ? 'star' : 'star-outline'} onPress={() => changeRating(n)} />)}</View>
        {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
      </>}
      <ButtonRow>
        <Button label="Share link" variant="ghost" onPress={() => void act(async () => { await Share.share({ message: apiBaseUrl.replace(/\/$/, '') + '/t/' + shareId }); })} />
        {!row.owned && <Button label="Report" variant="ghost" disabled={working} onPress={() => Alert.alert('Report template?', 'Send this template for review.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Report', onPress: () => void act(async () => {
            await new ModerationApi(config).submitReport({ reportInput: { targetType: 'TEMPLATE', targetId: shareId, reason: 'Inappropriate or unwanted template' } });
            if (current()) setNotice('Report sent.');
          }) },
        ])} />}
      </ButtonRow>
    </>}
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    <Notice message={error} action={error && expanded && !detail ? { label: 'Retry', onPress: () => void act(async () => { await read(); }) } : undefined} />
    <Notice tone="success" message={notice} />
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
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const active = useRef<AbortController | null>(null);
  const loadingPage = useRef(false);
  const read = useCallback(async (signal: AbortSignal, cursor?: string) => {
    if (signal.aborted || loadingPage.current) return;
    loadingPage.current = true;
    setLoading(true); setError('');
    try {
      const fresh = await new DiscoveryApi(createApiConfiguration({ sessionId })).searchListings({ q: q.trim(), tags: tags.join(','), sort, favourites, cursor }, { signal });
      if (!signal.aborted) setPage(previous => cursor && previous ? { ...fresh, items: [...new Map([...previous.items, ...fresh.items].map(item => [item.id, item])).values()] } : fresh);
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t load templates.');
      if (!signal.aborted) {
        if (accessDenialStatus(cause)) setPage(undefined);
        setError(failure.message);
      }
    } finally {
      if (!signal.aborted) { loadingPage.current = false; setLoading(false); }
    }
  }, [sessionId, q, tags, sort, favourites]);
  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    active.current = request; loadingPage.current = false; setLoading(true); setPage(undefined); setError('');
    const timer = setTimeout(() => void read(request.signal), searchDebounceMs);
    return () => { request.abort(); clearTimeout(timer); active.current = null; setPage(undefined); };
  }, [read, retry]));
  const next = () => { if (active.current && page?.nextCursor) void read(active.current.signal, page.nextCursor); };
  const sorts = [{ key: 'match', label: 'Best match' }, { key: 'newest', label: 'Newest' }, { key: 'rated', label: 'Top rated' }, { key: 'used', label: 'Most used' }];
  return <FlatList data={page?.items ?? []} keyExtractor={item => item.id} ItemSeparatorComponent={Divider}
    keyboardShouldPersistTaps="handled" onEndReached={error ? undefined : next} ListHeaderComponent={<>{header}
      <View style={styles.search}><SearchField label="Title or @username" value={q} onChangeText={setQ} maxLength={120} /></View>
      <Button label={'Filter and sort' + (sort === 'match' ? '' : ' · ' + sorts.find(s => s.key === sort)?.label) + (tags.length ? ' · ' + tags.join(', ') : '')} variant="secondary" onPress={() => setFilters(true)} />
      {filters && <Dialog title="Filter and sort" closeLabel="Done" onClose={() => setFilters(false)}>
        <Text style={styles.heading}>Sort by</Text>
        {sorts.map(s => <ChoiceRow key={s.key} label={s.label} checked={sort === s.key} onPress={() => setSort(s.key)} />)}
        <Text style={styles.heading}>Filter by tag</Text>
        <TagPicker inline sessionId={sessionId} value={tags} onChange={setTags} />
      </Dialog>}
      {page?.authorTemplateCount !== undefined && <Text style={styles.body}>@{q.trim().slice(1)} · {page.authorTemplateCount} {page.authorTemplateCount === 1 ? 'template' : 'templates'} · Portfolio {stars(page.authorStarSum ?? 0, page.authorRatingCount ?? 0)}</Text>}
    </>}
    renderItem={({ item }) => <ListingCard summary={item} owner={owner} sessionId={sessionId} onUse={onUse} onAuthor={name => setQ('@' + name)}
      onUnavailable={() => setPage(p => p && ({ ...p, items: p.items.filter(t => t.id !== item.id) }))}
      onChange={row => setPage(p => {
        const previous = p?.items.find(t => t.id === row.id);
        if (!p || !previous) return p;
        return { ...p,
          authorTemplateCount: p.authorTemplateCount === undefined ? undefined : p.authorTemplateCount - Number(!row.listed),
          authorRatingCount: p.authorRatingCount === undefined ? undefined : p.authorRatingCount - previous.ratingCount + (row.listed ? row.ratingCount : 0),
          authorStarSum: p.authorStarSum === undefined ? undefined : p.authorStarSum - previous.starSum + (row.listed ? row.starSum : 0),
          items: !row.listed || (favourites && !row.favourited) ? p.items.filter(t => t.id !== row.id) : p.items.map(t => t.id === row.id ? row : t) };
      })} />}
    ListEmptyComponent={!error && !loading ? <Text style={styles.body}>{favourites ? 'No matching favourites.' : 'No matching templates.'}</Text> : undefined}
    ListFooterComponent={error ? <Notice message={error} action={{ label: 'Retry', onPress: () => page?.nextCursor ? next() : setRetry(n => n + 1) }} />
      : loading ? <ActivityIndicator accessibilityLabel="Loading templates" /> : page?.nextCursor ? <Button label="Load more" variant="ghost" onPress={next} /> : undefined} />;
}

const useStyles = themedStyles(colors => ({
  search: { marginTop: spacing.sm },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  fill: { flex: 1, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
