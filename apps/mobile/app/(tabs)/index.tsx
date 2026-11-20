import { useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, Text, View } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ActivityRow, RoundRow } from '@/components/feed-cards';
import {
  defaultRoundFilters, FeedFilters, feedViews, roundFilterSummary, type FeedView,
} from '@/components/feed-filters';
import { Button, ErrorText, Screen } from '@/components/ui';
import { useHomeFeed } from '@/use-home-feed';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const emptyStates = {
  active: { title: 'No active voting', detail: 'Invites to vote and open rounds you host will appear here.', icon: 'checkbox-outline' },
  rounds: { title: 'No matching rounds', detail: 'Your rounds will appear here when they match these filters.', icon: 'albums-outline' },
  todo: { title: 'You’re all caught up', detail: 'Round invites and friend requests will appear here.', icon: 'checkmark-done-outline' },
  history: { title: 'No recent activity', detail: 'Completed invites and updates will appear here.', icon: 'time-outline' },
} as const;

export default function Home() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { view: viewParam } = useLocalSearchParams<{ view?: string }>();
  const view: FeedView = viewParam === 'rounds' || viewParam === 'todo' || viewParam === 'history'
    ? viewParam : 'active';
  const [roundFilters, setRoundFilters] = useState(defaultRoundFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const feed = useHomeFeed(view, roundFilters);
  const summary = view === 'rounds' && roundFilterSummary(roundFilters);
  const empty = emptyStates[view];

  return (
    <Screen tab style={styles.screen}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.brand}>how u liking?</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filters"
          testID={testIds.home.filters}
          accessibilityState={{ expanded: filtersOpen }}
          onPress={() => setFiltersOpen(true)}
          style={({ pressed }) => [styles.filter, pressed && styles.pressed]}
        >
          <Ionicons accessible={false} name="options-outline" size={20} color={colors.coral} />
          <Text style={styles.filterLabel}>Filters</Text>
        </Pressable>
      </View>
      <View style={styles.feedHeading}>
        <Text accessibilityRole="header" style={styles.title}>{feedViews[view]}</Text>
        {summary ? <Text style={styles.caption}>{summary}</Text> : null}
      </View>
      <SectionList
        key={feed.listKey}
        sections={feed.sections}
        keyExtractor={(item) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        refreshing={feed.pending && feed.ready}
        onRefresh={feed.refresh}
        ListHeaderComponent={feed.error ? (
          <View style={styles.error}>
            <ErrorText>{feed.error}</ErrorText>
            <Button label="Retry" variant="secondary" onPress={feed.retry} disabled={feed.pending} />
          </View>
        ) : undefined}
        ListEmptyComponent={!feed.ready ? (
          <ActivityIndicator accessibilityLabel="Loading feed" style={styles.spinner} color={colors.coral} />
        ) : !feed.error ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons accessible={false} name={empty.icon} size={29} color={colors.coral} />
            </View>
            <Text style={styles.emptyTitle}>{empty.title}</Text>
            <Text style={styles.emptyDetail}>{empty.detail}</Text>
          </View>
        ) : undefined}
        ListFooterComponent={<>
          {feed.hasMoreActivity ? (
            <Button label={view === 'active' ? 'Load more voting invites' : 'Load more activity'}
              variant="secondary" disabled={feed.pending} onPress={feed.loadMoreActivity} />
          ) : null}
          {feed.hasMoreRounds ? (
            <Button label="Load more rounds" variant="secondary" disabled={feed.pending} onPress={feed.loadMoreRounds} />
          ) : null}
        </>}
        renderSectionHeader={({ section }) => section.title
          ? <Text accessibilityRole="header" style={styles.section}>{section.title}</Text> : null}
        renderItem={({ item }) => 'kind' in item
          ? <ActivityRow item={item} />
          : <RoundRow round={item} sessionId={feed.sessionId} onChangeVisibility={() => feed.changeVisibility(item)} />}
      />
      {filtersOpen ? (
        <FeedFilters view={view} filters={roundFilters} onClose={() => setFiltersOpen(false)} onApply={(nextView, nextFilters) => {
          setRoundFilters(nextFilters);
          if (nextView !== view) router.setParams({ view: nextView });
          setFiltersOpen(false);
        }} />
      ) : null}
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  screen: { paddingHorizontal: 0, paddingTop: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.lg },
  brand: { ...typography.title, color: colors.ink, flexShrink: 1 },
  filter: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: 24, backgroundColor: colors.coralSoft },
  filterLabel: { ...typography.caption, color: colors.coral, fontWeight: '800' },
  pressed: { opacity: 0.65 },
  feedHeading: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  caption: { ...typography.caption, color: colors.muted },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.sm, marginBottom: spacing.sm },
  spinner: { marginTop: spacing.xl },
  empty: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs, padding: spacing.lg, marginTop: spacing.xl, backgroundColor: colors.paper, borderRadius: 22, borderWidth: 1, borderColor: colors.line },
  emptyIcon: { alignItems: 'center', justifyContent: 'center', width: 58, height: 58, borderRadius: 20, backgroundColor: colors.coralSoft, marginBottom: spacing.xs },
  emptyTitle: { ...typography.body, color: colors.ink, fontWeight: '800', textAlign: 'center' },
  emptyDetail: { ...typography.caption, color: colors.muted, textAlign: 'center' },
  error: { marginVertical: spacing.sm, gap: spacing.xs },
}));
