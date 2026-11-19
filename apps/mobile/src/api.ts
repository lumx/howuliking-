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
} from '@howuliking/api-client';
import Constants from 'expo-constants';
import { File } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';
import * as ImageManipulator from 'expo-image-manipulator';
import { createApiTransport, type ApiAuth } from './api-transport';

const baseUrl: string = Constants.expoConfig?.extra?.apiBaseUrl;
if (!baseUrl) throw new Error('Expo did not resolve an API URL for this build.');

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
export type CreateRoundInput = {
  title: string;
  imageUri?: string;
  assetId?: string;
  photoUploadKey?: string;
  questions: Question[];
  friendIds: string[];
  groupIds: string[];
  idempotencyKey: string;
};

export function createApiConfiguration(options: { anonymous?: boolean; sessionId?: string; freshToken?: string }) {
  const credentials = options.anonymous ? { anonymous: true as const }
    : { sessionId: options.sessionId, freshToken: options.freshToken };
  return new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, credentials),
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

  sendRoundInvites: (id: string, friendIds: string[], groupIds: string[], sessionId: string, key = newIdempotencyKey()) => clients(sessionId).rounds.sendRoundInvites({
    id, idempotencyKey: key, recipientSelection: { friendIds, groupIds },
  }),
  createRound: async (body: CreateRoundInput, sessionId: string, onAssetUploaded?: (assetId: string) => Promise<void>) => {
    if (!body.assetId && !body.imageUri) throw new Error('Choose a photo before sending the round.');
    const asset = body.assetId ? { id: body.assetId } : await uploadPhoto(body.imageUri!, sessionId, 1600, body.photoUploadKey);
    if (!body.assetId) await onAssetUploaded?.(asset.id);
    return clients(sessionId).rounds.publishRound({
      idempotencyKey: body.idempotencyKey,
      publishRoundRequest: {
        title: body.title,
        assetId: asset.id,
        questions: body.questions.map((item) => item.prompt),
        recipients: { friendIds: body.friendIds, groupIds: body.groupIds },
      },
    });
  },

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

  groups: async (sessionId: string, people: Promise<Person[]>) => {
    const [items, friends] = await Promise.all([clients(sessionId).groups.listGroups(), people]);
    return items.map((item) => ({ ...item, memberIds: item.memberIds, members: item.memberIds.map((id) => friends.find((friend) => friend.id === id)).filter((item): item is Person => Boolean(item)) }));
  },
  createGroup: async (name: string, memberIds: string[], sessionId: string) => {
    const [item, friends] = await Promise.all([clients(sessionId).groups.createGroup({ groupInput: { name, memberIds } }), api.friends(sessionId)]);
    return { ...item, members: item.memberIds.map((id) => friends.find((friend) => friend.id === id)).filter((value): value is Person => Boolean(value)) };
  },
  saveGroup: async (id: string, name: string, memberIds: string[], sessionId: string) => {
    const [item, friends] = await Promise.all([clients(sessionId).groups.saveGroup({ id, groupInput: { name, memberIds } }), api.friends(sessionId)]);
    return { ...item, members: item.memberIds.map((memberId) => friends.find((friend) => friend.id === memberId)).filter((value): value is Person => Boolean(value)) };
  },
  deleteGroup: (id: string, sessionId: string) => clients(sessionId).groups.deleteGroup({ id }),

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
  unregisterDevice: (id: string, logoutToken: string, signal: AbortSignal) => new ActivityApi(new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, { logoutToken }),
  })).unregisterDevice({ id }, { signal }),
  registerDevice: (id: string, fcmToken: string, sessionId: string, signal?: AbortSignal) => clients(sessionId).activity.registerDevice({ id, deviceInput: { fcmToken } }, { signal }),
  report: (targetType: 'ROUND' | 'TEMPLATE' | 'ACCOUNT', targetId: string, reason: string, sessionId: string) => clients(sessionId).moderation.submitReport({ reportInput: { targetType, targetId, reason } }),
};

export const apiBaseUrl = baseUrl;

export async function fetchMedia(id: string, sessionId: string, signal?: AbortSignal) {
  return fetchApi(`${baseUrl}/v1/media/${encodeURIComponent(id)}`, { method: 'GET', signal }, { sessionId });
}

export async function uploadPhoto(uri: string, sessionId: string, width = 1600, idempotencyKey?: string) {
  const context = ImageManipulator.ImageManipulator.manipulate(uri);
  context.resize({ width });
  const image = await context.renderAsync();
  const normalized = await image.saveAsync({ compress: 0.82, format: ImageManipulator.SaveFormat.JPEG });
  const file = new File(normalized.uri);
  try {
    const media = new MediaApi(createApiConfiguration({ sessionId }));
    return await media.uploadMedia({ file, idempotencyKey });
  } finally {
    try { file.delete(); } catch { /* The normalized image is stored in cache. */ }
  }
}
