import { useProductAnalytics } from '@/product-analytics';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { FeedList } from '@/components/feed-cards';
import { defaultRoundFilters, FeedFilters, feedViews, roundFilterSummary, type HomeView } from '@/components/feed-filters';
import { Bulletin, IconSticker } from '@/components/gallery-art';
import { GalleryIcon } from '@/components/gallery-icon';
import { ActionRow } from '@/components/action-row';
import { Button, Card, IconButton, Notice, Screen, Segments } from '@/components/ui';
import { roundPhotoProgress, useRoundUpload } from '@/round-upload';
import { PhotoProgressBar } from '@/components/photo-progress-bar';
import { readRoundDraft, type RoundDraft } from '@/round-draft';
import { useSession } from '@/state';
import { useHomeFeed } from '@/use-home-feed';
import { useDirectory } from '@/use-directory';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';
import { useActivityRead, useActivityUnreadCount } from '@/activity-read';

const homeViews = [{ key: 'active', label: feedViews.active }, { key: 'rounds', label: feedViews.rounds }] as const;

export default function Home() {
  const { record } = useProductAnalytics();
  const unreadCount = useActivityUnreadCount();
  const { beginInboxVisit } = useActivityRead();
  const bellLabel = unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications';
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const { view: viewParam } = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<HomeView>(viewParam === 'rounds' ? 'rounds' : 'active');
  const [roundFilters, setRoundFilters] = useState(defaultRoundFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const feed = useHomeFeed(view, roundFilters);
  const upload = useRoundUpload();
  const { user } = useSession();
  const [draft, setDraft] = useState<RoundDraft>();
  const accountId = user?.id;
  const photoProgress = roundPhotoProgress(upload.progress);
  const showingRounds = view === 'rounds';
  const summary = showingRounds ? roundFilterSummary(roundFilters) : '';
  const emptyHome = feed.ready && !feed.error && !feed.sections.length && !feed.hasMore && !feed.search.trim() && !summary;
  const friends = useDirectory('friends', '', emptyHome);
  const noFriends = emptyHome && !friends.loading && !friends.error && !friends.items.length && !friends.hasMore;
  const filtersButton = showingRounds ? <IconButton label={summary ? 'Filters applied' : 'Filters'} icon="options-outline"
    accent={Boolean(summary)} testID={testIds.home.filters} onPress={() => setFiltersOpen(true)} /> : undefined;

  useFocusEffect(useCallback(() => {
    if (viewParam === 'todo' || viewParam === 'history') {
      navigation.dispatch(CommonActions.setParams({ view }));
      router.push('/activity');
    } else if (viewParam === 'active' || viewParam === 'rounds') {
      setView(viewParam);
    }
  }, [navigation, router, view, viewParam]));

  useFocusEffect(useCallback(() => () => setFiltersOpen(false), []));

  useFocusEffect(useCallback(() => {
    setDraft(undefined);
    if (!accountId || !showingRounds || upload.pending || upload.loading) return;
    let active = true;
    void readRoundDraft(accountId).then(saved => {
      if (active) setDraft(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, showingRounds, upload.pending, upload.loading]));

  const header = (
    <>
      <View style={styles.header}>
        <View accessible accessibilityRole="header" accessibilityLabel="how u liking?" style={styles.brandRow}>
          <Text maxFontSizeMultiplier={1.35} style={styles.brand}>how u liking</Text>
          <View style={styles.markTile}><Text maxFontSizeMultiplier={1.35} style={[styles.brand, styles.mark]}>?</Text></View>
        </View>
        <View style={styles.headerActions}>
          {!showingRounds && <IconButton label={searchOpen ? 'Close search' : 'Search rounds'}
            icon={searchOpen ? 'close' : 'search-outline'} onPress={() => {
              if (searchOpen) feed.setSearch('');
              setSearchOpen(!searchOpen);
            }} />}
          <View style={styles.bell}>
            <IconButton label={bellLabel} icon="notifications-outline" testID={testIds.home.activity}
              onPress={() => {
                record('BELL_OPEN');
                router.push({ pathname: '/activity', params: { inboxVisit: beginInboxVisit() } });
              }} />
            {unreadCount > 0 && <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={styles.bellBadge}>
              <Text style={styles.bellBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
            </View>}
          </View>
        </View>
      </View>

      <View style={styles.feedHeader}>
        <Segments options={homeViews} value={view} onChange={(next) => navigation.dispatch(CommonActions.setParams({ view: next }))} />
      </View>

      {showingRounds && (upload.pending || upload.progress?.error) ? <View style={styles.sendStatus}>
        <Notice transient={Boolean(upload.progress?.error)} message={upload.progress?.error || upload.progress?.message || 'Checking delivery…'}
          tone={upload.progress?.error && upload.progress.outcome !== 'unknown' ? 'error' : 'info'}
          action={{ label: 'Open send status', onPress: () => router.push('/new-round') }} />
        {photoProgress && <PhotoProgressBar {...photoProgress} showPercent />}
      </View> : null}
      {showingRounds && !upload.pending && upload.roundId ? (
        <Notice message="Round sent." tone="success" action={{ label: 'View round', onPress: () => {
          if (!upload.roundId) return;
          router.push({ pathname: '/round/[id]', params: { id: upload.roundId } });
          upload.clearResult();
        } }} />
      ) : null}
    </>
  );
  return (
    <Screen tab accent="home">
      <FeedList
        header={header}
        feed={feed}
        view={view}
        searchVisible={showingRounds || searchOpen}
        focusSearch={!showingRounds && searchOpen}
        searchAction={filtersButton}
        afterSearch={showingRounds && draft && !upload.pending && !upload.loading ? (
          <ActionRow icon={draft.publishPending ? 'time-outline' : 'pencil-outline'}
            label={draft.publishPending ? 'Check delivery' : 'Continue draft'}
            detail={draft.publishPending ? 'Delivery unconfirmed' : draft.title.trim() || undefined}
            onPress={() => router.push('/new-round')} />
        ) : undefined}
        filterSummary={summary}
        emptyContent={emptyHome ? <HomeEmpty view={view} noFriends={noFriends} /> : undefined}
        emptyAction={summary ? { label: 'Clear filters', onPress: () => setRoundFilters(defaultRoundFilters) } : undefined}
        emptyTitle={showingRounds ? 'No matching rounds' : 'Nothing to vote on yet'}
        emptyDetail={summary ? 'Try changing your filters.' : undefined}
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

function HomeEmpty({ view, noFriends }: { view: HomeView; noFriends: boolean }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const voting = view === 'active';
  const startRound = () => router.push('/new-round');
  const addFriends = () => router.push({ pathname: '/friends', params: { view: 'add' } });

  let title = 'Start a round';
  let detail = 'Share a photo and ask friends to rate it, like “How’s this outfit?” Their ratings will show up here.';
  if (voting) {
    title = noFriends ? 'Add your first friend' : 'Nothing to vote on yet';
    detail = noFriends
      ? 'A round is a photo with questions to rate, like “How’s this outfit?” Add a friend so you can send rounds to each other.'
      : 'When a friend sends you a round, like “How’s this outfit?”, you can rate it here.';
  } else if (noFriends) {
    title = 'Make a round to get feedback';
    detail = 'Share a photo and ask a question like “How’s this outfit?” Start a draft now and send it after adding a friend.';
  }

  return (
    <Card style={styles.emptyCard}>
      {voting && noFriends ? <Bulletin title={title} fill={colors.goldSurface} inset art={<IconSticker name="person-add-outline" />} /> : <>
        <View style={styles.emptyIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <GalleryIcon name={voting ? 'mail-open-outline' : 'camera-outline'}
            size={26} color={colors.action} />
        </View>
        <Text accessibilityRole="header" style={styles.emptyTitle}>{title}</Text>
      </>}
      <Text style={styles.emptyDetail}>{detail}</Text>
      <View style={styles.emptyActions}>
        {voting ? <Button label="Add friends" variant={noFriends ? 'primary' : 'secondary'} onPress={addFriends} /> : <>
          <Button label={noFriends ? 'Start a draft' : 'New round'} onPress={startRound} />
          {noFriends && <Button label="Add friends" variant="ghost" onPress={addFriends} />}
        </>}
      </View>
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  brand: { ...typography.heading, fontSize: 25, lineHeight: 31, letterSpacing: -1.3, color: colors.ink, fontWeight: '800', flexShrink: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  bell: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 25 },
  bellBadge: { position: 'absolute', top: -4, right: -4, minWidth: 19, minHeight: 19, paddingHorizontal: 4, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.action },
  bellBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.onAction },
  brandRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 2 },
  markTile: { borderRadius: 4, paddingHorizontal: 4, backgroundColor: colors.goldSurface },
  mark: { color: colors.onGold },
  emptyCard: { backgroundColor: colors.paper, borderRadius: radius.surface, padding: spacing.lg, gap: spacing.md },
  emptyIcon: { width: 52, height: 52, borderRadius: radius.surface, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyDetail: { ...typography.body, color: colors.muted },
  emptyActions: { marginTop: spacing.xs },
  sendStatus: { gap: spacing.xs },
  feedHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
}));
