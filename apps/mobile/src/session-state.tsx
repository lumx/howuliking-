import { createSessionRestore, installSessionAuth, signOutSession } from '@/session-auth';
import Constants from 'expo-constants';
import { accountOperations, submitCodeChallenge, type EmailChangeFlow, type EmailVerificationFlow,
  type DeletionFlow } from '@/features/account/account-operations';
import { isReviewAddress, validReviewPassword } from '@/store-review';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { ResponseError, type DataExportStatus } from '@howuliking/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';

import { api, type Person, termsVersion } from '@/api';
import {
  authBaseUrl,
  AuthError,
  CodeVerificationError,
  exchangeSessionToken,
  getFlow,
  isAuthRateLimit,
  postFlow,
  providerError,
  type KratosSession,
} from '@/auth-flow';
import { demoMode, demoStore } from './demo-runtime';
import { clearAuthenticatedImageCache } from '@/media';
import { unregisterPushDevice } from '@/push';
import { cleanInterruptedPhotoUploads } from '@/features/rounds/round-draft';
import { clearPendingSignOuts, finishSignOut, hasTransientSignOut, pendingSignOuts, rememberSession } from './pending-sign-out';
import { createSessionStorage } from '@/session-storage';
import { accountChanged, clearFlowRefs, sessionIdentityChanged } from '@/session-lifecycle';

import { clearCrashCorrelation } from '@/crash-correlation';
import { stopDiagnosticSharing } from '@/diagnostic-events';

export { AuthError, CodeVerificationError, isAuthRateLimit, registrationAvailable } from '@/auth-flow';

const demoSessionKey = 'hul-user';
// Keep existing disposable credentials out of Local builds connected to the invited site.
const storageSuffix = Constants.expoConfig?.extra?.profile === 'local' && authBaseUrl?.startsWith('https:')
  ? '.workstation' : '';
const sessionStorageKey = 'howuliking.kratos.session' + storageSuffix;
const installationMarkerKey = 'howuliking.auth.installation' + storageSuffix;
const sessionStorage = createSessionStorage({
  read: () => SecureStore.getItemAsync(sessionStorageKey),
  write: (token) => SecureStore.setItemAsync(sessionStorageKey, token, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }),
  clear: async () => {
    await SecureStore.deleteItemAsync(sessionStorageKey);
    await rememberSession().catch(() => {});
  },
}, Platform.OS === 'ios' ? {
  read: () => AsyncStorage.getItem(installationMarkerKey),
  write: async (version) => {
    await clearPendingSignOuts();
    await AsyncStorage.setItem(installationMarkerKey, version);
  },
} : undefined);
const changeAuthSession = sessionStorage.change;

export type AuthMode = 'sign-in' | 'sign-up';

export type SessionContextValue = {
  user: Person | null;
  accountBoundary: number;
  sessionId?: string;
  providerSessionId?: string;
  sessionAccountId?: string;
  email?: string;
  loading: boolean;
  sessionError?: string;
  signOutUnconfirmed: boolean;
  signOutRetryInMemory: boolean;
  dismissSignOutWarning: () => void;
  demoMode: boolean;
  codeRequestCoolingDown: boolean;
  requestCode: (email: string, mode?: AuthMode) => Promise<void>;
  cancelCode: () => void;
  verifyCode: (email: string, code: string, mode?: AuthMode) => Promise<void>;
  completeProfile: (displayName: string, username: string, avatarId?: string | null) => Promise<void>;
  acceptTerms: () => Promise<void>;
  needsEmailVerification: boolean;
  resendEmailVerification: (address: string) => Promise<void>;
  requestEmailChange: (email: string) => Promise<void>;
  verifyEmailChange: (email: string, code: string, phase: 'current' | 'verification') => Promise<'invalid' | 'verified' | 'request-new-code'>;
  requestDeletionCode: () => Promise<void>;
  verifyAndDelete: (code: string) => Promise<void>;
  requestExportCode: () => Promise<void>;
  verifyAndRequestExport: (code: string) => Promise<DataExportStatus>;
  reloadProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};
const SessionContext = createContext<SessionContextValue | null>(null);

async function profileForSession(sessionId: string, accountId: string): Promise<Person> {
  try {
    return await api.me(sessionId);
  } catch (cause) {
    if (cause instanceof ResponseError && cause.response.status === 404) {
      return { id: accountId, username: '', displayName: '' };
    }
    throw cause;
  }
}

export type SessionScope = { id: string; accountId: string; providerId: string };
export type FlowRef = { id: string; email: string; mode?: AuthMode; verifiedToken?: string };
type SessionViewState = {
  user: Person | null;
  needsEmailVerification: boolean;
  email?: string;
  loading: boolean;
  sessionError?: string;
  signOutUnconfirmed: boolean;
  session?: SessionScope | 'demo:me';
  accountBoundary: number;
};
type SessionViewAction =
  | { type: 'update'; fields: Partial<Omit<SessionViewState, 'accountBoundary'>> }
  | { type: 'switchAccount' }
  | { type: 'signedOut' }
  | { type: 'termsAccepted'; accountId: string };

function initialSessionView(loading: boolean): SessionViewState {
  return { user: null, needsEmailVerification: false, loading, signOutUnconfirmed: false, accountBoundary: 0 };
}

function sessionViewReducer(state: SessionViewState, action: SessionViewAction): SessionViewState {
  switch (action.type) {
    case 'update': return { ...state, ...action.fields };
    case 'switchAccount': return { ...state, user: null, loading: true, accountBoundary: state.accountBoundary + 1 };
    case 'signedOut': return { ...initialSessionView(false), accountBoundary: state.accountBoundary + 1 };
    case 'termsAccepted': return state.user?.id === action.accountId
      ? { ...state, user: { ...state.user, acceptedTermsVersion: termsVersion } } : state;
  }
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [view, dispatchView] = useReducer(sessionViewReducer, Boolean(demoMode || authBaseUrl), initialSessionView);
  const { user, needsEmailVerification, email, loading, sessionError, signOutUnconfirmed, session, accountBoundary } = view;
  const updateView = useCallback((fields: Partial<Omit<SessionViewState, 'accountBoundary'>>) =>
    dispatchView({ type: 'update', fields }), []);
  const sessionId = typeof session === 'string' ? session : session?.id;
  const providerSessionId = typeof session === 'object' ? session.providerId : undefined;
  const sessionAccountId = typeof session === 'object' ? session.accountId : undefined;
  const [codeRequestRetryAt, setCodeRequestRetryAt] = useState<number>();
  const scope = useRef<SessionScope>(null);
  const signingOut = useRef(false);
  const latestSession = useRef<KratosSession>(undefined);
  const restoreSession = useRef<() => Promise<void>>(undefined);
  const applySessionRef = useRef<((session: KratosSession, isCurrent?: () => boolean) => Promise<SessionScope | null>) | undefined>(undefined);
  const clearLocalSession = useRef<((expected: SessionScope | null) => Promise<void>) | undefined>(undefined);
  const authFlow = useRef<FlowRef>(undefined);
  const authAttempt = useRef(0);
  const deletionFlow = useRef<DeletionFlow>(undefined);
  const exportFlow = useRef<DeletionFlow>(undefined);
  const emailCurrentFlow = useRef<EmailChangeFlow>(undefined);
  const emailVerificationFlow = useRef<EmailVerificationFlow>(undefined);
  const cancelCode = useCallback(() => {
    authAttempt.current += 1;
    authFlow.current = undefined;
  }, []);

  const restoreDemo = useCallback((active: () => boolean = () => true) => {
    // A profile reload can overlap sign-out or a new demo sign-in. Keep the
    // storage result tied to the auth attempt that started it so an older
    // read cannot restore a session after the account boundary changed.
    const attempt = authAttempt.current;
    const current = () => active() && authAttempt.current === attempt;
    return demoStore.load().then(async saved => {
      const marker = await AsyncStorage.getItem(demoSessionKey);
      if (!current()) return;
      const profile = marker ? saved.profile ?? JSON.parse(marker) as Person : null;
      if (profile && !saved.profile) {
        await demoStore.update(current => current.profile ? current : { ...current, profile });
      }
      if (current()) {
        updateView({ user: profile, session: profile ? 'demo:me' : undefined });
      }
    }).catch(() => {
      if (current()) updateView({ sessionError: 'Couldn’t open your saved demo data. Try again.' });
    }).finally(() => {
      if (current()) updateView({ loading: false });
    });
  }, [updateView]);

  useEffect(() => {
    if (codeRequestRetryAt === undefined) return;
    const deadline = codeRequestRetryAt;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function releaseWhenDue() {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        timer = setTimeout(releaseWhenDue, Math.min(remaining, 2_147_483_647));
      } else {
        setCodeRequestRetryAt((current) => current === deadline ? undefined : current);
      }
    }
    releaseWhenDue();
    return () => clearTimeout(timer);
  }, [codeRequestRetryAt]);

  useEffect(() => {
    clearAuthenticatedImageCache();
    void cleanInterruptedPhotoUploads().catch(() => {});
    let active = true;
    if (demoMode) {
      void restoreDemo(() => active);
      return () => { active = false; };
    }
    if (!authBaseUrl) return;

    const releaseApiAuth = installSessionAuth({
      active: () => active, scope, latestSession, signingOut, updateView, changeAuthSession, clearSession,
    });

    const recovering = new Set<string>();
    async function finishPreviousSignOuts(current: SessionScope) {
      if (recovering.has(current.id)) return;
      recovering.add(current.id);
      let failed = false;
      try {
        const pending = await pendingSignOuts();
        failed = pending.unreadable;
        for (const marker of pending.entries) {
          if (!active || scope.current !== current || signingOut.current) return;
          if (marker.accountId !== current.accountId || marker.providerId === current.providerId) continue;
          try {
            await api.revokePreviousSession(current.id, marker.providerId);
            await finishSignOut(marker);
          } catch {
            failed = true;
          }
        }
      } catch {
        failed = true;
      } finally {
        recovering.delete(current.id);
        if (active && scope.current === current && !signingOut.current) updateView({ signOutUnconfirmed: failed });
      }
    }

    async function applySession(next: KratosSession, isCurrent = () => true) {
      if (!active || signingOut.current || !isCurrent()) return null;
      const previousSession = latestSession.current;
      try {
        // Never associate a replacement credential with the prior session's marker.
        if (previousSession?.opaqueToken !== next.opaqueToken) await rememberSession();
        await sessionStorage.write(next.opaqueToken);
        await rememberSession(next.marker).catch(() => {});
      } catch {
        throw new Error('Could not save your session. Request a new code and try again.');
      }
      if (!active || signingOut.current) return null;
      if (!isCurrent()) {
        if (previousSession) await sessionStorage.write(previousSession.opaqueToken);
        else await sessionStorage.clear();
        await rememberSession(previousSession?.marker).catch(() => {});
        return null;
      }
      const previous = scope.current;
      const previousToken = latestSession.current?.accessToken;
      if (previousToken && previous && (previous.accountId !== next.accountId || previous.providerId !== next.providerId)) {
        void unregisterPushDevice(previous.accountId, previous.providerId, previousToken).catch(() => {});
      }
      latestSession.current = next;
      const scopeChanged = sessionIdentityChanged(previous, next);
      if (scopeChanged) {
        clearAuthenticatedImageCache();
        stopDiagnosticSharing();
        clearCrashCorrelation();
        scope.current = { id: randomUUID(), accountId: next.accountId, providerId: next.providerId };
        updateView({ session: scope.current });
      }
      updateView({ email: next.email, needsEmailVerification: next.needsEmailVerification });
      if (previous && accountChanged(previous, next)) {
        clearFlowRefs(emailCurrentFlow, emailVerificationFlow, deletionFlow, exportFlow);
        dispatchView({ type: 'switchAccount' });
      }
      const current = scope.current;
      if (!current || (!scopeChanged && previous)) return current;
      updateView({ ...(!previous && { loading: true }), sessionError: undefined, signOutUnconfirmed: false });
      void finishPreviousSignOuts(current);
      setTimeout(() => {
        if (!active || scope.current !== current) return;
        void profileForSession(current.id, next.accountId).then((profile) => {
          if (active && scope.current === current) updateView({ user: profile });
        }).catch(() => {
          if (active && scope.current === current) updateView({ sessionError: 'Could not load your profile.' });
        }).finally(() => {
          if (active && scope.current === current) updateView({ loading: false });
        });
      }, 0);
      return current;
    }
    applySessionRef.current = applySession;

    async function clearSession(expected: SessionScope | null, revoked = false) {
      if (scope.current !== expected) return;
      let storageError: unknown;
      try {
        await sessionStorage.clear();
      } catch (cause) {
        if (!revoked) throw cause;
        storageError = cause;
      }
      if (!active || scope.current !== expected) return;
      stopDiagnosticSharing();
      clearCrashCorrelation();
      scope.current = null;
      latestSession.current = undefined;
      dispatchView({ type: 'signedOut' });
      clearAuthenticatedImageCache();
      authAttempt.current += 1;
      clearFlowRefs(authFlow, deletionFlow, exportFlow, emailCurrentFlow, emailVerificationFlow);
      if (storageError) throw storageError;
    }
    clearLocalSession.current = clearSession;

    const restoreStoredSession = createSessionRestore({
      active: () => active, scope, signingOut, authAttempt, sessionStorage, applySession, updateView,
    });
    restoreSession.current = restoreStoredSession;
    void restoreStoredSession();
    const state = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      if (scope.current) void finishPreviousSignOuts(scope.current);
      else void restoreStoredSession();
    });
    return () => {
      active = false;
      state.remove();
      restoreSession.current = undefined;
      applySessionRef.current = undefined;
      clearLocalSession.current = undefined;
      releaseApiAuth();
    };
  }, [updateView, restoreDemo]);

  const value = useMemo<SessionContextValue>(() => {
    function requireCurrent(expected: SessionScope | null) {
      if (!expected || scope.current !== expected || signingOut.current) {
        throw new Error('Your session changed. Try again.');
      }
      return expected;
    }

    async function signOut(expected: SessionScope | null, deleted = false) {
      if (demoMode) {
        await AsyncStorage.removeItem(demoSessionKey);
        authAttempt.current += 1;
        dispatchView({ type: 'signedOut' });
        return;
      }
      if (!authBaseUrl || signingOut.current || scope.current !== expected || (!expected && !sessionError)) return;
      await signOutSession({
        previous: expected, deleted, latestSession, sessionStorage, scope, authAttempt,
        signingOut, clearLocalSession, updateView,
      });
    }

    const account = () => accountOperations({
        user, sessionId, email, scope, latestSession, emailCurrentFlow, emailVerificationFlow, deletionFlow, exportFlow,
        requireCurrent, applySessionRef, changeAuthSession, updateView, signOut,
    });
    return {
      user,
      accountBoundary,
      sessionId,
      providerSessionId,
      sessionAccountId,
      email,
      needsEmailVerification,
      loading,
      sessionError,
      signOutUnconfirmed,
      signOutRetryInMemory: signOutUnconfirmed && hasTransientSignOut(sessionAccountId),
      dismissSignOutWarning: () => updateView({ signOutUnconfirmed: false }),
      demoMode,
      codeRequestCoolingDown: codeRequestRetryAt !== undefined,
      async requestCode(nextEmail, mode: AuthMode = 'sign-in') {
        if (demoMode) return;
        if (codeRequestRetryAt !== undefined && codeRequestRetryAt > Date.now()) {
          throw new AuthError(429, 'Please wait before trying again.', codeRequestRetryAt);
        }
        const attempt = ++authAttempt.current;
        const address = nextEmail.trim().toLowerCase();
        const review = isReviewAddress(address);
        if (review && mode !== 'sign-in') throw new Error('Use Sign in for review accounts.');
        const path = `/self-service/${mode === 'sign-up' ? 'registration' : 'login'}`;
        const payload = mode === 'sign-up'
          ? { method: 'code', traits: { email: address } }
          : { method: 'code', identifier: address };
        try {
          const flow = await getFlow(`${path}/api`);
          if (attempt !== authAttempt.current) throw new Error('Your sign-in request changed. Try again.');
          if (!review) await submitCodeChallenge(`${path}?flow=${encodeURIComponent(flow.id)}`, payload, undefined, mode === 'sign-in');
          if (attempt !== authAttempt.current) throw new Error('Your sign-in request changed. Try again.');
          authFlow.current = { id: flow.id, email: address, mode };
        } catch (cause) {
          if (attempt === authAttempt.current && isAuthRateLimit(cause) && cause.retryAt !== undefined && cause.retryAt > Date.now()) {
            setCodeRequestRetryAt(cause.retryAt);
          }
          throw cause;
        }
      },
      cancelCode,
      async verifyCode(address, code, mode = 'sign-in') {
        if (demoMode) {
          const attempt = ++authAttempt.current;
          const profile = (await demoStore.load()).profile ?? { id: 'me', username: '', displayName: '' };
          if (attempt !== authAttempt.current) return;
          await AsyncStorage.setItem(demoSessionKey, JSON.stringify(profile));
          if (attempt === authAttempt.current) updateView({ user: profile, session: 'demo:me', loading: false });
          return;
        }
        const review = isReviewAddress(address);
        if (review && (mode !== 'sign-in' || !validReviewPassword(code))) throw new Error('Enter the reviewer password.');
        if (!review && !/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const attempt = ++authAttempt.current;
        const expected = scope.current;
        const normalized = address.trim().toLowerCase();
        const flow = authFlow.current;
        if (!flow || flow.email !== normalized || flow.mode !== mode) {
          throw new CodeVerificationError(review ? 'Restart reviewer sign-in.' : 'Request a new code.');
        }
        const isCurrent = () => attempt === authAttempt.current && scope.current === expected && !signingOut.current;
        if (!flow.verifiedToken) {
          const payload = review ? { method: 'password', identifier: normalized, password: code }
            : mode === 'sign-up'
            ? { method: 'code', traits: { email: normalized }, code }
            : { method: 'code', identifier: normalized, code };
          const { response, body } = await postFlow(`/self-service/${mode === 'sign-up' ? 'registration' : 'login'}?flow=${encodeURIComponent(flow.id)}`, payload);
          if (!response.ok || typeof body.session_token !== 'string') {
            if ([400, 404, 410, 422].includes(response.status)) {
              if (review) throw new CodeVerificationError('Check the reviewer email and password or restart sign-in.', false, true);
              throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.', false, true);
            }
            throw providerError(response, body);
          }
          if (!isCurrent()) throw new CodeVerificationError('Your sign-in request changed. Try again.');
          flow.verifiedToken = body.session_token;
        }
        try {
          const next = await exchangeSessionToken(flow.verifiedToken);
          if (review && next.email !== normalized) throw new AuthError(403);
          await changeAuthSession(async () => {
            if (!await applySessionRef.current?.(next, isCurrent)) throw new Error('Sign-in changed.');
            authFlow.current = undefined;
          });
        } catch (cause) {
          if (!isCurrent()) throw new CodeVerificationError('Your sign-in request changed. Try again.');
          if (cause instanceof AuthError && [401, 403].includes(cause.status)) {
            authFlow.current = undefined;
            throw new CodeVerificationError(review ? 'Restart reviewer sign-in.' : 'Your sign-in session expired. Request a new code.');
          }
          throw new CodeVerificationError(review ? 'Try continuing sign-in in a moment.' : 'Your code was accepted. Try continuing sign-in in a moment.', true);
        }
      },
      async acceptTerms() {
        if (demoMode) return;
        const current = scope.current;
        if (!sessionId || current?.id !== sessionId) throw new Error('Your session expired. Sign in again.');
        await api.acceptTerms(sessionId);
        requireCurrent(current);
        dispatchView({ type: 'termsAccepted', accountId: current.accountId });
      },
      async completeProfile(displayName, username, avatarId) {
        const profile = {
          id: user?.id ?? 'me',
          username: username.replace(/^@/, '').toLowerCase(),
          displayName,
          avatarId,
        };
        if (demoMode) {
          const saved = { ...profile, avatarId: avatarId === undefined ? user?.avatarId : avatarId };
          await demoStore.update(current => ({ ...current, profile: saved }));
          updateView({ user: saved });
          const previous = user?.avatarId;
          if (previous && previous !== saved.avatarId) {
            void import('@/demo-photos').then(({ deleteDemoAvatar }) => deleteDemoAvatar(previous)).catch(() => {});
          }
          return;
        }
        const current = scope.current;
        if (!sessionId || current?.id !== sessionId) throw new Error('Your session expired. Sign in again.');
        const saved = await api.updateMe(profile, sessionId);
        requireCurrent(current);
        updateView({ user: saved });
      },
      requestEmailChange: (address) => account().requestEmailChange(address),
      resendEmailVerification: (address) => account().resendEmailVerification(address),
      verifyEmailChange: (address, code, phase) => account().verifyEmailChange(address, code, phase),
      requestDeletionCode: () => account().requestDeletionCode(),
      requestExportCode: () => account().requestExportCode(),
      verifyAndRequestExport: (code) => account().verifyAndRequestExport(code),
      verifyAndDelete: (code) => account().verifyAndDelete(code),
      async reloadProfile() {
        if (demoMode) {
          updateView({ loading: true, sessionError: undefined });
          await restoreDemo();
          return;
        }
        const current = scope.current;
        if (!current) {
          await restoreSession.current?.();
          return;
        }
        updateView({ loading: true, sessionError: undefined });
        try {
          const profile = await profileForSession(current.id, current.accountId);
          if (scope.current === current) updateView({ user: profile });
        } catch {
          if (scope.current === current) updateView({ sessionError: 'Could not load your profile.' });
        } finally {
          if (scope.current === current) updateView({ loading: false });
        }
      },
      signOut: () => signOut(scope.current?.id === sessionId ? scope.current : null),
    };
  }, [updateView, accountBoundary, cancelCode, codeRequestRetryAt, email, needsEmailVerification, loading, providerSessionId,
    restoreDemo, sessionAccountId, sessionError, sessionId, signOutUnconfirmed, user]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('SessionProvider is missing');
  return context;
}
