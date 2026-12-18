import {
  Button, Divider, ErrorState, GalleryIcon, KeyboardLayout, LoadingState, Notice,
  Screen, ScreenHeader, SearchField, SearchToggleButton, SectionHeading,
  type SearchFilter,
} from '@/design-system/ui';
import { hasCurrentFeedAccess } from '@/feed-pages';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  SectionList, Text, View,
} from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { ActivityItem } from '@howuliking/api-client';
import { exitScreen } from '@/features/navigation/done-button';
import { FeaturedInvitation } from '@/features/feed/featured-invitation';
import { demoRoundPhoto } from '@/demo-photos';
import { useSession } from '@/state';
import { useColors } from '@/design-system/tokens';
import { useHomeFeed, type ActivityView, type FeedItem, type FeedSection } from '@/use-home-feed';
import { useActivityRead, useMarkActivityAfterLoad } from '@/activity-read';
import { isNotificationId } from '@/push-open';
import { activityReturnPath } from '@/auth-return';
import { ActivityRow, inboxDate, inboxTime } from './cards/activity-row';
import { FeedAdornment, FeedCell, FeedLayout } from './cards/geometry';
import { RoundRow } from './cards/round-row';
import { useStyles } from './cards/styles';

const FeedActivityRow = memo(ActivityRow);
const FeedInvitation = memo(FeaturedInvitation);

export function ActivityFeedScreen({ view }: { view: 'notifications' | 'submitted' }) {
  const router = useRouter();
  const { user, sessionId, loading, sessionError, reloadProfile } = useSession();
  const { readNotificationId } = useLocalSearchParams<{ readNotificationId?: string }>();
  const notifications = view === 'notifications';
  const title = notifications ? 'Notifications' : 'Voting history';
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
        <LoadingState message="Loading your account…" />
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
      header={<ScreenHeader mainBanner banner={notifications ? 'alerts' : 'activity'} title={notifications ? 'Notifications' : 'Voting history'}
        back={{ onPress: () => exitScreen(router, notifications ? '/(tabs)' : '/(tabs)/profile') }}
        actions={(searchOpen || feed.sections.length > 0) && <SearchToggleButton label={notifications ? 'Search notifications' : 'Search submitted votes'} open={searchOpen} onPress={() => {
          if (searchOpen) feed.setSearch('');
          setSearchOpen(!searchOpen);
        }} />} />}
      searchVisible={searchOpen} focusSearch={searchOpen}
      emptyTitle={notifications ? 'No notifications yet' : 'No submitted votes yet'}
      emptyDetail={notifications ? 'Friend requests, round invites, and updates will appear here.' : 'Rounds you vote on will appear here.'}
      emptyAction={notifications || feed.search.trim() ? undefined : {
        label: 'View invitations', onPress: () => router.navigate({ pathname: '/(tabs)', params: { view: 'active' } }),
      }}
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

export function FeedList({ feed, view, sentRoundId, header, emptyContent, emptyTitle, emptyDetail, emptyAction, searchVisible, focusSearch, searchFilter, afterSearch, openedNotificationId, suspended = false }: {
  feed: ReturnType<typeof useHomeFeed>;
  view: ActivityView | 'rounds';
  sentRoundId?: string;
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
  // Only the featured photo or a notification opened via a link needs visibility in React.
  const watchedId = view === 'notifications' ? openedNotificationId : featuredId;
  const viewportIds = useRef<string[]>([]);
  const [visibleId, setVisibleId] = useState<string>();
  useLayoutEffect(() => {
    setVisibleId(watchedId && viewportIds.current.includes(watchedId) ? watchedId : undefined);
  }, [watchedId]);
  const openedRowVisible = Boolean(openedNotificationId && visibleId === openedNotificationId
    && hasCurrentFeedAccess(feed.verified.get(openedNotificationId)));
  useMarkActivityAfterLoad(openedNotificationId, openedRowVisible);
  const list = useRef<SectionList<FeedItem, FeedSection>>(null);
  const [heights] = useState(() => new Map<string, number>());
  const lastReceipt = useRef(sentRoundId);
  const scope = useRef(feed.scrollKey);
  const searchFocused = useRef(focusSearch);
  const latest = useRef({ suspended, watchedId, viewChanged: feed.viewChanged });
  useLayoutEffect(() => {
    latest.current = { suspended, watchedId, viewChanged: feed.viewChanged };
    if (scope.current !== feed.scrollKey) heights.clear();
    const newReceipt = sentRoundId && sentRoundId !== lastReceipt.current;
    lastReceipt.current = sentRoundId;
    if (!isActivity && (newReceipt || scope.current !== feed.scrollKey || (focusSearch && !searchFocused.current))) {
      list.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
    }
    scope.current = feed.scrollKey;
    searchFocused.current = focusSearch;
  }, [feed.scrollKey, feed.viewChanged, focusSearch, heights, isActivity, sentRoundId, suspended, watchedId]);
  const onVisible = useCallback(({ viewableItems }: { viewableItems: { item: { id?: string } }[] }) => {
    if (latest.current.suspended) return;
    const ids = viewableItems.flatMap(({ item }) => item?.id ? [item.id] : []);
    const id = latest.current.watchedId;
    if (id) {
      const visible = ids.includes(id);
      if (visible !== viewportIds.current.includes(id)) setVisibleId(visible ? id : undefined);
    }
    viewportIds.current = ids;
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
  const { error: feedError, hasMore, loadMore, pending, refresh } = feed;
  const onEndReached = useCallback(() => {
    if (!isActivity && !suspended && hasMore && !pending && !feedError) loadMore();
  }, [feedError, hasMore, loadMore, pending, isActivity, suspended]);
  const onRefresh = useCallback(() => {
    if (suspended) return;
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  }, [refresh, suspended]);
  const keyExtractor = useCallback((item: FeedItem) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`, []);
  const renderSectionHeader = useCallback(({ section }: { section: FeedSection }) => {
    if (suspended || !section.data.some(item => canView(item.id))) return null;
    if (view === 'notifications' && section.title) {
      return <View style={styles.daySection}>
        {hasToday && section.title === 'Earlier' && <Divider />}
        <Text accessibilityRole="header" style={styles.dayHeading}>{section.title}</Text>
      </View>;
    }
    if (view === 'rounds' && section.title) return <SectionHeading title={section.title} divided />;
    return view === 'rounds' || (view === 'active' && !featuredId) ? <Divider /> : null;
  }, [canView, featuredId, hasToday, styles, suspended, view]);
  const { demoMode, sessionId, markedReadAt, visibility, changeVisibility } = feed;
  const renderItem = useCallback(({ item, section }: { item: FeedItem; section: FeedSection }) => {
    if (suspended) return null;
    if (!canView(item.id)) {
      return <View style={styles.pendingRow}><Text style={styles.caption}>Checking access…</Text></View>;
    }
    if (!('kind' in item)) return <RoundRow round={item} sessionId={sessionId}
      demoPhoto={demoMode ? demoRoundPhoto(item.assetId, true) : undefined}
      updatePending={Boolean(visibility && !visibility.error)}
      updateError={visibility?.id === item.id ? visibility.error : undefined}
      onChangeVisibility={() => changeVisibility(item)} />;
    const featured = item.id === featuredId;
    const demoPhoto = demoMode ? demoRoundPhoto(item.roundAssetId ?? undefined, !featured) : undefined;
    if (featured) {
      return <FeedInvitation item={item} sessionId={sessionId} demoPhoto={demoPhoto} showPhoto={visibleId === item.id} />;
    }
    const when = view === 'notifications'
      ? (section.title === 'Today' ? inboxTime : inboxDate).format(item.createdAt) : undefined;
    return view === 'rounds' ? null : <FeedActivityRow item={item} view={view} sessionId={sessionId}
      when={when} markedReadAt={markedReadAt} demoPhoto={demoPhoto} />;
  }, [canView, changeVisibility, demoMode, featuredId, markedReadAt, sessionId, styles, suspended, view, visibility, visibleId]);
  const content = (
      <SectionList<FeedItem, FeedSection>
        ref={list}
        CellRendererComponent={isActivity ? undefined : FeedCell}
        onEndReached={isActivity || suspended ? undefined : onEndReached}
        onViewableItemsChanged={onVisible}
        key={view}
        sections={sections}
        extraData={feed.rowRevision}
        keyExtractor={keyExtractor}
        ItemSeparatorComponent={view === 'active' ? activeSeparator : Divider}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={onRefresh}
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
          <LoadingState message={loadingLabel} />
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
        renderSectionHeader={renderSectionHeader}
        renderItem={renderItem}
      />
  );
  return isActivity ? <KeyboardLayout>{content}</KeyboardLayout>
    : <FeedLayout.Provider value={{ suspended, heights, canView }}>{content}</FeedLayout.Provider>;
}
