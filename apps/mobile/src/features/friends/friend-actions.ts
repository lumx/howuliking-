import { type FriendDecision, type PersonLookup } from '@howuliking/api-client';
import { api, type Person } from '@/api';

export function updateFriendRelationship(match: PersonLookup, sessionId: string) {
  const incoming = match.relationship === 'INCOMING' && match.pendingRequestId;
  return incoming ? api.decideFriendRequest(incoming, 'ACCEPT', sessionId) : api.sendFriendRequest(match.id, sessionId);
}

export function decideFriendRequest(id: string, decision: FriendDecision['decision'], sessionId: string) {
  return api.decideFriendRequest(id, decision, sessionId);
}

export function changeFriendRelationship(person: Person, action: 'remove' | 'block', sessionId: string) {
  return action === 'remove' ? api.removeFriend(person.id, sessionId) : api.blockPerson(person.id, sessionId);
}

export async function createFriendShareMessage(sessionId: string | undefined, demoMode: boolean) {
  if (demoMode) return undefined;
  return (await api.createFriendLink(sessionId!)).url;
}
