import { isNotificationId } from './push-open.ts';

const plainPaths = new Set([
  '/activity', '/your-activity', '/templates', '/new-round', '/friends', '/friends?view=add', '/friends?view=requests',
  '/groups', '/notifications', '/profile', '/edit-profile', '/settings', '/settings/blocked', '/settings/analytics',
  '/settings/email', '/settings/email?verify=1', '/data-download',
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

export function friendsReturnPath({ view, requestId, readNotificationId }: { view?: unknown; requestId?: unknown; readNotificationId?: unknown }) {
  const requests = view === 'requests';
  return pathWithParams('/friends', {
    view: view === 'requests' || view === 'add' ? view : undefined,
    requestId: requests && isNotificationId(requestId) ? requestId : undefined,
    readNotificationId: (view === undefined || requests) && isNotificationId(readNotificationId) ? readNotificationId : undefined,
  });
}

export function profileReturnPath(value: unknown) {
  if (typeof value !== 'string') return;
  if (plainPaths.has(value) || /^\/(?:r|f|t)\/[\w-]{1,100}$/.test(value)) return value;

  const [path, search, extra] = value.split('?');
  if (!search || extra !== undefined) return;
  const params = new URLSearchParams(search);
  const readNotificationId = params.get('readNotificationId') ?? undefined;
  const round = path?.startsWith('/r/') ? path.slice(3) : undefined;
  // Comparing against the canonical builder rejects extra or duplicate parameters and external destinations.
  if (isNotificationId(round) && value === roundReturnPath(round, {
    source: params.get('source'), readNotificationId, pushInvite: params.get('pushInvite'),
  })) return value;
  if (path === '/activity' && value === activityReturnPath(readNotificationId)) return value;
  const request = params.get('request');
  if (path === '/data-download' && isNotificationId(request) && value === pathWithParams(path, { request })) return value;
  if (path === '/friends' && value === friendsReturnPath({
    view: params.get('view') ?? undefined, requestId: params.get('requestId'), readNotificationId,
  })) return value;
}
