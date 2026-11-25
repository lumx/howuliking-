import { GalleryIcon, type GalleryIconName } from '@/components/gallery-icon';
import { hasCurrentFeedAccess } from '@/feed-pages';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, Text, View, useWindowDimensions } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import { exitScreen } from '@/components/done-button';
import { FeaturedInvitation } from '@/components/featured-invitation';
import { Bulletin, GalleryBack } from '@/components/gallery-art';
import { Button, ErrorState, Divider, IconButton, Notice, Screen, SearchField, SectionHeading } from '@/components/ui';
import { AuthenticatedImage } from '@/media';
import { useSession } from '@/state';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { useHomeFeed, type ActivityView } from '@/use-home-feed';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const inboxTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const inboxDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first rating', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: GalleryIconName }>;

export function ActivityFeedScreen({ view }: { view: 'notifications' | 'submitted' }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { user, sessionId, loading, sessionError, reloadProfile } = useSession();
  const notifications = view === 'notifications';
  const title = notifications ? 'Notifications' : 'Your activity';
  const art = notifications ? 'star' : 'tape';
  const fallback = notifications ? '/(tabs)' : '/(tabs)/profile';
  const redirect = notifications ? '/activity' : '/your-activity';
  if (!loading && !sessionError && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }

  if (user && !loading && !sessionError) {
    return <Screen><ActivityFeed key={sessionId ?? user.id} view={view} /></Screen>;
  }
  return (
    <Screen>
      <View style={styles.activityBar}><GalleryBack onPress={() => exitScreen(router, fallback)} /></View>
      <Bulletin title={title} art={art} />
      {loading ? (
        <View style={styles.sessionLoading}>
          <ActivityIndicator accessible={false} color={colors.action} />
          <Text accessibilityLiveRegion="polite" style={styles.sessionLoadingText}>Loading your account…</Text>
        </View>
      ) : sessionError ? (
        <ErrorState message="Couldn’t open your account."
          action={{ label: 'Try again', onPress: () => void reloadProfile() }} />
      ) : (
        <ErrorState message="Sign in again to continue."
          action={{ label: 'Sign in', onPress: () => router.replace({ pathname: '/(auth)/sign-in', params: { redirect } }) }} />
      )}
    </Screen>
  );
}

function ActivityFeed({ view }: { view: 'notifications' | 'submitted' }) {
  const router = useRouter();
  const styles = useStyles();
  const [searchOpen, setSearchOpen] = useState(false);
  const feed = useHomeFeed(view);
  const notifications = view === 'notifications';
  const showSearch = searchOpen || feed.hasMore || feed.sections.reduce((count, section) => count + section.data.length, 0) > 8;
  return (
    <>
      <View style={styles.activityBar}>
        <GalleryBack onPress={() => exitScreen(router, notifications ? '/(tabs)' : '/(tabs)/profile')} />
        {showSearch && <IconButton label={searchOpen ? 'Close search' : notifications ? 'Search notifications' : 'Search submitted votes'}
          icon={searchOpen ? 'close' : 'search-outline'} onPress={() => {
            if (searchOpen) feed.setSearch('');
            setSearchOpen(!searchOpen);
          }} />}
      </View>
      <FeedList feed={feed} view={view}
        header={<Bulletin title={notifications ? 'Notifications' : 'Your activity'} art={notifications ? 'star' : 'tape'} />}
        searchVisible={searchOpen} focusSearch={searchOpen}
        emptyTitle={notifications ? 'No notifications yet' : 'No submitted votes yet'}
        emptyDetail={notifications ? 'Friend requests, round invites, and updates will appear here.' : undefined}
      />
    </>
  );
}

function notificationSections(feed: ReturnType<typeof useHomeFeed>) {
  const today = new Date().setHours(0, 0, 0, 0);
  const now = performance.now();
  const sections: typeof feed.sections = [];
  for (const item of feed.sections.flatMap(section => section.data)) {
    const title = 'kind' in item && hasCurrentFeedAccess(feed.verified.get(item.id), now)
      ? item.createdAt.getTime() >= today ? 'Today' : 'Earlier'
      : '';
    const current = sections.at(-1);
    if (current?.title === title) current.data.push(item);
    else sections.push({ title, data: [item] });
  }
  return sections;
}

export function FeedList({ feed, view, header, emptyTitle, emptyDetail, emptyAction, searchVisible, focusSearch, searchAction, filterSummary }: {
  feed: ReturnType<typeof useHomeFeed>;
  view: ActivityView | 'rounds';
  header?: ReactNode;
  emptyTitle: string;
  emptyDetail?: string;
  emptyAction?: { label: string; onPress: () => void };
  searchVisible: boolean;
  focusSearch?: boolean;
  searchAction?: ReactNode;
  filterSummary?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);
  const isActivity = view === 'notifications' || view === 'submitted';
  const pageError = isActivity && feed.errorKind === 'more';
  const showHeaderError = feed.error && feed.hasData && !pageError && (!isActivity || feed.sections.length > 0);
  const retry = feed.canRetry && (!isActivity || feed.errorKind !== 'denied')
    ? { label: 'Try again', onPress: feed.retry } : undefined;
  const loadingLabel = view === 'notifications' ? 'Loading notifications' : view === 'submitted' ? 'Loading submitted votes' : 'Loading feed';
  const moreLabel = view === 'notifications' ? 'Load earlier notifications' : view === 'submitted' ? 'Load earlier votes' : 'Load more';
  const featuredId = view === 'active' && !feed.search.trim()
    ? feed.sections.flatMap(section => section.data).find(item => 'kind' in item && item.kind === 'ROUND_INVITE')?.id
    : undefined;
  const [visibleFeaturedId, setVisibleFeaturedId] = useState<string>();
  const visibleIds = useRef(new Set<string>());
  const latest = useRef({ feed, featuredId });
  latest.current = { feed, featuredId };
  useEffect(() => {
    setVisibleFeaturedId(featuredId && visibleIds.current.has(featuredId) ? featuredId : undefined);
  }, [featuredId]);
  const onVisible = useRef(({ viewableItems }: { viewableItems: { item: { id?: string } }[] }) => {
    const ids = viewableItems.flatMap(({ item }) => item?.id ? [item.id] : []);
    const currentFeaturedId = latest.current.featuredId;
    visibleIds.current = new Set(ids);
    setVisibleFeaturedId(currentFeaturedId && visibleIds.current.has(currentFeaturedId) ? currentFeaturedId : undefined);
    latest.current.feed.viewChanged(ids);
  }).current;
  return (
    <View style={styles.feed}>
      <SectionList
        onEndReached={isActivity ? undefined : () => { if (feed.hasMore && !feed.pending && !feed.error) feed.loadMore(); }}
        onViewableItemsChanged={onVisible}
        key={view}
        sections={view === 'notifications' ? notificationSections(feed) : feed.sections}
        keyExtractor={(item) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`}
        ItemSeparatorComponent={isActivity || view === 'active' ? undefined : Divider}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void feed.refresh().finally(() => setRefreshing(false));
        }}
        ListHeaderComponent={<>
          {header}
          {searchVisible && <SearchField label={view === 'notifications' ? 'Search notifications' : view === 'submitted' ? 'Search submitted votes' : 'Search rounds'}
            value={feed.search} onChangeText={feed.setSearch} autoFocus={focusSearch} action={searchAction} />}
          {filterSummary ? <Text style={styles.summary}>{filterSummary}</Text> : null}
          {showHeaderError && feed.error ? <Notice message={feed.error}
            tone={isActivity && feed.errorKind === 'refresh' ? 'info' : 'error'} action={retry} /> : null}
        </>}
        ListEmptyComponent={!feed.ready ? (
          <ActivityIndicator accessibilityLabel={loadingLabel} style={styles.spinner} color={colors.action} />
        ) : feed.error && !pageError && !showHeaderError ? (
          <ErrorState message={feed.error} action={retry} />
        ) : view === 'active' && !feed.search.trim() ? (
          <View style={styles.caughtUp}>
            <Text style={styles.caption}>{emptyTitle}. {emptyDetail}</Text>
            {emptyAction && <Button {...emptyAction} variant="secondary" />}
          </View>
        ) : (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <GalleryIcon name={feed.search.trim() ? 'search-outline' : view === 'active' ? 'mail-open-outline'
                : view === 'notifications' ? 'notifications-outline' : 'star-outline'} size={28} color={colors.onGold} />
            </View>
            <Text style={styles.emptyTitle}>{feed.search.trim() ? 'No matching results.' : emptyTitle}</Text>
            {emptyDetail && !feed.search.trim() ? <Text style={styles.emptyDetail}>{emptyDetail}</Text> : null}
            {emptyAction && !feed.search.trim() ? <Button {...emptyAction} variant="secondary" /> : null}
          </View>
        )}
        ListFooterComponent={pageError && feed.error ? (
          <View style={styles.pageFooter}>
            <Text accessibilityLiveRegion="polite" style={styles.pageError}>{feed.error}</Text>
            {retry && <Button {...retry} variant="secondary" disabled={feed.pending} />}
          </View>
        ) : feed.hasMore ? (
          <View style={isActivity ? styles.pageFooter : undefined}>
            <Button label={moreLabel} variant="secondary" disabled={feed.pending} onPress={feed.loadMore} />
          </View>
        ) : undefined}
        renderSectionHeader={({ section }) => section.title && section.data.some(item => hasCurrentFeedAccess(feed.verified.get(item.id)))
          ? view === 'notifications' ? <Text accessibilityRole="header" style={styles.dayHeading}>{section.title}</Text>
            : <SectionHeading title={section.title} /> : null}
        renderItem={({ item, section }) => {
          if (!hasCurrentFeedAccess(feed.verified.get(item.id))) {
            return <View style={styles.pendingRow}><Text style={styles.caption}>Checking access…</Text></View>;
          }
          if (!('kind' in item)) return <RoundRow round={item} sessionId={feed.sessionId} onChangeVisibility={() => feed.changeVisibility(item)} />;
          if (item.id === featuredId) {
            return <FeaturedInvitation item={item} sessionId={feed.sessionId} showPhoto={item.id === visibleFeaturedId} />;
          }
          const when = view === 'notifications'
            ? (section.title === 'Today' ? inboxTime : inboxDate).format(item.createdAt) : undefined;
          return view === 'rounds' ? null : <ActivityRow item={item} view={view} sessionId={feed.sessionId} when={when} />;
        }}
      />
    </View>
  );
}

function ActivityRow({ item, view, sessionId, when }: { item: ActivityItem; view: ActivityView; sessionId?: string; when?: string }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const lines = fontScale <= 1 ? 1 : undefined;
  const { label, icon } = activityLabels[item.kind];
  const friend = item.kind === 'FRIEND_REQUEST' || item.kind === 'FRIEND_ACCEPTED';
  const title = friend && view === 'notifications' ? label : item.label || label;
  const host = item.roundHostName ? `Hosted by ${item.roundHostName}` : undefined;
  const timestamp = view === 'submitted' && item.submittedAt ? item.submittedAt : item.createdAt;
  const person = friend ? item.label : item.roundHostName;
  const initials = person?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
  const active = view === 'active';
  let detail: string;
  if (active) detail = host ? `${host} · Vote now` : 'Vote now';
  else if (item.submittedAt || view === 'submitted') detail = person ? `${person} · Your ratings saved` : 'Your ratings saved';
  else if (item.kind === 'ROUND_INVITE' && !item.pending) detail = 'Voting ended';
  else if (item.kind === 'ROUND_INVITE' && person) detail = `${person} invited you to vote`;
  else if (item.kind === 'FRIEND_REQUEST' && person && item.pending) detail = `${person} wants to be friends`;
  else if (item.kind === 'FRIEND_ACCEPTED' && person) detail = `${person} accepted your friend request`;
  else detail = (friend ? person : label) || dateTime.format(timestamp);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${detail}, ${dateTime.format(timestamp)}`}
      style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}
      onPress={() => {
        if (item.kind === 'FRIEND_REQUEST') router.push({ pathname: '/friends', params: { view: 'requests', requestId: item.entityId } });
        else if (friend) router.push('/friends');
        else router.push({ pathname: '/round/[id]', params: { id: item.entityId } });
      }}
    >
      {!active && <View style={styles.eventAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {initials ? <Text maxFontSizeMultiplier={1.2} style={styles.eventInitials}>{initials}</Text>
          : <GalleryIcon name={icon} size={17} color={colors.onGold} />}
      </View>}
      <View style={styles.copy}>
        <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventTitle}>{title}</Text>
        <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventDetail}>{detail}</Text>
        {when && <Text style={styles.eventDetail}>{when}</Text>}
      </View>
      {active && <Thumbnail assetId={item.roundAssetId ?? undefined} sessionId={sessionId} icon={icon} />}
      <GalleryIcon name="chevron-forward" size={15} color={colors.muted} />
    </Pressable>
  );
}

function RoundRow({ round, sessionId, onChangeVisibility }: {
  round: RoundCard; sessionId?: string; onChangeVisibility: () => Promise<void>;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const lines = fontScale <= 1 ? 1 : undefined;
  const label = round.hidden ? 'Unhide' : 'Hide';
  const average = round.average == null ? 'No ratings yet' : `Average ${round.average.toFixed(1)} / 5`;
  const status = round.hidden ? 'Hidden' : round.status === 'OPEN' ? 'Open' : 'Closed';

  return (
    <Swipeable
      leftThreshold={40}
      renderLeftActions={(_, __, methods) => (
        <Pressable
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onPress={() => { methods.close(); void onChangeVisibility(); }}
          style={styles.swipe}
        >
          <GalleryIcon name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.action} />
          <Text style={styles.action}>{label}</Text>
        </Pressable>
      )}
    >
      <View style={styles.roundForeground}>
        <Pressable
          style={({ pressed }) => [styles.row, styles.roundLink, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`${round.title}, ${status}, ${average}, ${round.votedCount} of ${round.invitedCount} voted`}
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        >
          <View style={styles.copy}>
            <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.title}>{round.title}</Text>
            <Text numberOfLines={lines} style={styles.caption}>
              <Text style={styles.count}>{round.votedCount}</Text>
              {' of '}
              <Text style={styles.count}>{round.invitedCount}</Text>
              {' voted'}
            </Text>
            <View style={styles.badges}>
              <Text style={[styles.badge, !round.hidden && round.status === 'OPEN' && styles.open]}>{status}</Text>
              {round.average != null && <Text style={styles.average}>{average}</Text>}
            </View>
          </View>
          <Thumbnail assetId={round.assetId} sessionId={sessionId} icon="image-outline" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${round.title} options`}
          style={styles.menu}
          onPress={() => Alert.alert(round.title, undefined, [
            { text: 'Cancel', style: 'cancel' }, { text: label, onPress: () => { void onChangeVisibility(); } },
          ])}
        >
          <GalleryIcon name="ellipsis-horizontal" size={20} color={colors.muted} />
        </Pressable>
      </View>
    </Swipeable>
  );
}

function Thumbnail({ assetId, sessionId, icon }: {
  assetId?: string; sessionId?: string; icon: GalleryIconName;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.thumbnailSlot} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={styles.thumbnail}>
        <GalleryIcon name={icon} size={18} color={colors.muted} />
        {assetId && sessionId ? (
          <AuthenticatedImage
            accessible={false}
            style={styles.photo}
            assetId={assetId}
            sessionId={sessionId}
            variant="THUMBNAIL"
          />
        ) : null}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  feed: { flex: 1 },
  pendingRow: { minHeight: 64, justifyContent: 'center' },
  list: { flexGrow: 1, paddingBottom: spacing.md },
  summary: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  spinner: { marginTop: spacing.xl },
  activityBar: { minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  dayHeading: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.xs },
  pageFooter: { marginTop: 14 },
  pageError: { ...typography.caption, color: colors.danger, fontWeight: '600' },
  sessionLoading: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
  sessionLoadingText: { ...typography.body, color: colors.muted },
  caughtUp: { borderRadius: radius.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, padding: 12 },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg, backgroundColor: colors.paper, borderRadius: radius.surface },
  emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSurface, borderRadius: 28, marginBottom: spacing.xs },
  emptyDetail: { ...typography.body, color: colors.muted, textAlign: 'center' },
  emptyTitle: { ...typography.item, color: colors.ink, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, gap: spacing.md },
  eventRow: { flexDirection: 'row', alignItems: 'center', minHeight: 68, paddingVertical: spacing.sm, gap: 10,
    borderBottomWidth: 1, borderBottomColor: colors.line },
  eventAvatar: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: '#262333',
    backgroundColor: '#D7BDF7', alignItems: 'center', justifyContent: 'center' },
  eventInitials: { fontSize: 15, color: '#211D31', fontWeight: '800' },
  eventTitle: { fontSize: 16, lineHeight: 21, fontWeight: '700', letterSpacing: -0.45, color: colors.ink },
  eventDetail: { fontSize: 13, lineHeight: 18, color: colors.muted },
  roundForeground: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvas },
  roundLink: { flex: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  badge: { ...typography.caption, fontWeight: '600', color: colors.muted, backgroundColor: colors.inset,
    overflow: 'hidden', borderRadius: radius.control, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  open: { color: colors.action, backgroundColor: colors.actionSoft },
  average: { ...typography.caption, color: colors.brandGold, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pressed: { backgroundColor: colors.actionSoft },
  copy: { flex: 1, gap: 2 },
  title: { ...typography.item, color: colors.ink },
  caption: { ...typography.caption, color: colors.muted },
  count: { color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { ...typography.caption, color: colors.action, fontWeight: '600' },
  thumbnailSlot: { width: 48, alignSelf: 'stretch', justifyContent: 'center', alignItems: 'flex-end' },
  thumbnail: {
    height: '100%', maxHeight: 48, aspectRatio: 1, borderRadius: radius.control, backgroundColor: colors.inset, overflow: 'hidden',
    justifyContent: 'center', alignItems: 'center',
  },
  photo: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  menu: {
    width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
  },
  swipe: { width: 84, gap: 4, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs, backgroundColor: colors.actionSoft },
}));
