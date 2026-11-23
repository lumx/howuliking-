import type { ProductEvent } from '@howuliking/api-client';

export type NotificationContext = Required<Pick<ProductEvent, 'dispatchId' | 'notificationKind' | 'destinationId'>>;
export type NotificationTap = NotificationContext & { occurredAt: Date };

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isNotificationId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

export function notificationDestination(data?: Record<string, unknown>) {
  const { kind, entityId, dispatchId } = data ?? {};
  const friend = kind === 'FRIEND_REQUEST' || kind === 'FRIEND_ACCEPTED';
  if (!friend && kind !== 'ROUND_INVITE' && kind !== 'FIRST_BALLOT' && kind !== 'ROUND_CLOSED') return;
  const destinationId = isNotificationId(entityId) ? entityId : undefined;
  if (!friend && !destinationId) return;
  const context: NotificationContext | undefined = destinationId && isNotificationId(dispatchId)
    ? { notificationKind: kind, destinationId, dispatchId } : undefined;
  return { friend, destinationId, context };
}
