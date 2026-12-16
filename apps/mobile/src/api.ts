import { requestDeadlines } from '@/client-policy';
import {
  AccountsApi,
  ActivityApi,
  Configuration,
  DataExportsApi,
  DiagnosticsApi,
  GroupsApi,
  MediaApi,
  ModerationApi,
  PeopleApi,
  RoundsApi,
  TemplatesApi,
  type FetchAPI,
  type MediaUploadInput,
  type MediaVariant,
  type ReportCategory,
} from '@howuliking/api-client';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { noteCrashCorrelation } from './crash-correlation';
import { beginDiagnostic } from './diagnostic-events';
import { createApiTransport, type ApiAuth } from './api-transport';

const baseUrl: string = Constants.expoConfig?.extra?.apiBaseUrl;
if (!baseUrl) throw new Error('Expo did not resolve an API URL for this build.');

let auth: ApiAuth | undefined;
const fetchApi = createApiTransport(baseUrl, async (url, init) => {
  const response = await (expoFetch as unknown as FetchAPI)(url, init);
  if (!init?.signal?.aborted) noteCrashCorrelation(response);
  return response;
}, () => auth, requestDeadlines.apiMs, (path) =>
  beginDiagnostic('API', path !== '/v1/diagnostics/mobile' && path !== '/v1/me/diagnostics-consent'));

export function setApiAuthAdapter(adapter: ApiAuth) {
  auth = adapter;
  return () => {
    if (auth === adapter) auth = undefined;
  };
}

export function diagnosticsApi(sessionId: string) {
  return new DiagnosticsApi(createApiConfiguration({ sessionId, deadlineMs: requestDeadlines.diagnosticsMs }));
}

export function isApiSessionCurrent(sessionId: string) {
  return auth?.isCurrent(sessionId) ?? false;
}

export type Question = { id: string; prompt: string; position: number };
export const termsVersion = 2;
export const usernamePattern = /^[a-zA-Z0-9_]{3,24}$/;
export const usernameHint = '3–24 letters, numbers, or underscores.';
export type Person = {
  id: string; username: string; displayName: string; initials?: string;
  avatarId?: string | null; acceptedTermsVersion?: number;
};
export type Group = { id: string; name: string; members: Person[]; memberIds: string[] };
export type Template = { coverId?: string; localCover?: string; id: string; title: string; questions: Question[]; isPublic?: boolean; shareId?: string | null;
  description?: string; tagIds?: string[]; borrowed?: boolean; sourceId?: string; sourceShareId?: string;
  listed?: boolean; everListed?: boolean; editRevision?: number; phone?: boolean };
type CreateRoundInput = {
  votingDurationMinutes?: number;
  sourceEditionId?: string; measurementRevision?: string;
  audienceConfirmed?: boolean;
  closesAt?: string;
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
    media: new MediaApi(configuration),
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
  clients,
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
  dataExport: (sessionId: string, signal?: AbortSignal) => new DataExportsApi(
    createApiConfiguration({ sessionId }),
  ).getDataExport({ signal }),
  requestDataExport: (sessionId: string, freshToken: string) => new DataExportsApi(
    createApiConfiguration({ sessionId, freshToken }),
  ).requestDataExport(),
  resendDataExportEmail: (sessionId: string, id: string) => new DataExportsApi(
    createApiConfiguration({ sessionId }),
  ).resendDataExportEmail({ id }),
  recordDataExportLinkOpen: (sessionId: string, id: string, token: string, signal: AbortSignal) =>
    new DataExportsApi(createApiConfiguration({ sessionId })).recordDataExportLinkOpen({ id, xDataExportToken: token }, { signal }),
  async downloadDataExport(sessionId: string, id: string, token: string, signal: AbortSignal) {
    const client = new DataExportsApi(createApiConfiguration({ sessionId }));
    return (await client.downloadDataExportRaw({ id, xDataExportToken: token }, { signal })).raw;
  },
  revokePreviousSession: (sessionId: string, previousId: string) =>
    clients(sessionId).accounts.revokePreviousSession({ previousSession: { sessionId: previousId } }),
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
        audienceConfirmed: body.audienceConfirmed,
        closesAt: body.closesAt ? new Date(body.closesAt) : undefined,
        votingDurationMinutes: body.votingDurationMinutes,
        assetId: body.assetId, sourceEditionId: body.measurementRevision ? body.sourceEditionId : undefined, measurementRevision: body.measurementRevision,
        questions: body.questions.map((item) => item.prompt),
        recipients: { friendIds: body.friendIds, groupIds: body.groupIds },
      },
    }),

  removeFriend: (id: string, sessionId: string) => clients(sessionId).people.removeFriend({ id }),
  blockPerson: (id: string, sessionId: string) => clients(sessionId).people.blockPerson({ id }),
  sendFriendRequest: (recipientId: string, sessionId: string) => clients(sessionId).people.sendFriendRequest({ friendRequestInput: { recipientId } }),
  decideFriendRequest: (id: string, decision: 'ACCEPT' | 'DECLINE' | 'DECLINE_AND_BLOCK' | 'CANCEL', sessionId: string) => clients(sessionId).people.decideFriendRequest({ id, friendDecision: { decision } }),
  createFriendLink: (sessionId: string) => clients(sessionId).people.createFriendLink(),
  getFriendLink: (tokenValue: string, sessionId: string, signal?: AbortSignal) => clients(sessionId).people.getFriendLink({ token: tokenValue }, { signal }),
  acceptFriendLink: (tokenValue: string, sessionId: string) => clients(sessionId).people.acceptFriendLink({ token: tokenValue }),

  createGroup: (name: string, memberIds: string[], sessionId: string, idempotencyKey: string) =>
    clients(sessionId).groups.createGroup({ groupInput: { name, memberIds }, idempotencyKey }),
  deleteGroup: (id: string, sessionId: string) => clients(sessionId).groups.deleteGroup({ id }),
  publishedRound: (idempotencyKey: string, sessionId: string) =>
    clients(sessionId).rounds.getPublishedRound({ idempotencyKey }),
  reserveMediaUpload: (idempotencyKey: string, mediaUploadInput: MediaUploadInput, sessionId: string) =>
    clients(sessionId).media.reserveMediaUpload({ idempotencyKey, mediaUploadInput }),
  mediaUpload: (id: string, sessionId: string) => clients(sessionId).media.getMediaUpload({ id }),
  cancelMediaUpload: (id: string, sessionId: string) => clients(sessionId).media.cancelMediaUpload({ id }),

  publishTemplate: (id: string, sessionId: string) => clients(sessionId).templates.publishTemplate({ id }),
  copyPublicTemplate: (shareId: string, sessionId: string) => clients(sessionId).templates.copyPublicTemplate({ shareId }),
  notificationPreferences: (sessionId: string, signal?: AbortSignal) => clients(sessionId).activity.getNotificationPreferences({ signal }),
  updateNotificationPreference: (category: 'friendActivity' | 'roundInvites' | 'roundUpdates', enabled: boolean, sessionId: string) =>
    clients(sessionId).activity.updateNotificationPreference({ notificationPreferenceChange: { category, enabled } }),
  deviceStatus: (id: string, sessionId: string) => clients(sessionId).activity.getDeviceStatus({ id }),
  removeDevice: (id: string, sessionId: string) => clients(sessionId).activity.unregisterDevice({ id }),
  unregisterDevice: (id: string, logoutToken: string, signal: AbortSignal) =>
    new ActivityApi(signOutConfiguration(logoutToken)).unregisterDevice({ id }, { signal }),
  registerDevice: (id: string, fcmToken: string, sessionId: string) =>
    new ActivityApi(createApiConfiguration({ sessionId, deadlineMs: requestDeadlines.pushRegistrationMs }))
      .registerDevice({ id, deviceInput: { fcmToken, supportsModeration: true, supportsRoundDelivery: true } }),
  report: (targetType: 'ROUND' | 'TEMPLATE' | 'ACCOUNT' | 'PHOTO', targetId: string, reason: string, sessionId: string,
    idempotencyKey: string, category?: ReportCategory) =>
    clients(sessionId).moderation.submitReport({ reportInput: {
      targetType: targetType === 'PHOTO' ? 'ROUND' : targetType, targetId, reason, category,
      roundPhoto: targetType === 'PHOTO' ? true : undefined,
    }, idempotencyKey }),
};

export const apiBaseUrl = baseUrl;

export async function fetchMedia(id: string, sessionId: string, signal: AbortSignal, variant?: MediaVariant, templateShare?: string) {
  const query = variant ? `?variant=${encodeURIComponent(variant)}` : '';
  return fetchApi(`${baseUrl}/v1/media/${encodeURIComponent(id)}${query}`, { method: 'GET', signal,
    headers: templateShare ? { 'X-Template-Share': templateShare } : undefined }, { sessionId });
}
