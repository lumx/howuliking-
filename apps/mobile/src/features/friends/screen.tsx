import { Fragment, useCallback } from 'react';
import { Keyboard, SectionList, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ActionFooter, Button, Dialog, Divider, KeyboardLayout, LoadingState, Notice, OptionsButton, Screen,
  ScreenHeader, ScrollScreen, SearchEmpty, SearchField, SearchToggleButton, SectionHeading, Segments,
} from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { IconSticker } from '@/design-system/art';
import { AccountScreen } from '@/features/account/account-screen';
import { SafetyReportDialog } from '@/features/moderation/safety-report-dialog';
import { isNotificationId } from '@/push-open';
import { friendsReturnPath } from '@/auth-return';
import { useSession } from '@/state';
import { PageControls } from '@/use-directory';
import { FriendRequestCard, FriendRow } from './friend-row';
import { friendViews, type FriendItem, useFriendDirectory } from './use-friend-directory';
import { useStyles } from './styles';

export default function Friends() {
  const { sessionAccountId } = useSession();
  const { view, requestId, readNotificationId } = useLocalSearchParams<{
    view?: string; requestId?: string; readNotificationId?: string;
  }>();
  const requests = view === 'requests';
  const selectedRequest = requests && isNotificationId(requestId) ? requestId : undefined;
  const destination = friendsReturnPath({ view: requests ? 'requests' : view === 'add' ? 'add' : undefined,
    requestId: selectedRequest, readNotificationId });
  return <AccountScreen mainBanner={view !== 'add'} banner="friends" title="Friends" destination={destination}
    signInMessage="Sign in to see your friends.">
    <FriendDirectory key={sessionAccountId} view={requests ? 'requests' : 'friends'}
      requestId={selectedRequest} openLookup={view === 'add'}
      readNotificationId={isNotificationId(readNotificationId) ? readNotificationId : undefined} />
  </AccountScreen>;
}

function FriendDirectory({ view, requestId, openLookup, readNotificationId }: {
  view: 'friends' | 'requests'; requestId?: string; openLookup: boolean; readNotificationId?: string;
}) {
  const styles = useStyles();
  const router = useRouter();
  const { sessionId, user } = useSession();
  const state = useFriendDirectory({ view, requestId, openLookup, readNotificationId });
  const {
    adding, canSearch, closeAddFriends, confirmDecline, declineDialog, finishLookup, friendDialog,
    friendError, matches, noticeError, openAddFriends, page, people, peopleSearch, pending,
    refreshFriends, refreshing, relationshipError, requestError, requestNotice, requests, search,
    searching, setFriendDialog, setPeopleSearch, setSearch, setSearching, setNotice, shareError,
    shareFriendLink, sharing, stackLookup, visibleNotice, working,
  } = state;

  const visibleRows = page.setVisible;
  const onVisible = useCallback(({ viewableItems }: { viewableItems: { item: FriendItem; index?: number | null }[] }) => {
    visibleRows(viewableItems.flatMap(({ item, index }) => index == null ? [] :
      ['request' in item ? item.request.id : item.person.id]));
  }, [visibleRows]);

  if (adding) return <ScrollScreen keyboard accent="friends">
    <ScreenHeader banner="friends" title="Add friends" back={{ onPress: closeAddFriends }} />
    <SearchField autoFocus={!canSearch} label="Name or username" value={peopleSearch} onChangeText={value => {
      setPeopleSearch(value);
      state.setRelationshipError(undefined);
    }} onSubmitEditing={Keyboard.dismiss} editable={!working} maxLength={80} />
    {!canSearch && <Text style={styles.searchHint}>Enter at least 3 characters.</Text>}
    {matches.loading && <LoadingState message="Searching accounts" />}
    {canSearch && !matches.loading && !matches.error && !matches.items.length &&
      <SearchEmpty message="No matching accounts." onClear={() => setPeopleSearch('')} />}
    {matches.items.length > 0 && <Divider />}
    {matches.items.map((person, index) => <Fragment key={person.id}>
      {index > 0 && <Divider />}
      <View style={styles.result}>
        <View style={[styles.resultRow, stackLookup && styles.stackedResult]}>
          <View style={stackLookup ? undefined : styles.resultPerson}><FriendRow {...person} sessionId={sessionId} showHandle /></View>
          {person.relationship === 'FRIENDS' ? <Text style={styles.username}>Already friends</Text>
            : person.relationship === 'OUTGOING' ? <Button label="Request sent" variant="ghost"
              accessibilityLabel={`View request sent to ${person.displayName}`}
              onPress={() => finishLookup('requests', '', person.pendingRequestId)} disabled={Boolean(pending)} />
            : person.relationship === 'INCOMING' && !person.pendingRequestId
              ? <Button label="View requests" variant="ghost" onPress={() => finishLookup('requests', '')} disabled={Boolean(pending)} />
              : <Button label={person.relationship === 'INCOMING' ? 'Accept request' : 'Send request'} variant="secondary"
                accessibilityLabel={person.relationship === 'INCOMING' ? `Accept friend request from ${person.displayName}`
                  : `Send friend request to ${person.displayName}`}
                disabled={Boolean(pending) || matches.loading || Boolean(matches.error)} onPress={() => void state.updateRelationship(person)} />}
        </View>
      </View>
    </Fragment>)}
    {relationshipError && <Notice message={relationshipError.message} />}
    <PageControls page={matches} section />
    <ActionFooter>
      <Button label="Share invite link" icon="share-outline" variant="secondary" busy={sharing} disabled={sharing || working} onPress={shareFriendLink} />
      {shareError ? <Notice message={shareError} /> : null}
    </ActionFooter>
  </ScrollScreen>;

  return (
    <Screen accent="friends" mainAccent>
      <KeyboardLayout>
        <SectionList<FriendItem>
          onViewableItemsChanged={onVisible}
          key={requestId ?? view}
          sections={state.sections}
          ItemSeparatorComponent={Divider}
          stickySectionHeadersEnabled={false}
          keyExtractor={(item) => 'request' in item ? item.request.id : 'person' in item ? item.person.id : 'section'}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          onRefresh={refreshFriends}
          ListHeaderComponent={
            <>
              <ScreenHeader mainBanner banner="friends" title="Friends" back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }}
                actions={!requestId && (searching || state.sections.some(section => section.data.length > 0)) && <SearchToggleButton label="Search friends and requests" open={searching}
                  onPress={() => { setSearching(!searching); setSearch(''); }} />} />
              <View style={styles.tabs}>
                <Segments useAccent={false} options={friendViews} value={view} onChange={(next) => {
                  if (next === view && !requestId) return;
                  state.invalidate();
                  setSearch('');
                  setNotice('');
                  state.setRecentFriendId(undefined);
                  state.setSentRequestId(undefined);
                  state.setNoticeError('');
                  state.setRequestError(undefined);
                  state.setRequestNotice('');
                  state.setNavigationParams({ view: next, requestId: undefined });
                }} />
              </View>
              {!requestId && searching && <SearchField autoFocus label={view === 'friends' ? 'Search your friends' : 'Search requests'} value={search} onChangeText={setSearch} />}
              <View style={styles.addAction}>
                <Button label={view === 'friends' && search.trim() ? 'Search all people' : 'Add friends'} icon="person-add-outline" onPress={openAddFriends} />
              </View>
              {!!visibleNotice && <Text style={styles.status} accessibilityLiveRegion="polite">{visibleNotice}</Text>}
              <Notice message={noticeError} />
              <Notice message={requestNotice} tone="info" />
              <PageControls page={page} placement="header" />
            </>
          }
          onEndReached={page.more}
          renderSectionHeader={({ section }) => section.title
            ? <SectionHeading title={section.title} divided={section === state.sections[1]} /> : null}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              error={requestError?.id === item.request.id ? requestError.message : undefined}
              working={working} onDecision={(decision) => state.chooseDecision(item.request.id, decision)} />
          ) : (
            <View style={styles.friend}>
              <OptionsButton disabled={!sessionId || working} label={item.person.id === state.recentFriendId
                ? `Options for ${item.person.displayName}, @${item.person.username}` : `Options for ${item.person.displayName}`}
                onPress={() => {
                  Keyboard.dismiss();
                  state.setFriendError('');
                  setFriendDialog({ person: item.person, action: 'options', current: state.capture() });
                }}>
                <FriendRow {...item.person} sessionId={sessionId} showHandle={item.person.id === state.recentFriendId} />
              </OptionsButton>
            </View>
          )}
          ListFooterComponent={<>
            {!(view === 'friends' ? people.length : requests.length) && (page.loading
              ? <LoadingState message="Loading list" />
              : !page.error && !requestId && (search.trim()
                ? <SearchEmpty message={view === 'friends' ? 'No matching friends.' : 'No matching requests.'} onClear={() => setSearch('')} />
                : <View style={styles.empty}>
                  {view === 'friends' && <IconSticker name="person-add-outline" small />}
                  <Text style={styles.name}>{view === 'requests' ? 'No pending requests' : 'No friends yet'}</Text>
                </View>))}
            {requestId && !page.loading && !page.error && <>
              {!page.items.length && !state.notice && !requestNotice && <Notice tone="info" message="This friend request is no longer pending." />}
              <Button label="View all requests" variant="secondary" onPress={() => finishLookup('requests', '')} />
            </>}
            <PageControls page={page} placement="footer" />
          </>}
        />
      </KeyboardLayout>
      {declineDialog && <Dialog title="Decline friend request?" onClose={() => state.setDeclineDialog(undefined)}>
        <Button label="Decline request" onPress={() => confirmDecline('DECLINE')} />
        <Button label="Decline and block" variant="danger" onPress={() => confirmDecline('DECLINE_AND_BLOCK')} />
      </Dialog>}
      {friendDialog?.action === 'report' && <SafetyReportDialog type="ACCOUNT" target={friendDialog.person.id}
        onClose={() => setFriendDialog(undefined)} onSent={() => { setFriendDialog(undefined); setNotice('Report sent.'); }} />}
      {friendDialog && friendDialog.action !== 'report' && <Dialog
        title={friendDialog.action === 'block' ? `Block ${friendDialog.person.displayName}?`
          : friendDialog.action === 'remove' ? `Remove ${friendDialog.person.displayName}?` : friendDialog.person.displayName}
        message={friendDialog.action === 'block' ? 'You’ll be removed from each other’s friends and lose access to rounds you shared.'
          : friendDialog.action === 'remove' ? 'You can send them a new friend request later.' : undefined}
        onClose={() => { if (!working) setFriendDialog(friendDialog.action === 'remove' ? { ...friendDialog, action: 'options' } : undefined); }}>
        <Notice message={friendError} />
        {friendDialog.action === 'options' ? <>
          <Text style={styles.username}>@{friendDialog.person.username}</Text>
          <Button label="Remove friend" variant="danger" disabled={working} onPress={() => {
            state.setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'remove' });
          }} />
          <Button label="Block" variant="danger" disabled={working} onPress={() => {
            state.setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'block' });
          }} />
          <Button label="Report" variant="secondary" disabled={working} onPress={() => {
            state.setFriendError('');
            setNotice('');
            setFriendDialog({ ...friendDialog, action: 'report' });
          }} />
        </> : <Button label={friendDialog.action === 'remove' ? 'Remove friend' : 'Block'} variant="danger" disabled={working}
          onPress={() => { void state.changeFriend(friendDialog.person, friendDialog.action === 'remove' ? 'remove' : 'block', friendDialog.current); }} />}
      </Dialog>}
    </Screen>
  );
}
