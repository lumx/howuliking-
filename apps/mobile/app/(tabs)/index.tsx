import { useProductAnalytics } from '@/product-analytics';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { FeedList } from '@/components/feed-cards';
import { defaultRoundFilters, FeedFilters, feedViews, roundFilterSummary, type HomeView } from '@/components/feed-filters';
import { Notice, Screen } from '@/components/ui';
import { useRoundUpload } from '@/round-upload';
import { useHomeFeed } from '@/use-home-feed';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const homeViews = ['active', 'rounds'] as const;

export default function Home() {
  const { record } = useProductAnalytics();
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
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

  return (
    <Screen tab>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.brand}>
          how u liking<Text style={styles.questionMark}>?</Text>
        </Text>
        <Pressable
          accessibilityRole="button" accessibilityLabel="Notifications" testID={testIds.home.activity}
          onPress={() => { record('BELL_OPEN'); router.push('/activity'); }} style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}
        >
          <Ionicons accessible={false} name="notifications-outline" size={22} color={colors.ink} />
        </Pressable>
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
        <View accessibilityRole="tablist" style={styles.views}>
          {homeViews.map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === tab }}
              onPress={() => router.setParams({ view: tab })}
              style={[styles.viewTab, view === tab && styles.selected]}
            >
              <Text style={[styles.tabLabel, view === tab && styles.selectedLabel]}>{feedViews[tab]}</Text>
            </Pressable>
          ))}
        </View>
        {showingRounds ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel="Filters" testID={testIds.home.filters}
            accessibilityState={{ expanded: filtersOpen }} onPress={() => setFiltersOpen(true)}
            style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}
          >
            <Ionicons accessible={false} name="options-outline" size={22} color={summary ? colors.action : colors.ink} />
          </Pressable>
        ) : null}
      </View>
      {summary ? <Text style={styles.summary}>{summary}</Text> : null}
      <FeedList
        feed={feed}
        view={view}
        emptyTitle={showingRounds ? (summary ? 'No matching rounds' : 'No rounds yet') : 'No rounds to vote on'}
        emptyDetail={showingRounds ? undefined : 'Invitations will appear here.'}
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  brand: { ...typography.title, color: colors.ink, fontWeight: '800', flexShrink: 1 },
  questionMark: { color: colors.brandGold },
  feedHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  views: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.md, flexShrink: 1 },
  viewTab: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 2, borderBottomWidth: 2, borderBottomColor: 'transparent', flexShrink: 1 },
  selected: { borderBottomColor: colors.action },
  tabLabel: { ...typography.button, color: colors.muted, textAlign: 'center' },
  selectedLabel: { color: colors.action },
  iconAction: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' },
  summary: { ...typography.caption, color: colors.muted, paddingVertical: spacing.xs },
  pressed: { opacity: 0.65 },
}));
