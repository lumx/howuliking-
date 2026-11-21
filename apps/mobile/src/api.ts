import {
  AccountsApi,
  ActivityApi,
  Configuration,
  GroupsApi,
  MediaApi,
  ModerationApi,
  PeopleApi,
  RoundsApi,
  TemplatesApi,
  type FetchAPI,
  type MediaUploadKind,
  type MediaVariant,
} from '@howuliking/api-client';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { createApiTransport, type ApiAuth } from './api-transport';
import { deletePhotoFile, preparePhoto } from './prepare-photo';

const baseUrl: string = Constants.expoConfig?.extra?.apiBaseUrl;
if (!baseUrl) throw new Error('Expo did not resolve an API URL for this build.');

// A round upload can make two image checks and two storage writes, each with an 8-second budget.
const photoUploadDeadlineMs = 45_000;
let auth: ApiAuth | undefined;
const fetchApi = createApiTransport(baseUrl, expoFetch as unknown as FetchAPI, () => auth);

export function setApiAuthAdapter(adapter: ApiAuth | undefined) {
  auth = adapter;
}

export function isApiSessionCurrent(sessionId: string) {
  return auth?.isCurrent(sessionId) ?? false;
}

export type Question = { id: string; prompt: string; position: number };
export const termsVersion = 1;
export type Person = {
  id: string; username: string; displayName: string; initials?: string;
  avatarId?: string | null; acceptedTermsVersion?: number;
};
export type Group = { id: string; name: string; members: Person[]; memberIds: string[] };
export type Template = { id: string; title: string; questions: Question[]; isPublic?: boolean; shareId?: string | null };
type CreateRoundInput = {
  title: string;
  assetId: string;
  questions: Question[];
  friendIds: string[];
  groupIds: string[];
  idempotencyKey: string;
};

export function createApiConfiguration(options: {
  anonymous?: boolean; sessionId?: string; freshToken?: string; deadlineMs?: number;
}) {
  const credentials = options.anonymous ? { anonymous: true as const }
    : { sessionId: options.sessionId, freshToken: options.freshToken };
  return new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, credentials, options.deadlineMs),
  });
}

function signOutConfiguration(logoutToken: string) {
  return new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, { logoutToken }),
  });
}

function clients(sessionId: string) {
  const configuration = createApiConfiguration({ sessionId });
  return {
    accounts: new AccountsApi(configuration),
    activity: new ActivityApi(configuration),
    groups: new GroupsApi(configuration),
    moderation: new ModerationApi(configuration),
    people: new PeopleApi(configuration),
    rounds: new RoundsApi(configuration),
    templates: new TemplatesApi(configuration),
  };
}

function person(value: Omit<Person, 'initials'>): Person {
  return {
    id: value.id,
    displayName: value.displayName,
    username: value.username,
    avatarId: value.avatarId,
    acceptedTermsVersion: value.acceptedTermsVersion,
    initials: value.displayName.slice(0, 1).toUpperCase(),
  };
}

export const newIdempotencyKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const api = {
  me: async (sessionId: string) => person(await clients(sessionId).accounts.getMe()),
  acceptTerms: (sessionId: string) => clients(sessionId).accounts.acceptTerms({
    termsAcceptance: { version: termsVersion },
  }),
  updateMe: async (body: Partial<Person>, sessionId: string) => person(await clients(sessionId).accounts.saveProfile({ profileInput: {
    displayName: body.displayName ?? '',
    username: body.username ?? '',
    avatarId: body.avatarId,
  } })),
  deleteAccount: (sessionId: string, freshToken: string) => new AccountsApi(
    createApiConfiguration({ sessionId, freshToken }),
  ).deleteAccount(),
  revokeSession: (logoutToken: string, signal: AbortSignal) =>
    new AccountsApi(signOutConfiguration(logoutToken)).revokeCurrentSession({ signal }),

  sendRoundInvites: (id: string, friendIds: string[], groupIds: string[], sessionId: string, key = newIdempotencyKey()) => clients(sessionId).rounds.sendRoundInvites({
    id, idempotencyKey: key, recipientSelection: { friendIds, groupIds },
  }),
  createRound: (body: CreateRoundInput, sessionId: string) =>
    clients(sessionId).rounds.publishRound({
      idempotencyKey: body.idempotencyKey,
      publishRoundRequest: {
        title: body.title,
        assetId: body.assetId,
        questions: body.questions.map((item) => item.prompt),
        recipients: { friendIds: body.friendIds, groupIds: body.groupIds },
      },
    }),

  friends: async (sessionId: string) => (await clients(sessionId).people.listFriends()).map(person),
  lookupPerson: async (username: string, sessionId: string) => person(await clients(sessionId).people.lookupPerson({ username: username.replace(/^@/, '') })),
  friendRequests: (sessionId: string, signal?: AbortSignal) => clients(sessionId).people.listFriendRequests({ signal }),
  removeFriend: (id: string, sessionId: string) => clients(sessionId).people.removeFriend({ id }),
  blockPerson: (id: string, sessionId: string) => clients(sessionId).people.blockPerson({ id }),
  sendFriendRequest: (recipientId: string, sessionId: string) => clients(sessionId).people.sendFriendRequest({ friendRequestInput: { recipientId } }),
  decideFriendRequest: (id: string, decision: 'ACCEPT' | 'DECLINE' | 'DECLINE_AND_BLOCK' | 'CANCEL', sessionId: string) => clients(sessionId).people.decideFriendRequest({ id, friendDecision: { decision } }),
  createFriendLink: (sessionId: string) => clients(sessionId).people.createFriendLink(),
  getFriendLink: (tokenValue: string, sessionId: string) => clients(sessionId).people.getFriendLink({ token: tokenValue }),
  acceptFriendLink: (tokenValue: string, sessionId: string) => clients(sessionId).people.acceptFriendLink({ token: tokenValue }),

  groups: (sessionId: string) => clients(sessionId).groups.listGroups(),
  createGroup: (name: string, memberIds: string[], sessionId: string, idempotencyKey: string) =>
    clients(sessionId).groups.createGroup({ groupInput: { name, memberIds }, idempotencyKey }),
  saveGroup: (id: string, name: string, memberIds: string[], sessionId: string) =>
    clients(sessionId).groups.saveGroup({ id, groupInput: { name, memberIds } }),
  deleteGroup: (id: string, sessionId: string) => clients(sessionId).groups.deleteGroup({ id }),
  publishedRound: (idempotencyKey: string, sessionId: string) =>
    clients(sessionId).rounds.getPublishedRound({ idempotencyKey }),

  templates: async (sessionId: string) => (await clients(sessionId).templates.listTemplates()).map((item) => ({ id: item.id, title: item.name, shareId: item.shareId, isPublic: Boolean(item.shareId), questions: item.questions.map((prompt, position) => ({ id: `${item.id}-${position}`, prompt, position })) })),
  createTemplate: async (title: string, questions: Question[], sessionId: string) => {
    const item = await clients(sessionId).templates.createTemplate({ templateInput: { name: title, questions: questions.map((value) => value.prompt) } });
    return { id: item.id, title: item.name, shareId: item.shareId, isPublic: Boolean(item.shareId), questions: item.questions.map((prompt, position) => ({ id: `${item.id}-${position}`, prompt, position })) };
  },
  publishTemplate: (id: string, sessionId: string) => clients(sessionId).templates.publishTemplate({ id }),
  copyPublicTemplate: (shareId: string, sessionId: string) => clients(sessionId).templates.copyPublicTemplate({ shareId }),
  publicTemplate: async (shareId: string) => {
    const item = await new TemplatesApi(createApiConfiguration({ anonymous: true })).getPublicTemplate({ shareId });
    return { id: item.shareId, title: item.name, shareId: item.shareId, isPublic: true, questions: item.questions.map((prompt, position) => ({ id: `${item.shareId}-${position}`, prompt, position })) };
  },

  notificationPreferences: (sessionId: string) => clients(sessionId).activity.getNotificationPreferences(),
  saveNotificationPreferences: (value: { friendActivity: boolean; roundInvites: boolean; roundUpdates: boolean }, sessionId: string) => clients(sessionId).activity.saveNotificationPreferences({ notificationPreferences: value }),
  unregisterDevice: (id: string, logoutToken: string, signal: AbortSignal) =>
    new ActivityApi(signOutConfiguration(logoutToken)).unregisterDevice({ id }, { signal }),
  registerDevice: (id: string, fcmToken: string, sessionId: string, signal?: AbortSignal) => clients(sessionId).activity.registerDevice({ id, deviceInput: { fcmToken } }, { signal }),
  report: (targetType: 'ROUND' | 'TEMPLATE' | 'ACCOUNT', targetId: string, reason: string, sessionId: string) => clients(sessionId).moderation.submitReport({ reportInput: { targetType, targetId, reason } }),
};

export const apiBaseUrl = baseUrl;

export async function fetchMedia(id: string, sessionId: string, signal: AbortSignal, variant?: MediaVariant) {
  const query = variant ? `?variant=${encodeURIComponent(variant)}` : '';
  return fetchApi(`${baseUrl}/v1/media/${encodeURIComponent(id)}${query}`, { method: 'GET', signal }, { sessionId });
}

export async function uploadPhoto(uri: string, sessionId: string, kind: MediaUploadKind, idempotencyKey: string) {
  const { file, thumbnail } = await preparePhoto(uri, kind);
  try {
    const media = new MediaApi(createApiConfiguration({ sessionId, deadlineMs: photoUploadDeadlineMs }));
    return await media.uploadMedia({ file, thumbnail, kind, idempotencyKey });
  } finally {
    deletePhotoFile(file);
    deletePhotoFile(thumbnail);
  }
}
