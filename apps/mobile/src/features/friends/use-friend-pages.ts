import { useMemo, useState } from 'react';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { useDirectory } from '@/use-directory';

export function useFriendPages({ view, requestId, readNotificationId, adding, search, userId }: {
  view: 'friends' | 'requests'; requestId?: string; readNotificationId?: string;
  adding: boolean; search: string; userId?: string;
}) {
  const friendsPage = useDirectory('friends', search, view === 'friends' && !adding);
  const requestsPage = useDirectory('requests', requestId ? '' : search, view === 'requests' && !adding, undefined, { requestId });
  const page = view === 'friends' ? friendsPage : requestsPage;
  useMarkActivityAfterLoad(readNotificationId, !adding && !page.loading && !page.error);
  const [recentFriendId, setRecentFriendId] = useState<string>();
  const people = useMemo(() => {
    const friends = friendsPage.items;
    if (!recentFriendId || search.trim() || friendsPage.error) return friends;
    const recent = friends.find(friend => friend.id === recentFriendId);
    return recent ? [recent, ...friends.filter(friend => friend.id !== recentFriendId)] : friends;
  }, [friendsPage.items, friendsPage.error, recentFriendId, search]);
  const requests = requestsPage.items;
  const [peopleSearch, setPeopleSearch] = useState('');
  const peopleQuery = peopleSearch.trim().replace(/^@/, '').trim();
  const canSearch = Array.from(peopleQuery).length >= 3;
  const matches = useDirectory('people', peopleQuery, adding && canSearch);
  const sections = useMemo(() => view === 'friends'
    ? [{ title: '', data: people.map((person) => ({ person })) }]
    : [
      { title: 'Received', data: requests.filter(r => r.recipient.id === userId).map(request => ({ request })) },
      { title: 'Sent', data: requests.filter(r => r.recipient.id !== userId).map(request => ({ request })) },
    ].filter(section => section.data.length), [view, people, requests, userId]);

  return { friendsPage, requestsPage, page, people, requests, sections, matches, canSearch,
    peopleSearch, setPeopleSearch, recentFriendId, setRecentFriendId };
}
