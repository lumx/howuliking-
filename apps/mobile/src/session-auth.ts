import type { RefObject } from 'react';
import { setApiAuthAdapter } from '@/api';
import { AuthError, exchangeSessionToken, revokeSignedOutSession, type KratosSession } from '@/auth-flow';
import { clearPendingSignOuts, finishSignOut, lastSessionMarker, markSignOut, pendingSignOuts } from './pending-sign-out';
import { accessTokenNeedsRefresh, sessionIdentityChanged } from './session-lifecycle';
import type { SessionScope } from './session-state';
import type { createSessionStorage } from './session-storage';

type SessionStorage = ReturnType<typeof createSessionStorage>;
type Lifecycle = {
  active: () => boolean;
  scope: RefObject<SessionScope | null>;
  signingOut: RefObject<boolean>;
  updateView: (fields: {
    email?: string; needsEmailVerification?: boolean; loading?: boolean;
    signOutUnconfirmed?: boolean; sessionError?: string;
  }) => void;
};

export function installSessionAuth({ active, scope, latestSession, signingOut, updateView, changeAuthSession, clearSession }:
  Lifecycle & {
    latestSession: RefObject<KratosSession | undefined>;
    changeAuthSession: SessionStorage['change'];
    clearSession: (scope: SessionScope, revoked: boolean) => Promise<void>;
  }) {
  let refresh: { id: string; task: Promise<string | undefined> } | undefined;

  function renew(id: string, rejectedToken?: string) {
    if (refresh?.id === id) return refresh.task;
    const task = (async () => {
      const previous = scope.current;
      const current = latestSession.current;
      if (!active() || signingOut.current || previous?.id !== id || !current) return undefined;
      if (rejectedToken && current.accessToken !== rejectedToken) return current.accessToken;
      try {
        const updated = await exchangeSessionToken(current.opaqueToken);
        if (!active() || signingOut.current || scope.current !== previous || sessionIdentityChanged(current, updated)) {
          return undefined;
        }
        if (latestSession.current !== current) return latestSession.current?.accessToken;
        latestSession.current = updated;
        updateView({ email: updated.email, needsEmailVerification: updated.needsEmailVerification });
        return updated.accessToken;
      } catch (cause) {
        if (cause instanceof AuthError && cause.status === 401) {
          await changeAuthSession(async () => {
            if (active() && !signingOut.current && scope.current === previous && latestSession.current === current) {
              await clearSession(previous, true);
            }
          }).catch(() => {
            updateView({ sessionError: 'Could not clear your saved session. Try again.' });
          });
        }
        return undefined;
      }
    })();
    refresh = { id, task };
    void task.finally(() => {
      if (refresh?.task === task) refresh = undefined;
    });
    return task;
  }

  return setApiAuthAdapter({
    isCurrent: (id) => active() && !signingOut.current && scope.current?.id === id,
    async getAccessToken(id) {
      if (!active() || signingOut.current || scope.current?.id !== id) return undefined;
      const current = latestSession.current;
      if (!current) return undefined;
      if (!accessTokenNeedsRefresh(current.expiresAt)) return current.accessToken;
      return renew(id, current.accessToken);
    },
    refreshAccessToken(id) {
      return renew(id, latestSession.current?.accessToken);
    },
  });
}

export function createSessionRestore({ active, scope, signingOut, authAttempt, sessionStorage, applySession, updateView }:
  Lifecycle & {
    authAttempt: RefObject<number>;
    sessionStorage: SessionStorage;
    applySession: (session: KratosSession, current: () => boolean) => Promise<SessionScope | null>;
  }) {
  const changeAuthSession = sessionStorage.change;
  let restoring: Promise<void> | undefined;

  function restoreStoredSession() {
    restoring ??= restore().finally(() => { restoring = undefined; });
    return restoring;
  }

  async function restore() {
    const attempt = authAttempt.current;
    const canRestore = () => active() && scope.current === null && !signingOut.current && authAttempt.current === attempt;
    if (!canRestore()) return;
    try {
      const stored = await changeAuthSession(async () => canRestore() ? sessionStorage.read() : null);
      if (!canRestore()) return;
      if (!stored) {
        const pending = await pendingSignOuts();
        if (!canRestore()) return;
        updateView({ signOutUnconfirmed: pending.entries.length > 0 || pending.unreadable, sessionError: undefined, loading: false });
        return;
      }
      const next = await exchangeSessionToken(stored);
      await changeAuthSession(async () => {
        await applySession(next, canRestore);
      });
    } catch (cause) {
      if (!canRestore()) return;
      if (cause instanceof AuthError && cause.status === 401) {
        await changeAuthSession(async () => {
          if (!canRestore()) return;
          let sessionError: string | undefined;
          try {
            await sessionStorage.clear();
          } catch {
            sessionError = 'Could not clear your saved session. Try again.';
          }
          if (canRestore()) updateView({ sessionError, loading: false });
        });
      } else {
        updateView({ sessionError: 'Could not open your saved session.', loading: false });
      }
    }
  }

  return restoreStoredSession;
}

export async function signOutSession({ previous, deleted, latestSession, sessionStorage, scope, authAttempt,
  signingOut, clearLocalSession, updateView }: Omit<Lifecycle, 'active'> & {
    previous: SessionScope | null;
    deleted: boolean;
    latestSession: RefObject<KratosSession | undefined>;
    sessionStorage: SessionStorage;
    authAttempt: RefObject<number>;
    clearLocalSession: RefObject<((expected: SessionScope | null) => Promise<void>) | undefined>;
  }) {
  const session = latestSession.current;
  let opaqueToken = session?.opaqueToken;
  let marker = deleted ? undefined : session?.marker;
  signingOut.current = true;
  authAttempt.current += 1;
  try {
    await sessionStorage.change(async () => {
      if (!previous) opaqueToken = await sessionStorage.read().catch(() => undefined) ?? undefined;
      if (!previous && opaqueToken && !deleted) marker = await lastSessionMarker().catch(() => undefined);
      if (marker) await markSignOut(marker);
      try {
        await clearLocalSession.current?.(previous);
      } catch (error) {
        if (marker) await finishSignOut(marker).catch(() => {});
        throw error;
      }
      if (deleted && previous) await clearPendingSignOuts(previous.accountId).catch(() => {});
    });
  } catch {
    updateView({ sessionError: 'Could not clear your saved session. Try signing out again.' });
    throw new Error('Could not clear the session from this device.');
  } finally {
    signingOut.current = false;
  }
  if (session || opaqueToken) {
    const signedOutAttempt = authAttempt.current;
    void revokeSignedOutSession(opaqueToken, session).then(async (revoked) => {
      if (revoked && marker) await finishSignOut(marker).catch(() => {});
      if (!revoked && !scope.current && authAttempt.current === signedOutAttempt) updateView({ signOutUnconfirmed: true });
    });
  }
}
