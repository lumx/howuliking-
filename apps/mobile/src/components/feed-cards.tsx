import { privateViewTiming } from '@/client-policy';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, Text, View, useWindowDimensions } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import { DoneButton } from '@/components/done-button';
import { FeaturedInvitation } from '@/components/featured-invitation';
import { Button, ErrorState, Divider, Header, Notice, Screen, SearchField, SectionHeading } from '@/components/ui';
import { AuthenticatedImage } from '@/media';
import { useSession } from '@/state';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { useHomeFeed, type ActivityView } from '@/use-home-feed';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first rating', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: ComponentProps<typeof Ionicons>['name'] }>;

export function ActivityFeedScreen({ view }: { view: 'notifications' | 'submitted' }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { user, sessionId, loading, sessionError, reloadProfile } = useSession();
  const notifications = view === 'notifications';
  const title = notifications ? 'Notifications' : 'Your activity';
  const redirect = notifications ? '/activity' : '/your-activity';
  if (!loading && !sessionError && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }

  return (
    <Screen>
      <Header title={title} right={<DoneButton fallback={notifications ? '/(tabs)' : '/(tabs)/profile'} />} />
      {loading ? (
        <View style={styles.sessionLoading}>
          <ActivityIndicator accessible={false} color={colors.action} />
          <Text accessibilityLiveRegion="polite" style={styles.sessionLoadingText}>Loading your account…</Text>
        </View>
      ) : sessionError ? (
        <ErrorState message="Couldn’t open your account."
          action={{ label: 'Try again', onPress: () => void reloadProfile() }} />
      ) : !user ? (
        <ErrorState message="Sign in again to continue."
          action={{ label: 'Sign in', onPress: () => router.replace({ pathname: '/(auth)/sign-in', params: { redirect } }) }} />
      ) : <ActivityFeed key={sessionId ?? user.id} view={view} />}
    </Screen>
  );
}

function ActivityFeed({ view }: { view: 'notifications' | 'submitted' }) {
  const notifications = view === 'notifications';
  return (
    <FeedList
      feed={useHomeFeed(view)}
      view={view}
      emptyTitle={notifications ? 'No notifications yet' : 'No submitted votes yet'}
      emptyDetail={notifications ? 'Friend requests, round invites, and updates will appear here.' : undefined}
    />
  );
}

export function FeedList({ feed, view, header, emptyTitle, emptyDetail, emptyAction, searchAction, filterSummary }: {
  feed: ReturnType<typeof useHomeFeed>;
  view: ActivityView | 'rounds';
  header?: ReactNode;
  emptyTitle: string;
  emptyDetail?: string;
  emptyAction?: { label: string; onPress: () => void };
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
        sections={feed.sections}
        keyExtractor={(item) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`}
        ItemSeparatorComponent={Divider}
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
          <SearchField label={view === 'notifications' ? 'Search notifications' : view === 'submitted' ? 'Search submitted votes' : 'Search rounds'}
            value={feed.search} onChangeText={feed.setSearch} action={searchAction} />
          {filterSummary ? <Text style={styles.summary}>{filterSummary}</Text> : null}
          {showHeaderError && feed.error ? <Notice message={feed.error} tone="error" action={retry} /> : null}
        </>}
        ListEmptyComponent={!feed.ready ? (
          <ActivityIndicator accessibilityLabel={loadingLabel} style={styles.spinner} color={colors.action} />
        ) : feed.error && !pageError && !showHeaderError ? (
          <ErrorState message={feed.error} action={retry} />
        ) : (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons accessible={false} name={feed.search.trim() ? 'search-outline' : view === 'active' ? 'mail-open-outline'
                : view === 'notifications' ? 'notifications-outline' : 'star-outline'} size={28} color={colors.onGold} />
            </View>
            <Text style={styles.emptyTitle}>{feed.search.trim() ? 'No matching results.' : emptyTitle}</Text>
            {emptyDetail && !feed.search.trim() ? <Text style={styles.emptyDetail}>{emptyDetail}</Text> : null}
            {emptyAction && !feed.search.trim() ? <Button {...emptyAction} variant="secondary" /> : null}
          </View>
        )}
        ListFooterComponent={pageError && feed.error ? (
          <Notice message={feed.error} tone="error" action={retry} />
        ) : feed.hasMore ? (
          <Button label={moreLabel} variant="secondary" disabled={feed.pending} onPress={feed.loadMore} />
        ) : undefined}
        renderSectionHeader={({ section }) => section.title
          ? <SectionHeading title={section.title} /> : null}
        renderItem={({ item }) => {
          if (performance.now() - (feed.verified.get(item.id) ?? 0) >= privateViewTiming.maxAgeMs) {
            return <View style={styles.pendingRow}><Text style={styles.caption}>Checking access…</Text></View>;
          }
          if (!('kind' in item)) return <RoundRow round={item} sessionId={feed.sessionId} onChangeVisibility={() => feed.changeVisibility(item)} />;
          if (item.id === featuredId) {
            return <FeaturedInvitation item={item} sessionId={feed.sessionId} showPhoto={item.id === visibleFeaturedId} />;
          }
          return view === 'rounds' ? null : <ActivityRow item={item} view={view} sessionId={feed.sessionId} />;
        }}
      />
    </View>
  );
}

function ActivityRow({ item, view, sessionId }: { item: ActivityItem; view: ActivityView; sessionId?: string }) {
  const router = useRouter();
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  const lines = fontScale <= 1 ? 1 : undefined;
  const { label, icon } = activityLabels[item.kind];
  const friend = item.kind === 'FRIEND_REQUEST' || item.kind === 'FRIEND_ACCEPTED';
  const title = item.label || label;
  const host = item.roundHostName ? `Hosted by ${item.roundHostName}` : undefined;
  const timestamp = view === 'submitted' && item.submittedAt ? item.submittedAt : item.createdAt;
  const detail = view === 'notifications'
    ? [item.label ? label : undefined, dateTime.format(timestamp)]
    : [host, view === 'submitted' ? `Voted ${dateTime.format(timestamp)}` : 'Vote now'];
  const [description, suffix] = detail;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, ...detail].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={() => {
        if (friend) router.push({ pathname: '/friends', params: { view: item.kind === 'FRIEND_REQUEST' ? 'requests' : 'friends' } });
        else router.push({ pathname: '/round/[id]', params: { id: item.entityId } });
      }}
    >
      <View style={styles.copy}>
        <Text numberOfLines={lines === 1 ? 2 : undefined} style={view === 'active' ? styles.invitationTitle : styles.title}>{title}</Text>
        {view !== 'notifications' && host ? <Text numberOfLines={lines} style={styles.caption}>
          Hosted by <Text style={styles.emphasis}>{item.roundHostName}</Text>
        </Text> : null}
        <Text numberOfLines={lines} style={view === 'active' ? styles.action : styles.caption}>
          {view === 'notifications' && description ? `${description} · ` : ''}{suffix}
        </Text>
      </View>
      <Thumbnail assetId={item.roundAssetId ?? undefined} sessionId={sessionId} icon={icon} />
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
  const average = round.average == null ? 'No ratings yet' : `★ ${round.average.toFixed(1)}`;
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
          <Ionicons accessible={false} name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.action} />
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
          <Ionicons accessible={false} name="ellipsis-horizontal" size={20} color={colors.muted} />
        </Pressable>
      </View>
    </Swipeable>
  );
}

function Thumbnail({ assetId, sessionId, icon }: {
  assetId?: string; sessionId?: string; icon: ComponentProps<typeof Ionicons>['name'];
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.thumbnailSlot} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={styles.thumbnail}>
        <Ionicons accessible={false} name={icon} size={18} color={colors.muted} />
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
  sessionLoading: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
  sessionLoadingText: { ...typography.body, color: colors.muted },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg, backgroundColor: colors.paper, borderRadius: radius.surface },
  emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSurface, borderRadius: 28, marginBottom: spacing.xs },
  emptyDetail: { ...typography.body, color: colors.muted, textAlign: 'center' },
  emptyTitle: { ...typography.item, color: colors.ink, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, gap: spacing.md },
  roundForeground: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvas },
  roundLink: { flex: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  badge: { ...typography.caption, fontWeight: '600', color: colors.muted, backgroundColor: colors.inset,
    overflow: 'hidden', borderRadius: radius.control, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  open: { color: colors.action, backgroundColor: colors.actionSoft },
  average: { ...typography.caption, color: colors.brandGold, fontWeight: '700', fontVariant: ['tabular-nums'] },
  emphasis: { color: colors.ink, fontWeight: '700' },
  pressed: { backgroundColor: colors.actionSoft },
  copy: { flex: 1, gap: 2 },
  title: { ...typography.item, color: colors.ink },
  invitationTitle: { ...typography.heading, color: colors.ink },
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
