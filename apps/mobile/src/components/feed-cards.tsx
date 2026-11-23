import { privateViewTiming } from '@/client-policy';
import { useRef, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorState, Header, Notice, Screen, TextField } from '@/components/ui';
import { AuthenticatedImage } from '@/media';
import { useSession } from '@/state';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { useHomeFeed, type ActivityView } from '@/use-home-feed';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const thumbnailWidth = 40;

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first rating', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: ComponentProps<typeof Ionicons>['name'] }>;

export function ActivityFeedScreen({ view }: { view: 'notifications' | 'submitted' }) {
  const { user, loading } = useSession();
  const notifications = view === 'notifications';
  const title = notifications ? 'Notifications' : 'Your activity';
  if (loading) return <Screen />;
  if (notifications && !user?.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/activity' } }} />;
  }
  if (!user) return <Redirect href="/" />;
  if (!user.username) return <Redirect href="/(auth)/profile-setup" />;

  return (
    <Screen>
      <Header title={title} right={<DoneButton fallback={notifications ? '/(tabs)' : '/(tabs)/profile'} />} />
      <ActivityFeed view={view} />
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

export function FeedList({ feed, view, emptyTitle, emptyDetail }: {
  feed: ReturnType<typeof useHomeFeed>;
  view: ActivityView | 'rounds';
  emptyTitle: string;
  emptyDetail?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const retry = { label: 'Try again', onPress: feed.retry };
  const latest = useRef(feed);
  latest.current = feed;
  const onVisible = useRef(({ viewableItems }: { viewableItems: { item: { id?: string } }[] }) =>
    latest.current.viewChanged(viewableItems.flatMap(({ item }) => item?.id ? [item.id] : []))).current;
  return (
    <View style={styles.feed}>
      <TextField label={view === 'notifications' ? 'Search notifications' : view === 'submitted' ? 'Search submitted votes' : 'Search rounds'}
        value={feed.search} onChangeText={feed.setSearch} maxLength={120} />
      <SectionList
        onEndReached={() => { if (feed.hasMore && !feed.pending && !feed.error) feed.loadMore(); }}
        onViewableItemsChanged={onVisible}
        key={feed.listKey}
        sections={feed.sections}
        keyExtractor={(item) => `${'kind' in item ? 'activity' : 'round'}:${item.id}`}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        refreshing={feed.pending && feed.hasData}
        onRefresh={feed.refresh}
        ListHeaderComponent={feed.error && feed.hasData ? <Notice message={feed.error} tone="error" action={retry} /> : undefined}
        ListEmptyComponent={!feed.ready ? (
          <ActivityIndicator accessibilityLabel="Loading feed" style={styles.spinner} color={colors.action} />
        ) : feed.error && !feed.hasData ? (
          <ErrorState message={feed.error} action={retry} />
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{feed.search.trim() ? 'No matching results.' : emptyTitle}</Text>
            {emptyDetail && !feed.search.trim() ? <Text style={styles.caption}>{emptyDetail}</Text> : null}
          </View>
        )}
        ListFooterComponent={feed.hasMore ? (
          <Button label="Load more" variant="secondary" disabled={feed.pending} onPress={feed.loadMore} />
        ) : undefined}
        renderSectionHeader={({ section }) => section.title
          ? <Text accessibilityRole="header" style={styles.section}>{section.title}</Text> : null}
        renderItem={({ item }) => {
          if (performance.now() - (feed.verified.get(item.id) ?? 0) >= privateViewTiming.maxAgeMs) {
            return <View style={styles.pendingRow}><Text style={styles.caption}>Checking access…</Text></View>;
          }
          if (!('kind' in item)) return <RoundRow round={item} sessionId={feed.sessionId} onChangeVisibility={() => feed.changeVisibility(item)} />;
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
      style={({ pressed }) => [styles.row, styles.separator, pressed && styles.pressed]}
      onPress={() => {
        if (friend) router.push('/friends');
        else router.push({ pathname: '/round/[id]', params: { id: item.entityId } });
      }}
    >
      <View style={styles.copy}>
        <Text numberOfLines={lines} style={styles.title}>{title}</Text>
        <Text numberOfLines={lines} style={styles.caption}>
          {view !== 'active' && description ? `${description} · ` : null}
          <Text style={view === 'active' ? styles.action : undefined}>{suffix}</Text>
          {view === 'active' && description ? ` · ${description}` : null}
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
      <View style={[styles.separator, styles.roundForeground]}>
        <Pressable
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`${round.title}, ${status}, ${average}, ${round.votedCount} of ${round.invitedCount} voted`}
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        >
          <View style={[styles.copy, styles.roundCopy]}>
            <Text numberOfLines={lines} style={styles.title}>{round.title}</Text>
            <Text numberOfLines={lines} style={styles.caption}>
              <Text style={styles.count}>{round.votedCount}</Text>
              {' of '}
              <Text style={styles.count}>{round.invitedCount}</Text>
              {' voted · '}{status}{' · '}{average}
            </Text>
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
    <View style={styles.thumbnail} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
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
  );
}

const useStyles = themedStyles((colors) => ({
  feed: { flex: 1 },
  pendingRow: { minHeight: 64, justifyContent: 'center' },
  list: { flexGrow: 1, paddingBottom: spacing.md },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.xs },
  spinner: { marginTop: spacing.xl },
  empty: { alignItems: 'flex-start', gap: spacing.xs, paddingVertical: spacing.lg },
  emptyTitle: { ...typography.body, color: colors.ink, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingVertical: 8, gap: spacing.sm },
  separator: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  roundForeground: { backgroundColor: colors.canvas },
  pressed: { backgroundColor: colors.actionSoft },
  copy: { flex: 1, gap: 2 },
  roundCopy: { paddingRight: 44 },
  title: { ...typography.item, color: colors.ink },
  caption: { ...typography.caption, color: colors.muted },
  count: { color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { ...typography.caption, color: colors.action, fontWeight: '600' },
  thumbnail: {
    width: thumbnailWidth, height: thumbnailWidth, borderRadius: 6, backgroundColor: colors.line, overflow: 'hidden',
    justifyContent: 'center', alignItems: 'center',
  },
  photo: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  menu: {
    position: 'absolute', right: thumbnailWidth, top: '50%', transform: [{ translateY: -24 }],
    width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
  },
  swipe: { width: 84, gap: 4, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs, backgroundColor: colors.actionSoft },
}));
