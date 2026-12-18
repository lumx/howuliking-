import { useProductAnalytics } from '@/product-analytics';
import { cloneElement, memo, useCallback, useState, type ComponentProps, type ReactElement } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { FeedList } from '@/features/feed/feed-cards';
import { FeedFilters } from '@/features/feed/feed-filters';
import { defaultHomeFilters, feedViews, homeFilterSummary, type HomeFilters, type HomeView } from '@/home-filters';
import { Bulletin, IconSticker, Wordmark } from '@/design-system/art';
import { ActionRow, Button, Card, GalleryIcon, IconButton, KeyboardLayout, Notice, Screen, Segments } from '@/design-system/ui';
import { roundPhotoProgress, useRoundUpload } from '@/round-upload';
import { PhotoProgressBar } from '@/features/photos/photo-progress-bar';
import { readRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { useSession } from '@/state';
import { termsVersion } from '@/api';
import { useHomeFeed } from '@/use-home-feed';
import { useDirectory } from '@/use-directory';
import { radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';
import { testIds } from '@/test-ids';
import { useActivityRead, useActivityUnreadCount } from '@/activity-read';

const homeViews = [{ key: 'active', label: feedViews.active }, { key: 'rounds', label: feedViews.rounds }] as const;

export default function Home() {
  const { user, sessionId, demoMode } = useSession();
  return <HomeScreen key={JSON.stringify([user?.id, sessionId, demoMode])} accountId={user?.id}
    canReadFriends={demoMode || user?.acceptedTermsVersion === termsVersion} />;
}

function HomeScreen({ accountId, canReadFriends }: { accountId?: string; canReadFriends: boolean }) {
  const { record } = useProductAnalytics();
  const unreadCount = useActivityUnreadCount();
  const { beginInboxVisit } = useActivityRead();
  const bellLabel = unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications';
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const { view: viewParam } = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<HomeView>(viewParam === 'rounds' ? 'rounds' : 'active');
  const [homeFilters, setHomeFilters] = useState(defaultHomeFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filters = homeFilters[view];
  const feed = useHomeFeed(view, filters);
  const upload = useRoundUpload();
  const [draft, setDraft] = useState<RoundDraft>();
  const photoProgress = roundPhotoProgress(upload.progress);
  const showingRounds = view === 'rounds';
  const resumableDraft = showingRounds && !upload.pending && !upload.loading ? draft : undefined;
  const summary = homeFilterSummary(filters);
  const includesAllRounds = filters.view === 'rounds' && filters.includeHidden && filters.status === 'ALL'
    && filters.year === undefined && !feed.search.trim();
  const emptyHome = feed.ready && !feed.error && !feed.sections.length && !feed.hasMore && !feed.search.trim() && !summary;
  const friends = useDirectory('friends', '', emptyHome && canReadFriends);
  const noFriends = emptyHome && canReadFriends && !friends.loading && !friends.error && !friends.items.length && !friends.hasMore;
  const searchFilter = {
    label: summary ? 'Filters applied' : 'Filters', active: Boolean(summary), summary,
    testID: testIds.home.filters, onPress: () => setFiltersOpen(true),
  };
  const applyFilters = (next: HomeFilters) => setHomeFilters(current => ({ ...current, [next.view]: next }));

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
      // The native picker saves an empty draft key before opening so it can recover a photo after relaunch.
      if (active && saved && (saved.publishPending || saved.title.trim() || saved.photoName || saved.assetId
        || (saved.questions.length && !saved.untouchedStarter) || saved.pendingPrompt?.trim() || saved.friendIds.length || saved.groupIds.length
        || saved.closesAt || saved.votingDurationMinutes !== undefined)) setDraft(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, showingRounds, upload.pending, upload.loading]));

  const feedList = (
    <FeedList
      sentRoundId={showingRounds && !upload.pending ? upload.roundId : undefined}
      header={showingRounds ? <>
        {upload.pending || upload.progress?.error ? <View style={styles.sendStatus}>
          <Notice message={upload.progress?.error || upload.progress?.message || 'Checking delivery…'}
            tone={upload.progress?.error && upload.progress.outcome !== 'unknown' ? 'error' : 'info'}
            action={{ label: 'Open send status', onPress: () => router.push('/new-round') }} />
          {photoProgress && <PhotoProgressBar {...photoProgress} showPercent />}
        </View> : null}
        {!upload.pending && upload.roundId ? (
          <View style={styles.sendStatus}>
            <Notice message={feed.demoMode ? 'Demo round saved on this device.' : 'Round sent.'} tone="success"
              action={{ label: 'View round', onPress: () => {
                if (!upload.roundId) return;
                router.push({ pathname: '/round/[id]', params: { id: upload.roundId } });
                upload.clearResult();
              } }} />
          </View>
        ) : null}
      </> : undefined}
      feed={feed}
      view={view}
      searchVisible={!emptyHome}
      searchFilter={searchFilter}
      afterSearch={!emptyHome && resumableDraft ? (
        <ActionRow icon={resumableDraft.publishPending ? 'time-outline' : 'pencil-outline'}
          label={resumableDraft.publishPending ? 'Check delivery' : 'Continue draft'}
          detail={resumableDraft.publishPending ? 'Delivery unconfirmed' : resumableDraft.title.trim() || undefined}
          onPress={() => router.push('/new-round')} />
      ) : undefined}
      emptyContent={emptyHome ? (showingRounds && upload.pending ? <></>
        : <HomeEmpty view={view} noFriends={noFriends} draft={resumableDraft} onShowOther={() => applyFilters(showingRounds
          ? { ...defaultHomeFilters.rounds, includeHidden: true } : { ...defaultHomeFilters.active, status: 'CLOSED' })} />) : undefined}
      emptyAction={includesAllRounds && !resumableDraft && !upload.pending
        ? { label: 'New round', onPress: () => router.push('/new-round') }
        : summary ? { label: 'Clear filters', onPress: () => applyFilters(defaultHomeFilters[view]) } : undefined}
      emptyTitle={includesAllRounds ? 'No hidden rounds' : showingRounds ? 'No matching rounds' : filters.status === 'CLOSED' ? 'No closed invitations'
        : summary ? 'No matching invitations' : 'Nothing to vote on yet'}
      emptyDetail={includesAllRounds ? 'Start a round to invite friends.' : summary ? 'Try changing your filters.' : undefined}
    />
  );
  return (
    <Screen tab accent="home">
      <View style={styles.header}>
        <Wordmark />
        <View style={styles.headerActions}>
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

      <KeyboardLayout>
        <View style={styles.feedPanels}>
          {homeViews.map(({ key }) => <HomeFeedPanel key={`${key}:${feed.accessRevision}`} content={key === view ? feedList : undefined} />)}
        </View>
      </KeyboardLayout>

      {filtersOpen ? (
        <FeedFilters key={view} filters={filters} onClose={() => setFiltersOpen(false)} onApply={(nextFilters) => {
          applyFilters(nextFilters);
          setFiltersOpen(false);
        }} />
      ) : null}
    </Screen>
  );
}

const HomeFeedPanel = memo(function HomeFeedPanel({ content }: { content?: ReactElement<ComponentProps<typeof FeedList>> }) {
  const styles = useStyles();
  const [previous, setPrevious] = useState(content);
  if (content && previous !== content) setPrevious(content);
  const list = content ?? previous;
  if (!list) return null;
  const suspended = !content;
  return (
    <View
      style={[styles.feedPanel, suspended && styles.suspendedFeed]}
      pointerEvents={suspended ? 'none' : 'auto'}
      accessibilityElementsHidden={suspended}
      importantForAccessibility={suspended ? 'no-hide-descendants' : 'auto'}>
      {cloneElement(list, { suspended })}
    </View>
  );
});

function HomeEmpty({ view, noFriends, draft, onShowOther }: { onShowOther: () => void; view: HomeView; noFriends: boolean; draft?: RoundDraft }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const voting = view === 'active';
  const startRound = () => router.push('/new-round');
  const addFriends = () => router.push({ pathname: '/friends', params: { view: 'add' } });

  let title = 'Start a round';
  let detail = 'Share a photo for friends to rate.';
  let roundAction = noFriends ? 'Start a draft' : 'New round';
  if (voting) {
    title = noFriends ? 'Add your first friend' : 'No open invitations';
    detail = noFriends
      ? 'Add a friend to exchange rounds.'
      : 'Rate photos your friends send you.';
  } else if (draft) {
    title = draft.publishPending ? 'Delivery unconfirmed' : 'Your round draft';
    detail = draft.publishPending ? 'Check whether your round was sent.' : draft.title.trim();
    roundAction = draft.publishPending ? 'Check delivery' : 'Continue draft';
  } else if (noFriends) {
    title = 'Start a round';
    detail = 'Add friends when you’re ready to send.';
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
      {detail ? <Text style={styles.emptyDetail}>{detail}</Text> : null}
      <View style={styles.emptyActions}>
        {voting ? <Button label="Add friends" variant={noFriends ? 'primary' : 'secondary'} onPress={addFriends} /> : <>
          <Button label={roundAction} onPress={startRound} />
          {noFriends && !draft?.publishPending && <Button label="Add friends" variant="ghost" onPress={addFriends} />}
        </>}
        <Button label={voting ? 'View closed invitations' : 'Include hidden rounds'} variant="ghost" onPress={onShowOther} />
      </View>
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  bell: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 25 },
  bellBadge: { position: 'absolute', top: -4, right: -4, minWidth: 19, minHeight: 19, paddingHorizontal: 4, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.action },
  bellBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.onAction },
  emptyCard: { backgroundColor: colors.paper, borderRadius: radius.surface, padding: spacing.lg, gap: spacing.md },
  emptyIcon: { width: 52, height: 52, borderRadius: radius.surface, backgroundColor: colors.actionSoft, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyDetail: { ...typography.body, color: colors.muted },
  emptyActions: { marginTop: spacing.xs },
  sendStatus: { gap: spacing.xs, marginBottom: spacing.sm },
  feedPanels: { flex: 1 },
  feedPanel: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  suspendedFeed: { opacity: 0 },
  feedHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
}));
