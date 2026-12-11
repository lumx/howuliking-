import { notificationDestination, type NotificationContext } from './push-open.ts';

type Update = NotificationContext | NonNullable<NonNullable<ReturnType<typeof notificationDestination>>['foregroundUpdate']>;
type Listener = (notification: Update) => boolean | void | Promise<boolean | void>;
type Celebrations = {
  alreadyCelebrated?: (roundId: string) => Promise<boolean>;
  allVotesIn?: (roundId: string) => Promise<void>;
};

export function foregroundNotifications() {
  const listeners = new Set<{ sessionId: string; handle: Listener }>();
  const recent = new Set<string>();

  return {
    subscribe(sessionId: string, handle: Listener) {
      const listener = { sessionId, handle };
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async receive(sessionId: string, data?: Record<string, unknown>, celebrations?: Celebrations) {
      const target = notificationDestination(data);
      const notification = target?.context ?? target?.foregroundUpdate;
      if (!notification || !target?.activityId) return false;
      const id = `${sessionId}:${notification.dispatchId}`;
      if (recent.has(id)) return false;
      recent.add(id);
      if (recent.size > 64) recent.delete(recent.values().next().value!);

      const handled = await Promise.allSettled(Array.from(listeners)
        .filter(listener => listener.sessionId === sessionId)
        .map(async ({ handle }) => handle(notification)));
      if (handled.some(result => result.status === 'fulfilled' && result.value === true)) return false;
      if (notification.notificationKind === 'ALL_VOTES_IN') {
        await celebrations?.allVotesIn?.(notification.destinationId);
        return false;
      }
      return notification.notificationKind !== 'FIRST_BALLOT' || !await celebrations?.alreadyCelebrated?.(notification.destinationId);
    },
  };
}

export const foregroundPush = foregroundNotifications();
