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
  const feed = useHomeFeed(view, roundFilters);
  const upload = useRoundUpload();
  const showingRounds = view === 'rounds';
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
        <Text accessibilityRole="header" accessibilityLabel="Home" maxFontSizeMultiplier={1.35} style={styles.brand}>
          how u liking<Text style={styles.questionMark}>?</Text>
        </Text>
        <View style={styles.bell}>
          <IconButton label="Notifications" icon="notifications-outline" testID={testIds.home.activity}
            onPress={() => { record('BELL_OPEN'); router.push('/activity'); }} />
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
        searchAction={showingRounds && <IconButton label={summary ? 'Filters applied' : 'Filters'} icon="options-outline"
          accent={Boolean(summary)} testID={testIds.home.filters} onPress={() => setFiltersOpen(true)} />}
        filterSummary={summary}
        emptyAction={showingRounds ? (summary
          ? { label: 'Clear filters', onPress: () => setRoundFilters(defaultRoundFilters) }
          : { label: 'Start a round', onPress: () => router.push('/new-round') }) : undefined}
        emptyTitle={showingRounds ? (summary ? 'No matching rounds' : 'No rounds yet') : 'No rounds to vote on'}
        emptyDetail={showingRounds ? (summary ? 'Try changing your filters.' : 'Start a round to ask friends what they think.') : 'When a friend invites you to rate something, it appears here.'}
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
  header: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  brand: { ...typography.title, color: colors.ink, fontWeight: '800', flexShrink: 1 },
  bell: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 25 },
  questionMark: { color: colors.onGold, backgroundColor: colors.goldSurface },
  feedHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.sm },
}));
