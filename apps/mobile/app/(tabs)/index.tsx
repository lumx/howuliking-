import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert, AppState, Pressable, ScrollView, SectionList, Text, View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import {
  ResponseError, RoundsApi, type ListRoundsRequest, type RoundCard,
} from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { AuthenticatedImage } from '@/media';
import { Button, Card, Header, Pill, Screen } from '@/components/ui';
import { useSession } from '@/state';
import { themedStyles, useColors, spacing, typography } from '@/theme';

const sortOptions = [
  { value: 'DATE', label: 'Recent' },
  { value: 'COMPLETION', label: 'Completion' },
  { value: 'AVERAGE', label: 'Average' },
] as const;
type Sort = (typeof sortOptions)[number]['value'];

const yearNow = new Date().getFullYear();
const years = Array.from({ length: Math.max(1, yearNow - 2026 + 1) }, (_, index) => yearNow - index);
const monthName = new Intl.DateTimeFormat(undefined, { month: 'short' });
const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

type RoundList = { key: string; items: RoundCard[]; next?: string; tag?: string };

export default function Home() {
  const styles = useStyles();
  const colors = useColors();
  const { sessionId, demoMode } = useSession();
  const [sort, setSort] = useState<Sort>('DATE');
  const [includeHidden, setIncludeHidden] = useState(false);
  const [year, setYear] = useState<number>();
  const [month, setMonth] = useState<number>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState<RoundList>();
  const last = useRef<RoundList>(undefined);
  const sequence = useRef(0);
  const key = `${sort}:${includeHidden}:${year}:${month ?? ''}`;
  const client = useMemo(() => new RoundsApi(createApiConfiguration({ sessionId })), [sessionId]);
  const filters = useMemo<ListRoundsRequest>(() => ({
    sort,
    includeHidden,
    month: sort === 'DATE' && month !== undefined
      ? `${year ?? yearNow}-${String(month + 1).padStart(2, '0')}`
      : undefined,
    year: sort === 'DATE' && month === undefined ? year : undefined,
    timeZone,
  }), [sort, includeHidden, month, year]);

  const load = useCallback(async (mode: 'refresh' | 'poll' | 'more', signal?: AbortSignal) => {
    if (!sessionId) return;
    const current = last.current?.key === key ? last.current : undefined;
    if (mode === 'more' && !current?.next) return;
    const request = ++sequence.current;
    if (mode !== 'poll') setPending(true);
    try {
      const page = await client.listRoundsRaw({
        ...filters,
        cursor: mode === 'more' ? current?.next : undefined,
        ifNoneMatch: mode === 'poll' ? current?.tag : undefined,
      }, { signal });
      const data = await page.value();
      if (request !== sequence.current || signal?.aborted) return;
      const combined = mode === 'more' ? [...(current?.items ?? []), ...data.items] : data.items;
      const next = {
        key,
        items: [...new Map(combined.map((round) => [round.id, round])).values()],
        next: data.nextCursor ?? undefined,
        tag: mode === 'more' ? current?.tag : page.raw.headers.get('ETag') ?? undefined,
      };
      last.current = next;
      setList(next);
      setError('');
    } catch (failure) {
      if (request !== sequence.current || signal?.aborted) return;
      if (failure instanceof ResponseError && failure.response.status === 304) {
        setError('');
      } else {
        setError('Couldn’t load rounds. Pull down to retry.');
      }
    } finally {
      if (request === sequence.current && !signal?.aborted) setPending(false);
    }
  }, [client, filters, key, sessionId]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      if (controller.signal.aborted || AppState.currentState !== 'active') return;
      timer = setTimeout(() => {
        void load('poll', controller.signal).finally(schedule);
      }, 30_000);
    };
    void load('refresh', controller.signal).finally(schedule);
    const listener = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') void load('poll', controller.signal).finally(schedule);
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
      listener.remove();
    };
  }, [load]));

  const changeVisibility = async (round: RoundCard) => {
    try {
      await client.setRoundHidden({ id: round.id, hiddenInput: { hidden: !round.hidden } });
      await load('refresh');
    } catch {
      Alert.alert('Couldn’t update this round', 'Try again in a moment.');
    }
  };

  const current = list?.key === key ? list : undefined;
  const sections = useMemo(() => {
    const groups = new Map<string, RoundCard[]>();
    for (const round of current?.items ?? []) {
      const label = heading(round, sort);
      const group = groups.get(label);
      if (group) group.push(round);
      else groups.set(label, [round]);
    }
    return [...groups].map(([title, data]) => ({ title, data }));
  }, [current, sort]);

  return (
    <Screen style={styles.screen}>
      <SectionList
        sections={sections}
        keyExtractor={(round) => round.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        refreshing={pending}
        onRefresh={() => { void load('refresh'); }}
        ListHeaderComponent={
          <>
            <Header title="how u liking?" />
            <Button label="New round" icon="camera-outline" onPress={() => router.push('/new-round')} />
            <View style={styles.toolbar}>
              <Text style={styles.title}>Your rounds</Text>
              <Pressable
                style={styles.filter}
                accessibilityRole="switch"
                accessibilityState={{ checked: includeHidden }}
                accessibilityLabel="Include hidden rounds"
                onPress={() => setIncludeHidden(!includeHidden)}
              >
                <Ionicons name={includeHidden ? 'eye-outline' : 'eye-off-outline'} size={17} color={colors.ink} />
                <Text style={styles.filterText}>{includeHidden ? 'Including hidden' : 'Include hidden'}</Text>
              </Pressable>
            </View>
            <View style={styles.segments}>
              {sortOptions.map((option) => (
                <Choice
                  key={option.value}
                  label={option.label}
                  selected={sort === option.value}
                  onPress={() => setSort(option.value)}
                />
              ))}
            </View>
            {sort === 'DATE' ? (
              <View style={styles.date}>
                <ScrollView horizontal contentContainerStyle={styles.scroll} accessibilityLabel="Year" showsHorizontalScrollIndicator={false}>
                  <Choice label="All years" selected={year === undefined} onPress={() => { setYear(undefined); setMonth(undefined); }} />
                  {years.map((value) => (
                    <Choice key={value} label={String(value)} selected={value === year} onPress={() => setYear(value)} />
                  ))}
                </ScrollView>
                <ScrollView horizontal contentContainerStyle={styles.scroll} accessibilityLabel={`Months for ${year ?? yearNow}`} showsHorizontalScrollIndicator={false}>
                  <Choice label="All months" selected={month === undefined} onPress={() => setMonth(undefined)} />
                  {Array.from({ length: 12 }, (_, value) => (
                    <Choice
                      key={value}
                      label={monthName.format(new Date(year ?? yearNow, value, 1))}
                      selected={month === value}
                      onPress={() => { setYear(year ?? yearNow); setMonth(value); }}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : null}
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          </>
        }
        ListEmptyComponent={!pending && !error && (current || demoMode) ? (
          <Text style={styles.empty}>{year !== undefined && sort === 'DATE' ? 'No rounds in this period.' : 'Your rounds will appear here.'}</Text>
        ) : undefined}
        ListFooterComponent={current?.next ? (
          <Button label="Load more rounds" variant="secondary" disabled={pending} onPress={() => { void load('more'); }} />
        ) : undefined}
        renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={styles.section}>{section.title}</Text>}
        renderItem={({ item }) => (
          <RoundRow round={item} sessionId={sessionId} onChangeVisibility={() => changeVisibility(item)} />
        )}
      />
    </Screen>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.selected]}
    >
      <Text style={[styles.choiceText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

function RoundRow({ round, sessionId, onChangeVisibility }: {
  round: RoundCard; sessionId?: string; onChangeVisibility: () => Promise<void>;
}) {
  const styles = useStyles();
  const colors = useColors();
  const label = round.hidden ? 'Unhide' : 'Hide';
  return (
    <Swipeable
      leftThreshold={40}
      renderLeftActions={(_, __, methods) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${round.title}`}
          onPress={() => { methods.close(); void onChangeVisibility(); }}
          style={styles.swipe}
        >
          <Ionicons name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.ink} />
          <Text style={styles.choiceText}>{label}</Text>
        </Pressable>
      )}
    >
      <Card style={styles.card}>
        <Pressable
          style={styles.round}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        >
          <AuthenticatedImage
            accessible={false}
            style={styles.photo}
            assetId={round.assetId}
            sessionId={sessionId}
          />
          <View style={styles.roundInfo}>
            <Text style={styles.roundTitle} numberOfLines={2}>{round.title}</Text>
            <Text style={styles.stats}>
              {round.average == null ? 'No ratings yet' : `★ ${round.average.toFixed(1)}`}
              {`  ·  ${round.votedCount} of ${round.invitedCount} voted`}
            </Text>
            <Pill tone={round.status === 'OPEN' ? 'green' : 'neutral'}>
              {round.hidden ? 'Hidden' : round.status === 'OPEN' ? 'Open' : 'Closed'}
            </Pill>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${round.title} options`}
          hitSlop={8}
          style={styles.menu}
          onPress={() => Alert.alert(round.title, undefined, [
            { text: 'Cancel', style: 'cancel' }, { text: label, onPress: () => { void onChangeVisibility(); } },
          ])}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.ink} />
        </Pressable>
      </Card>
    </Swipeable>
  );
}

function heading(round: RoundCard, sort: Sort) {
  if (sort === 'DATE') return monthYear.format(round.openedAt);
  if (sort === 'COMPLETION') {
    if (round.invitedCount === 0) return 'No tracked invites';
    const percent = Math.floor(100 * round.votedCount / round.invitedCount);
    if (percent >= 100) return '100%';
    const lower = Math.floor(percent / 10) * 10;
    return `${lower}–${lower + 9}%`;
  }
  if (round.average == null) return 'No ratings yet';
  if (round.average === 5) return '5.0 stars';
  const lower = Math.floor(round.average * 2) / 2;
  return `${lower.toFixed(1)}–${(lower + 0.4).toFixed(1)} stars`;
}

const useStyles = themedStyles((colors) => ({
  screen: { paddingHorizontal: 0 },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  filter: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  filterText: { ...typography.caption, color: colors.ink },
  segments: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.sm },
  date: { marginBottom: spacing.sm, gap: spacing.xs },
  scroll: { gap: spacing.xs },
  choice: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  choiceText: { ...typography.caption, color: colors.ink },
  selectedText: { color: colors.paper },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  card: { padding: spacing.xs },
  round: { gap: spacing.sm },
  photo: { width: '100%', aspectRatio: 2, borderRadius: 16, backgroundColor: colors.line },
  roundInfo: { gap: spacing.xs, padding: spacing.sm, paddingRight: 52 },
  roundTitle: { ...typography.body, fontWeight: '800', color: colors.ink },
  stats: { ...typography.caption, color: colors.muted },
  menu: { position: 'absolute', bottom: spacing.sm, right: spacing.sm, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  swipe: { width: 84, gap: 4, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs, marginBottom: spacing.md, borderRadius: 20, backgroundColor: colors.coralSoft },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', margin: spacing.lg },
  error: { ...typography.caption, color: colors.danger, marginVertical: spacing.sm },
}));
