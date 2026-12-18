import { isNotificationId } from './push-open.ts';

export const verifyEmailForDownload = '/settings/email?verify=1&fromDownload=1';

const plainPaths = new Set([
  '/activity', '/your-activity', '/templates', '/new-round', '/friends', '/friends?view=add', '/friends?view=requests',
  '/groups', '/notifications', '/profile', '/edit-profile', '/settings', '/settings/blocked', '/settings/analytics',
  '/moderation-decisions', '/settings/email', '/settings/email?verify=1', '/data-download',
  verifyEmailForDownload,
]);

type NotificationParams = { source?: unknown; readNotificationId?: unknown; pushInvite?: unknown };

function pathWithParams<P extends string>(path: P, params: Record<string, string | undefined>): P | `${P}?${string}` {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

export function roundNotificationParams({ source, readNotificationId, pushInvite }: NotificationParams) {
  const fromNotification = source === 'notification';
  return {
    source: fromNotification ? 'notification' : undefined,
    readNotificationId: isNotificationId(readNotificationId) ? readNotificationId : undefined,
    pushInvite: fromNotification && isNotificationId(pushInvite) ? pushInvite : undefined,
  };
}

export function roundReturnPath(id: string, context: NotificationParams) {
  return pathWithParams(`/r/${id}`, roundNotificationParams(context));
}

export function activityReturnPath(readNotificationId: unknown) {
  return pathWithParams('/activity', { readNotificationId: isNotificationId(readNotificationId) ? readNotificationId : undefined });
}

export function moderationReturnPath(id: unknown, readNotificationId: unknown) {
  if (!isNotificationId(id)) return '/moderation-decisions';
  return pathWithParams('/moderation-decisions', {
    id, readNotificationId: isNotificationId(readNotificationId) ? readNotificationId : undefined,
  });
}

export function friendsReturnPath({ view, requestId, readNotificationId }: { view?: unknown; requestId?: unknown; readNotificationId?: unknown }) {
  const requests = view === 'requests';
  return pathWithParams('/friends', {
    view: view === 'requests' || view === 'add' ? view : undefined,
    requestId: requests && isNotificationId(requestId) ? requestId : undefined,
    readNotificationId: (view === undefined || requests) && isNotificationId(readNotificationId) ? readNotificationId : undefined,
  });
}

export function dataExportLink(request: unknown, fragment: unknown, notificationId?: unknown) {
  const requestId = isNotificationId(request) ? request : undefined;
  const token = requestId && typeof fragment === 'string' && /^[A-Za-z0-9_-]{43}$/.test(fragment) ? fragment : undefined;
  const readNotificationId = requestId && !token && isNotificationId(notificationId) ? notificationId : undefined;
  const path = pathWithParams('/data-download', { request: requestId, readNotificationId });
  return { requestId, token, readNotificationId, redirect: token ? `${path}#${token}` as const : path };
}

export function profileReturnPath(value: unknown) {
  if (typeof value !== 'string') return;
  if (plainPaths.has(value) || /^\/(?:r|f|t)\/[\w-]{1,100}$/.test(value)) return value;

  if (value.startsWith('/data-download?request=')) {
    const [query, token] = value.slice('/data-download?'.length).split('#');
    const params = new URLSearchParams(query);
    return value === dataExportLink(params.get('request'), token, params.get('readNotificationId')).redirect ? value : undefined;
  }
  const [path, search, extra] = value.split('?');
  if (!search || extra !== undefined) return;
  const params = new URLSearchParams(search);
  const readNotificationId = params.get('readNotificationId') ?? undefined;
  const round = path?.startsWith('/r/') ? path.slice(3) : undefined;
  // Comparing against the canonical builder rejects extra or duplicate parameters and external destinations.
  if (isNotificationId(round) && value === roundReturnPath(round, {
    source: params.get('source'), readNotificationId, pushInvite: params.get('pushInvite'),
  })) return value;
  if (path === '/moderation-decisions' && value === moderationReturnPath(params.get('id'), readNotificationId)) return value;
  if (path === '/activity' && value === activityReturnPath(readNotificationId)) return value;
  if (path === '/friends' && value === friendsReturnPath({
    view: params.get('view') ?? undefined, requestId: params.get('requestId'), readNotificationId,
  })) return value;
}
