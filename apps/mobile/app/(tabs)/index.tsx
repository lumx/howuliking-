import { useProductAnalytics } from '@/product-analytics';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { FeedList } from '@/components/feed-cards';
import { defaultRoundFilters, FeedFilters, feedViews, roundFilterSummary, type HomeView } from '@/components/feed-filters';
import { IconButton, Notice, Screen, Segments } from '@/components/ui';
import { useRoundUpload } from '@/round-upload';
import { useHomeFeed } from '@/use-home-feed';
import { spacing, themedStyles, typography } from '@/theme';
import { testIds } from '@/test-ids';

const homeViews = [{ key: 'active', label: feedViews.active }, { key: 'rounds', label: feedViews.rounds }] as const;

export default function Home() {
  const { record } = useProductAnalytics();
  const router = useRouter();
  const styles = useStyles();
  const { view: viewParam } = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<HomeView>(viewParam === 'rounds' ? 'rounds' : 'active');
  const [roundFilters, setRoundFilters] = useState(defaultRoundFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const feed = useHomeFeed(view, roundFilters);
  const upload = useRoundUpload();
  const showingRounds = view === 'rounds';
  const showSearchButton = !showingRounds && (searchOpen || feed.hasMore || (feed.sections[0]?.data.length ?? 0) > 8);
  const summary = showingRounds ? roundFilterSummary(roundFilters) : '';

  useFocusEffect(useCallback(() => {
    if (viewParam === 'todo' || viewParam === 'history') {
      router.setParams({ view });
      router.push('/activity');
    } else if (viewParam === 'active' || viewParam === 'rounds') {
      setView(viewParam);
    }
  }, [router, view, viewParam]));

  useFocusEffect(useCallback(() => () => setFiltersOpen(false), []));

  const header = (
    <>
      <View style={styles.header}>
        <View accessible accessibilityRole="header" accessibilityLabel="how u liking?" style={styles.brandRow}>
          <Text maxFontSizeMultiplier={1.35} style={styles.brand}>how u liking</Text>
          <View style={styles.markTile}><Text maxFontSizeMultiplier={1.35} style={[styles.brand, styles.mark]}>?</Text></View>
        </View>
        <View style={styles.headerActions}>
          {showSearchButton && <IconButton label={searchOpen ? 'Close search' : 'Search rounds'}
            icon={searchOpen ? 'close' : 'search-outline'} onPress={() => {
              if (searchOpen) feed.setSearch('');
              setSearchOpen(!searchOpen);
            }} />}
          <View style={styles.bell}>
            <IconButton label="Notifications" icon="notifications-outline" testID={testIds.home.activity}
              onPress={() => { record('BELL_OPEN'); router.push('/activity'); }} />
          </View>
        </View>
      </View>

      {upload.roundId ? (
        <Notice message="Round sent." tone="success" action={{ label: 'View round', onPress: () => {
          if (!upload.roundId) return;
          router.push({ pathname: '/round/[id]', params: { id: upload.roundId } });
          upload.clearResult();
        } }} />
      ) : upload.pending || upload.progress?.error ? (
        <Notice message={upload.progress?.error || upload.progress?.message || 'Checking upload…'}
          tone={upload.progress?.error ? 'error' : 'info'}
          action={{ label: 'Open upload', onPress: () => router.push('/new-round') }} />
      ) : null}

      <View style={styles.feedHeader}>
        <Segments options={homeViews} value={view} onChange={(next) => router.setParams({ view: next })} />
      </View>
    </>
  );
  return (
    <Screen tab>
      <FeedList
        header={header}
        feed={feed}
        view={view}
        searchVisible={showingRounds || searchOpen}
        focusSearch={!showingRounds && searchOpen}
        searchAction={showingRounds && <IconButton label={summary ? 'Filters applied' : 'Filters'} icon="options-outline"
          accent={Boolean(summary)} testID={testIds.home.filters} onPress={() => setFiltersOpen(true)} />}
        filterSummary={summary}
        emptyAction={showingRounds ? (summary
          ? { label: 'Clear filters', onPress: () => setRoundFilters(defaultRoundFilters) }
          : { label: 'Start a round', onPress: () => router.push('/new-round') }) : { label: 'Add friends', onPress: () => router.push({ pathname: '/friends', params: { view: 'add' } }) }}
        emptyTitle={showingRounds ? (summary ? 'No matching rounds' : 'No rounds yet') : 'No invites to vote on'}
        emptyDetail={showingRounds ? (summary ? 'Try changing your filters.' : 'Start a round to ask friends what they think.') : 'Rounds your friends invite you to will appear here.'}
      />

      {filtersOpen && showingRounds ? (
        <FeedFilters filters={roundFilters} onClose={() => setFiltersOpen(false)} onApply={(nextFilters) => {
          setRoundFilters(nextFilters);
          setFiltersOpen(false);
        }} />
      ) : null}
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  brand: { ...typography.heading, fontSize: 25, lineHeight: 31, letterSpacing: -1.3, color: colors.ink, fontWeight: '800', flexShrink: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  bell: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 25 },
  brandRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 2 },
  markTile: { borderRadius: 4, paddingHorizontal: 4, backgroundColor: colors.goldSurface },
  mark: { color: colors.onGold },
  feedHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
}));
