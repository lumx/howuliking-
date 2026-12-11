import type { ProductEvent } from '@howuliking/api-client';

export type NotificationContext = Required<Pick<ProductEvent, 'dispatchId' | 'notificationKind' | 'destinationId'>>;
export type NotificationTap = NotificationContext & { occurredAt: Date };

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isNotificationId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

export function notificationDestination(data?: Record<string, unknown>) {
  const { kind, entityId, dispatchId, activityId } = data ?? {};
  const friend = kind === 'FRIEND_REQUEST' || kind === 'FRIEND_ACCEPTED';
  const delivery = kind === 'ROUND_SENT' || kind === 'ROUND_REMINDER';
  const moderation = kind === 'MODERATION_DECISION' || kind === 'MODERATION_APPEAL_RESULT';
  const approval = kind === 'ROUND_APPROVED';
  if (!friend && !moderation && !approval && !delivery && kind !== 'ROUND_INVITE' && kind !== 'FIRST_BALLOT' && kind !== 'ALL_VOTES_IN' && kind !== 'ROUND_CLOSED') return;
  const destinationId = isNotificationId(entityId) ? entityId : undefined;
  if (!friend && !destinationId) return;
  const context: NotificationContext | undefined = !moderation && !approval && !delivery && destinationId && isNotificationId(dispatchId)
    ? { notificationKind: kind, destinationId, dispatchId } : undefined;
  const foregroundUpdate = (moderation || approval || delivery) && destinationId && isNotificationId(dispatchId)
    ? { notificationKind: kind, destinationId, dispatchId } as const : undefined;
  return { ...(foregroundUpdate && { foregroundUpdate }), ...(moderation && { moderation: true }), friend, destinationId, context, ...(isNotificationId(activityId) && { activityId }) };
}

// Only a native callback can issue the short-lived route key used for invite attribution.
export function notificationVisits() {
  const recent = new Map<string, { routeKey?: string; context?: NotificationContext }>();
  return {
    open(data: Record<string, unknown> | undefined, newRouteKey: () => string, messageId?: string) {
      const target = notificationDestination(data);
      if (!target) return;
      const dispatchId = data?.dispatchId;
      const id = isNotificationId(dispatchId) ? dispatchId : messageId;
      if (id && recent.has(id)) return;
      const routeKey = target.context?.notificationKind === 'ROUND_INVITE' ? newRouteKey() : undefined;
      if (id) {
        recent.set(id, { routeKey, context: target.context });
        if (recent.size > 64) recent.delete(recent.keys().next().value!);
      }
      return { ...target, routeKey };
    },
    invite(routeKey: unknown, roundId: string) {
      if (typeof routeKey !== 'string') return;
      for (const visit of recent.values()) {
        if (visit.routeKey === routeKey && visit.context?.destinationId === roundId) return visit.context.dispatchId;
      }
    },
    clear() { recent.clear(); },
  };
}
export const nativeNotificationVisits = notificationVisits();
