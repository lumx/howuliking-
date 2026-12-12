import { GalleryIcon, type GalleryIconName } from '@/components/gallery-icon';
import { hasCurrentFeedAccess, showNotificationDot } from '@/feed-pages';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import {
  ActivityIndicator, Image, Pressable, SectionList, StyleSheet, Text, View, useWindowDimensions,
  type ImageSourcePropType, type SectionListProps,
} from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import { exitScreen } from '@/components/done-button';
import { Dialog } from '@/components/dialog';
import { FeaturedInvitation } from '@/components/featured-invitation';
import { averageFormat } from '@/score-format';
import type { DemoRoundCard } from '@/demo-data';
import { demoRoundPhoto } from '@/demo-photos';
import { Button, ErrorState, Divider, IconButton, iconButtonSize, KeyboardLayout, Notice, OptionsButton, Screen, ScreenHeader, SearchField, SearchToggleButton, SectionHeading, type SearchFilter } from '@/components/ui';
import { AuthenticatedImage } from '@/media';
import { formatVotingDeadline, votingTimeLeft } from '@/round-deadline';
import { useSession } from '@/state';
import { listRowInsets, radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { useHomeFeed, type ActivityView, type FeedItem, type FeedSection } from '@/use-home-feed';
import { useActivityRead, useMarkActivityAfterLoad } from '@/activity-read';
import { isNotificationId } from '@/push-open';
import { activityReturnPath } from '@/auth-return';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const inboxTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const inboxDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const eventRowGap = 10;

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first vote', icon: 'star-outline' },
  ALL_VOTES_IN: { label: 'All votes in', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
  MODERATION_DECISION: { label: 'Content removed', icon: 'information-outline' },
  MODERATION_APPEAL_RESULT: { label: 'Moderation appeal reviewed', icon: 'information-outline' },
  DATA_EXPORT_READY: { label: 'Your data download is ready', icon: 'mail-outline' },
  ROUND_APPROVED: { label: 'Round approved', icon: 'checkmark-circle-outline' },
  ROUND_SENT: { label: 'Round sent', icon: 'checkmark-circle-outline' },
  ROUND_REMINDER: { label: 'Reminder to vote', icon: 'mail-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: GalleryIconName }>;

export function ActivityFeedScreen({ view }: { view: 'notifications' | 'submitted' }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { user, sessionId, loading, sessionError, reloadProfile } = useSession();
  const { readNotificationId } = useLocalSearchParams<{ readNotificationId?: string }>();
  const notifications = view === 'notifications';
  const title = notifications ? 'Notifications' : 'Your activity';
  const banner = notifications ? 'alerts' : 'activity';
  const fallback = notifications ? '/(tabs)' : '/(tabs)/profile';
  const redirect = notifications ? activityReturnPath(readNotificationId) : '/your-activity';
  if (!loading && !sessionError && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }

  if (user && !loading && !sessionError) {
    return <Screen accent={banner} mainAccent><ActivityFeed key={sessionId ?? user.id} view={view} /></Screen>;
  }
  return (
    <Screen accent={banner} mainAccent>
      <ScreenHeader mainBanner banner={banner} title={title} back={{ onPress: () => exitScreen(router, fallback) }} />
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
  const [searchOpen, setSearchOpen] = useState(false);
  const notifications = view === 'notifications';
  const { readNotificationId, inboxVisit } = useLocalSearchParams<{ readNotificationId?: string; inboxVisit?: string }>();
  const { revision, claimInboxVisit } = useActivityRead();
  const canClaimInbox = notifications && !readNotificationId && typeof inboxVisit === 'string';
  const claimInboxOpening = useCallback(() => typeof inboxVisit === 'string' ? claimInboxVisit(inboxVisit) : undefined,
    [inboxVisit, claimInboxVisit]);
  const feed = useHomeFeed(view, undefined, canClaimInbox ? claimInboxOpening : undefined);
  const openedNotificationId = notifications && isNotificationId(readNotificationId) ? readNotificationId : undefined;
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (!notifications || lastRevision.current === revision) return;
    lastRevision.current = revision;
    void feed.refresh();
  }, [feed, notifications, revision]);
  return (
    <FeedList feed={feed} view={view} openedNotificationId={openedNotificationId}
      header={<ScreenHeader mainBanner banner={notifications ? 'alerts' : 'activity'} title={notifications ? 'Notifications' : 'Your activity'}
        back={{ onPress: () => exitScreen(router, notifications ? '/(tabs)' : '/(tabs)/profile') }}
        actions={<SearchToggleButton label={notifications ? 'Search notifications' : 'Search submitted votes'} open={searchOpen} onPress={() => {
          if (searchOpen) feed.setSearch('');
          setSearchOpen(!searchOpen);
        }} />} />}
      searchVisible={searchOpen} focusSearch={searchOpen}
      emptyTitle={notifications ? 'No notifications yet' : 'No submitted votes yet'}
      emptyDetail={notifications ? 'Friend requests, round invites, and updates will appear here.' : undefined}
    />
  );
}

function notificationSections(feed: ReturnType<typeof useHomeFeed>) {
  const today = new Date().setHours(0, 0, 0, 0);
  const now = performance.now();
  const sections: typeof feed.sections = [];
  for (const item of feed.sections.flatMap(section => section.data)) {
    const title = 'kind' in item && (feed.demoMode || hasCurrentFeedAccess(feed.verified.get(item.id), now))
      ? item.createdAt.getTime() >= today ? 'Today' : 'Earlier'
      : '';
    const current = sections.at(-1);
    if (current?.title === title) current.data.push(item);
    else sections.push({ title, data: [item] });
  }
  return sections;
}

type FeedCellProps = ComponentProps<NonNullable<SectionListProps<FeedItem, FeedSection>['CellRendererComponent']>>;
type FeedGeometry = {
  suspended: boolean;
  heights: Map<string, number>;
  canView: (id: string) => boolean;
};
const FeedLayout = createContext<FeedGeometry | null>(null);

function FeedCell({ cellKey, children, item, onFocusCapture, onLayout, style }: FeedCellProps) {
  const geometry = useContext(FeedLayout);
  const entry = item as FeedItem | FeedSection | undefined;
  const available = !geometry || (entry && 'id' in entry ? geometry.canView(entry.id)
    : !entry || entry.data.some(row => geometry.canView(row.id)));
  const height = geometry?.heights.get(cellKey);
  // Keep the native viewport's geometry when a private row is unmounted or awaiting verification.
  const reserveHeight = (geometry?.suspended || !available) && height !== undefined;
  return (
    <View
      collapsable={false}
      style={[style, reserveHeight && { height }]}
      onFocusCapture={onFocusCapture}
      onLayout={event => {
        if (geometry && !geometry.suspended && available) geometry.heights.set(cellKey, event.nativeEvent.layout.height);
        onLayout?.(event);
      }}>
      {geometry?.suspended ? null : children}
    </View>
  );
}

function FeedAdornment({ name, children }: { name: string; children: ReactNode }) {
  const geometry = useContext(FeedLayout);
  if (!geometry) return children;
  return <View
    collapsable={false}
    style={geometry.suspended ? { height: geometry.heights.get(name) } : undefined}
    onLayout={event => {
      if (!geometry.suspended) geometry.heights.set(name, event.nativeEvent.layout.height);
    }}>
    {geometry.suspended ? null : children}
  </View>;
}

export function FeedList({ feed, view, header, emptyContent, emptyTitle, emptyDetail, emptyAction, searchVisible, focusSearch, searchFilter, afterSearch, openedNotificationId, suspended = false }: {
  feed: ReturnType<typeof useHomeFeed>;
  view: ActivityView | 'rounds';
  header?: ReactNode;
  emptyContent?: ReactElement;
  emptyTitle: string;
  emptyDetail?: string;
  emptyAction?: { label: string; onPress: () => void };
  searchVisible: boolean;
  focusSearch?: boolean;
  searchFilter?: SearchFilter;
  afterSearch?: ReactNode;
  openedNotificationId?: string;
  suspended?: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);
  const isActivity = view === 'notifications' || view === 'submitted';
  const searching = Boolean(feed.search.trim());
  const emptyStateAction = searching ? { label: 'Clear search', onPress: () => feed.setSearch('') } : emptyAction;
  const pageError = feed.errorKind === 'more';
  const showHeaderError = feed.error && feed.hasData && !pageError && (!isActivity || feed.sections.length > 0);
  const retry = feed.canRetry && (!isActivity || feed.errorKind !== 'denied')
    ? { label: 'Try again', onPress: feed.retry } : undefined;
  const loadingLabel = view === 'notifications' ? 'Loading notifications' : view === 'submitted' ? 'Loading submitted votes' : 'Loading feed';
  const moreLabel = view === 'notifications' ? 'Load earlier notifications' : view === 'submitted' ? 'Load earlier votes' : 'Load more';
  const canView = useCallback((id: string) => feed.demoMode || hasCurrentFeedAccess(feed.verified.get(id)), [feed.demoMode, feed.verified]);
  const sections = view === 'notifications' ? notificationSections(feed) : feed.sections;
  const hasToday = view === 'notifications' && sections.some(section => section.title === 'Today');
  const firstItem = sections[0]?.data[0];
  const featuredId = view === 'active' && !searching && firstItem && 'kind' in firstItem
    && firstItem.kind === 'ROUND_INVITE' && firstItem.pending ? firstItem.id : undefined;
  const activeSeparator = useCallback(({ leadingItem }: { leadingItem?: ActivityItem }) =>
    leadingItem?.id === featuredId ? null : <Divider />, [featuredId]);
  const [visibleIds, setVisibleIds] = useState<Set<string>>(() => new Set());
  const openedRowVisible = Boolean(openedNotificationId && visibleIds.has(openedNotificationId)
    && hasCurrentFeedAccess(feed.verified.get(openedNotificationId)));
  useMarkActivityAfterLoad(openedNotificationId, openedRowVisible);
  const list = useRef<SectionList<FeedItem, FeedSection>>(null);
  const [heights] = useState(() => new Map<string, number>());
  const scope = useRef(feed.scrollKey);
  const searchFocused = useRef(focusSearch);
  const latest = useRef({ suspended, viewChanged: feed.viewChanged });
  useLayoutEffect(() => {
    latest.current = { suspended, viewChanged: feed.viewChanged };
    if (scope.current !== feed.scrollKey) heights.clear();
    if (!isActivity && (scope.current !== feed.scrollKey || (focusSearch && !searchFocused.current))) {
      list.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
    }
    scope.current = feed.scrollKey;
    searchFocused.current = focusSearch;
  }, [feed.scrollKey, feed.viewChanged, focusSearch, heights, isActivity, suspended]);
  const onVisible = useCallback(({ viewableItems }: { viewableItems: { item: { id?: string } }[] }) => {
    if (latest.current.suspended) return;
    const ids = viewableItems.flatMap(({ item }) => item?.id ? [item.id] : []);
    setVisibleIds(previous => previous.size === ids.length && ids.every(id => previous.has(id)) ? previous : new Set(ids));
    latest.current.viewChanged(ids);
  }, []);
  const footer = pageError && feed.error ? (
    <View style={styles.pageFooter}>
      <Notice message={feed.error} action={retry && { ...retry, disabled: feed.pending }} />
    </View>
  ) : feed.hasMore ? (
    <View style={styles.pageFooter}>
      <Button label={moreLabel} variant="secondary" disabled={feed.pending} onPress={feed.loadMore} />
    </View>
  ) : undefined;
  const content = (
      <SectionList<FeedItem, FeedSection>
        ref={list}
        CellRendererComponent={isActivity ? undefined : FeedCell}
        onEndReached={isActivity || suspended ? undefined : () => {
          if (feed.hasMore && !feed.pending && !feed.error) feed.loadMore();
        }}
        onViewableItemsChanged={onVisible}
        key={view}
        sections={sections}
        keyExtractor={(item) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`}
        ItemSeparatorComponent={view === 'active' ? activeSeparator : Divider}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={() => {
          if (suspended) return;
          setRefreshing(true);
          void feed.refresh().finally(() => setRefreshing(false));
        }}
        ListHeaderComponent={<FeedAdornment name="header">
          {header}
          {searchVisible && <SearchField label={view === 'notifications' ? 'Search notifications' : view === 'submitted' ? 'Search submitted votes'
            : view === 'active' ? 'Search invitations' : 'Search rounds'}
            value={feed.search} onChangeText={feed.setSearch} autoFocus={focusSearch} filter={searchFilter} />}
          {afterSearch ? <View style={styles.afterSearch}>{afterSearch}</View> : null}
          {showHeaderError && feed.error ? <Notice transient message={feed.error}
            tone={isActivity && feed.errorKind === 'refresh' ? 'info' : 'error'} action={retry} /> : null}
        </FeedAdornment>}
        ListEmptyComponent={suspended ? undefined : !feed.ready ? (
          <ActivityIndicator accessibilityLabel={loadingLabel} style={styles.spinner} color={colors.action} />
        ) : feed.error ? (
          pageError || showHeaderError ? undefined : <ErrorState message={feed.error} action={retry} />
        ) : emptyContent && !searching ? emptyContent : (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <GalleryIcon name={searching ? 'search-outline' : view === 'active' ? 'mail-open-outline'
                : view === 'notifications' ? 'notifications-outline' : 'star-outline'} size={28} color={colors.onGold} />
            </View>
            <Text style={styles.emptyTitle}>{searching ? 'No matching results.' : emptyTitle}</Text>
            {emptyDetail && !searching ? <Text style={styles.emptyDetail}>{emptyDetail}</Text> : null}
            {emptyStateAction ? <Button {...emptyStateAction} variant="secondary" /> : null}
            {searching && emptyAction ? <Button {...emptyAction} variant="ghost" /> : null}
          </View>
        )}
        ListFooterComponent={isActivity ? footer : <FeedAdornment name="footer">{footer}</FeedAdornment>}
        renderSectionHeader={({ section }) => {
          if (suspended || !section.data.some(item => canView(item.id))) return null;
          if (view === 'notifications' && section.title) {
            return <View style={styles.daySection}>
              {hasToday && section.title === 'Earlier' && <Divider />}
              <Text accessibilityRole="header" style={styles.dayHeading}>{section.title}</Text>
            </View>;
          }
          if (view === 'rounds' && section.title) return <SectionHeading title={section.title} divided />;
          return view === 'rounds' || (view === 'active' && !featuredId) ? <Divider /> : null;
        }}
        renderItem={({ item, section }) => {
          if (suspended) return null;
          if (!canView(item.id)) {
            return <View style={styles.pendingRow}><Text style={styles.caption}>Checking access…</Text></View>;
          }
          const demoPhoto = feed.demoMode ? demoRoundPhoto('kind' in item ? item.roundAssetId ?? undefined : item.assetId, true) : undefined;
          if (!('kind' in item)) return <RoundRow round={item} sessionId={feed.sessionId} demoPhoto={demoPhoto}
            updatePending={Boolean(feed.visibility && !feed.visibility.error)}
            updateError={feed.visibility?.id === item.id ? feed.visibility.error : undefined}
            onChangeVisibility={() => feed.changeVisibility(item)} />;
          if (item.id === featuredId) {
            return <FeaturedInvitation item={item} sessionId={feed.sessionId} demoPhoto={demoPhoto} showPhoto={visibleIds.has(item.id)} />;
          }
          const when = view === 'notifications'
            ? (section.title === 'Today' ? inboxTime : inboxDate).format(item.createdAt) : undefined;
          return view === 'rounds' ? null : <ActivityRow item={item} view={view} sessionId={feed.sessionId}
            when={when} markedReadAt={feed.markedReadAt} demoPhoto={demoPhoto} />;
        }}
      />
  );
  return isActivity ? <KeyboardLayout>{content}</KeyboardLayout>
    : <FeedLayout.Provider value={{ suspended, heights, canView }}>{content}</FeedLayout.Provider>;
}

function ActivityRow({ item, view, sessionId, when, markedReadAt, demoPhoto }: {
  item: ActivityItem; view: ActivityView; sessionId?: string; when?: string; markedReadAt?: string; demoPhoto?: ImageSourcePropType;
}) {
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
  const inbox = view === 'notifications';
  const unread = inbox && item.unread === true;
  const showDot = inbox && showNotificationDot(item, markedReadAt);
  const { markRead, readStatuses } = useActivityRead();
  const readStatus = unread ? readStatuses?.[item.id] : undefined;
  const readMessage = readStatus === 'pending' ? 'Marking as read…' : readStatus === 'failed' ? 'Couldn’t mark as read.' : undefined;
  const readNotificationId = unread ? item.id : undefined;
  let detail: string;
  if (active) detail = [host, !item.pending ? 'Voting ended'
    : item.roundClosesAt ? `Closes ${formatVotingDeadline(item.roundClosesAt)}` : 'Vote now'].filter(Boolean).join(' · ');
  else if (item.submittedAt || view === 'submitted') detail = person ? `${person} · Your ratings saved` : 'Your ratings saved';
  else if (item.kind === 'ROUND_INVITE' && !item.pending) detail = 'Voting ended';
  else if (item.kind === 'ROUND_REMINDER' && person) detail = `You still have time to vote on ${person}’s round`;
  else if (item.kind === 'ROUND_INVITE' && person) detail = `${person} invited you to vote`;
  else if (item.kind === 'FRIEND_REQUEST' && person && item.pending) detail = `${person} wants to be friends`;
  else if (item.kind === 'FRIEND_ACCEPTED' && person) detail = `${person} accepted your friend request`;
  else if (item.kind === 'MODERATION_DECISION') detail = 'View the reason and appeal options';
  else if (item.kind === 'MODERATION_APPEAL_RESULT') detail = 'View the reviewer’s decision';
  else if (item.kind === 'DATA_EXPORT_READY') detail = 'View download status and link options';
  else detail = (friend ? person : label) || dateTime.format(timestamp);

  return (
    <View style={styles.eventContainer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${unread ? 'Unread, ' : showDot ? 'New, ' : ''}${title}, ${detail}, ${dateTime.format(timestamp)}${readMessage ? `, ${readMessage}` : ''}`}
        style={({ pressed }) => [styles.eventRow, unread && styles.eventRowWithAction, pressed && styles.pressed]}
        onPress={() => {
          if (item.kind === 'FRIEND_REQUEST') router.push({ pathname: '/friends', params: {
            view: 'requests', requestId: item.entityId, readNotificationId,
          } });
          else if (friend) router.push({ pathname: '/friends', params: { readNotificationId } });
          else if (item.kind === 'MODERATION_DECISION' || item.kind === 'MODERATION_APPEAL_RESULT') {
            router.push({ pathname: '/moderation-decisions', params: { id: item.entityId, readNotificationId } });
          }
          else if (item.kind === 'DATA_EXPORT_READY') {
            if (readNotificationId) markRead(readNotificationId);
            router.push({ pathname: '/data-download', params: { request: item.entityId } });
          }
          else router.push({ pathname: '/round/[id]', params: { id: item.entityId, readNotificationId,
            ...(inbox && { source: 'notification' }) } });
        }}
      >
        {!active && <View style={styles.eventAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {initials ? <Text maxFontSizeMultiplier={1.2} style={styles.eventInitials}>{initials}</Text>
            : <GalleryIcon name={icon} size={17} color={colors.onGold} />}
        </View>}
        <View style={styles.copy}>
          <View style={styles.eventHeading}>
            <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventTitle}>{title}</Text>
            {inbox && <View style={[styles.unreadDot, showDot && styles.visibleDot]} />}
          </View>
          {active && item.pending && !item.roundClosesAt ? <>
            {host && <Text style={styles.eventDetail}>{host}</Text>}
            <Text style={styles.vote}>Vote now</Text>
          </> : <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventDetail}>{detail}</Text>}
          {view === 'submitted' && item.submittedAt && <Text style={styles.eventDetail}>{inboxDate.format(item.submittedAt)}</Text>}
          {when && <Text style={styles.eventDetail}>{when}</Text>}
          {readMessage && <Text accessibilityLiveRegion="polite" style={styles.eventDetail}>{readMessage}</Text>}
        </View>
        {active ? <Thumbnail assetId={item.roundAssetId ?? undefined} sessionId={sessionId} icon={icon} demoPhoto={demoPhoto} />
          : !unread && <View pointerEvents="none" style={inbox && styles.eventIndicator}>
            <GalleryIcon name="chevron-forward" size={15} color={colors.muted} />
          </View>}
      </Pressable>
      {unread && <View style={styles.eventAction}>
        <IconButton label={readStatus === 'pending' ? `Marking ${title} as read`
          : readStatus === 'failed' ? `Retry marking ${title} as read` : `Mark ${title} as read`}
          icon={readStatus === 'pending' ? 'time-outline' : 'checkmark'} disabled={readStatus === 'pending'} onPress={() => markRead(item.id)} />
      </View>}
    </View>
  );
}

function RoundRow({ round, sessionId, onChangeVisibility, updatePending, updateError, demoPhoto }: {
  round: RoundCard | DemoRoundCard; sessionId?: string; onChangeVisibility: () => Promise<void>;
  updatePending: boolean; updateError?: string; demoPhoto?: ImageSourcePropType;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const [showOptions, setShowOptions] = useState(false);
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => () => setShowOptions(false), []));
  const closesAt = round.closesAt?.getTime();
  const open = round.status === 'OPEN';
  useFocusEffect(useCallback(() => {
    if (!open || closesAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      const remaining = closesAt - current;
      if (remaining > 0) {
        const nextChange = remaining < 60_000 ? remaining : remaining % 60_000 + 1;
        timer = setTimeout(tick, nextChange);
      }
    };
    tick();
    return () => clearTimeout(timer);
  }, [open, closesAt]));
  const stillOpen = open && (closesAt === undefined || closesAt > now);
  const timeLeft = stillOpen && round.closesAt ? votingTimeLeft(round.closesAt, now) : undefined;
  const participation = `${round.votedCount} of ${round.invitedCount} voted`;
  const label = round.hidden ? 'Unhide' : 'Hide';
  const average = round.average == null ? 'No ratings yet' : `Average ${averageFormat.format(round.average)} / 5`;
  const status = round.hidden ? 'Hidden' : stillOpen ? 'Open' : 'Closed';

  const confirmLabel = `${label} round`;
  const confirmation = round.hidden ? `“${round.title}” will appear in My rounds again.`
    : `“${round.title}” will be hidden from My rounds. You can find it again with Include hidden.${stillOpen ? ' Friends can still vote.' : ''}`;

  return (<>
    <Swipeable
      leftThreshold={40}
      renderLeftActions={(_, __, methods) => (
        <Pressable
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          disabled={updatePending}
          onPress={() => { methods.close(); void onChangeVisibility(); }}
          style={styles.swipe}
        >
          <GalleryIcon name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.action} />
          <Text style={styles.action}>{label}</Text>
        </Pressable>
      )}
    >
      <View style={styles.roundForeground}>
        {/* The photo and status share the row’s tap target. The menu is a separate control above it. */}
        <Pressable
          style={({ pressed }) => [styles.roundLink, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={[round.title, status, participation, timeLeft?.spoken, average].filter(Boolean).join(', ')}
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        />
        <View style={styles.copy} pointerEvents="none"
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.roundHeading}>
            <Text numberOfLines={fontScale <= 1 ? 2 : undefined} style={styles.title}>{round.title}</Text>
            <Text style={[styles.badge, !round.hidden && stillOpen && styles.open]}>{status}</Text>
          </View>
          <Text style={styles.caption}>
            <Text style={styles.count}>{round.votedCount}</Text>
            {' of '}
            <Text style={styles.count}>{round.invitedCount}</Text>
            {' voted'}
            {timeLeft && ` · ${timeLeft.text}`}
          </Text>
          <Text style={styles.average}>{average}</Text>
        </View>
        <OptionsButton label={`Options for ${round.title}`} disabled={updatePending} onPress={() => setShowOptions(true)} />
        <Thumbnail assetId={round.assetId} sessionId={sessionId} icon="image-outline" demoPhoto={demoPhoto} />
      </View>
    </Swipeable>
    {updateError ? <Notice message={updateError} action={updatePending ? undefined : {
      label: `Retry ${label.toLowerCase()}`, onPress: () => { void onChangeVisibility(); },
    }} /> : null}
    {showOptions && <Dialog title={`${confirmLabel}?`} message={confirmation} onClose={() => setShowOptions(false)}>
      <Button label={confirmLabel} disabled={updatePending} onPress={() => {
        setShowOptions(false);
        void onChangeVisibility();
      }} />
    </Dialog>}
  </>);
}

function Thumbnail({ assetId, sessionId, icon, demoPhoto }: {
  assetId?: string; sessionId?: string; icon: GalleryIconName; demoPhoto?: ImageSourcePropType;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.thumbnail} pointerEvents="none"
      accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <GalleryIcon name={icon} size={18} color={colors.muted} />
      {demoPhoto ? <Image source={demoPhoto} style={styles.photo} accessible={false} /> : assetId && sessionId ? (
        <AuthenticatedImage
          accessible={false}
          style={styles.photo}
          assetId={assetId}
          sessionId={sessionId}
          variant="THUMBNAIL"
        />
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  pendingRow: { minHeight: 64, justifyContent: 'center' },
  list: { flexGrow: 1, paddingBottom: spacing.md },
  afterSearch: { marginBottom: spacing.sm },
  spinner: { marginTop: spacing.xl },
  daySection: { gap: spacing.sm },
  dayHeading: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.xs },
  pageFooter: { marginTop: spacing.md },
  sessionLoading: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
  sessionLoadingText: { ...typography.body, color: colors.muted },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg, backgroundColor: colors.paper, borderRadius: radius.surface },
  emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSurface, borderRadius: 28, marginBottom: spacing.xs },
  emptyDetail: { ...typography.body, color: colors.muted, textAlign: 'center' },
  emptyTitle: { ...typography.item, color: colors.ink, fontWeight: '600', textAlign: 'center' },
  eventContainer: { flexDirection: 'row', alignItems: 'center' },
  eventRow: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 68, paddingVertical: spacing.sm, ...listRowInsets, gap: eventRowGap },
  eventRowWithAction: { paddingEnd: eventRowGap },
  eventIndicator: { width: iconButtonSize, alignItems: 'center' },
  eventAction: { marginEnd: listRowInsets.paddingHorizontal },
  eventHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  visibleDot: { backgroundColor: colors.action },
  eventAvatar: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: '#262333',
    backgroundColor: '#D7BDF7', alignItems: 'center', justifyContent: 'center' },
  eventInitials: { fontSize: 15, color: '#211D31', fontWeight: '800' },
  eventTitle: { flexShrink: 1, fontSize: 16, lineHeight: 21, fontWeight: '700', letterSpacing: -0.45, color: colors.ink },
  vote: { ...typography.caption, color: colors.onGold, fontWeight: '700', alignSelf: 'flex-start',
    backgroundColor: colors.goldSurface, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: 6 },
  eventDetail: { fontSize: 13, lineHeight: 18, color: colors.muted },
  roundForeground: { flexDirection: 'row', alignItems: 'center', ...listRowInsets,
    paddingVertical: spacing.sm, backgroundColor: colors.canvas },
  roundLink: { ...StyleSheet.absoluteFill, borderRadius: radius.control },
  roundHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: spacing.xs },
  badge: { ...typography.caption, fontWeight: '600', color: colors.muted, backgroundColor: colors.inset,
    marginStart: 'auto', overflow: 'hidden', borderRadius: radius.control, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  open: { color: colors.action, backgroundColor: colors.actionSoft },
  average: { ...typography.caption, color: colors.brandGold, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pressed: { backgroundColor: colors.actionSoft },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.item, color: colors.ink, flexShrink: 1 },
  caption: { ...typography.caption, color: colors.muted },
  count: { color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { ...typography.caption, color: colors.action, fontWeight: '600' },
  thumbnail: {
    width: 48, height: 48, borderRadius: radius.control, backgroundColor: colors.inset, overflow: 'hidden',
    justifyContent: 'center', alignItems: 'center',
  },
  photo: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  swipe: { width: 84, gap: 4, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs, backgroundColor: colors.actionSoft },
}));
