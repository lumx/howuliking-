import { clearTemplateDrafts } from './features/templates/library/template-recovery';
import { isReviewAddress, validReviewPassword } from '@/store-review';
import { clearPhoneTemplates } from './features/templates/phone-templates';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { ResponseError, type DataExportStatus } from '@howuliking/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { encryptedStorage } from '@/secure-local-storage';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';

import { api, type Person, setApiAuthAdapter, termsVersion } from '@/api';
import {
  authBaseUrl,
  AuthError,
  CodeVerificationError,
  exchangeSessionToken,
  getFlow,
  isAuthRateLimit,
  postFlow,
  providerError,
  revokeSignedOutSession,
  type AuthJson,
  type KratosSession,
} from '@/auth-flow';
import { demoMode, demoStore } from './demo-runtime';
import { clearAuthenticatedImageCache } from '@/media';
import { clearDeletedPushDevices, unregisterPushDevice } from '@/push';
import { inviteStoragePrefix } from '@/features/rounds/pending-invites';
import { roundCelebrationStoragePrefix } from '@/features/voting/round-celebration';
import { clearPendingBallots } from '@/features/voting/pending-ballot';
import { pendingGroupAttempts } from '@/group-attempt';
import { reportStoragePrefix } from '@/report-submission';
import { cleanInterruptedPhotoUploads, clearPendingRoundUpload, clearRoundDraft, roundReceiptStorageKey } from '@/features/rounds/round-draft';
import { clearPendingSignOuts, finishSignOut, hasTransientSignOut, lastSessionMarker, markSignOut, pendingSignOuts, rememberSession } from './pending-sign-out';
import { createSessionStorage } from '@/session-storage';

import { clearCrashCorrelation } from '@/crash-correlation';
import { stopDiagnosticSharing } from '@/diagnostic-events';

export { AuthError, CodeVerificationError, isAuthRateLimit, registrationAvailable } from '@/auth-flow';

const demoSessionKey = 'hul-user';
const sessionStorageKey = 'howuliking.kratos.session';
const installationMarkerKey = 'howuliking.auth.installation';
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

type SessionContextValue = {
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

type SessionScope = { id: string; accountId: string; providerId: string };
type FlowRef = { id: string; email: string; mode?: AuthMode; verifiedToken?: string };
type EmailChangeFlow = FlowRef & { nextEmail: string; settingsAttempted?: boolean };
type EmailVerificationFlow = FlowRef & { checkBeforeRetry?: boolean; codeAccepted?: boolean };
type DeletionFlow = FlowRef & { freshSession?: KratosSession };

async function verifyRefreshCode(flow: FlowRef, code: string, opaqueToken: string) {
  if (flow.verifiedToken) return flow.verifiedToken;
  const review = isReviewAddress(flow.email);
  const payload = review ? { method: 'password', identifier: flow.email, password: code }
    : { method: 'code', identifier: flow.email, code };
  const { response, body } = await postFlow(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, payload, opaqueToken);
  if (!response.ok || typeof body.session_token !== 'string') {
    if ([400, 404, 410, 422].includes(response.status)) {
      if (review) throw new CodeVerificationError('Check your reviewer password or restart verification.', false, true);
      throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.', false, true);
    }
    throw providerError(response, body);
  }
  flow.verifiedToken = body.session_token;
  return flow.verifiedToken;
}

async function submitCodeChallenge(path: string, payload: AuthJson, sessionToken?: string, genericLogin = false) {
  const { response, body } = await postFlow(path, payload, sessionToken);
  if (response.ok) return body;
  // Kratos deliberately returns 400/state=sent_email after dispatching a
  // code. Login also treats account-not-found responses generically so the
  // mobile UI cannot enumerate accounts.
  if (response.status === 400 && body.state === 'sent_email') return body;
  if (genericLogin && [400, 404, 422].includes(response.status)) return body;
  throw providerError(response, body);
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<Person | null>(null);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [email, setEmail] = useState<string>();
  const [loading, setLoading] = useState(Boolean(demoMode || authBaseUrl));
  const [sessionError, setSessionError] = useState<string>();
  const [signOutUnconfirmed, setSignOutUnconfirmed] = useState(false);
  const [session, setSession] = useState<SessionScope | 'demo:me'>();
  const sessionId = typeof session === 'string' ? session : session?.id;
  const providerSessionId = typeof session === 'object' ? session.providerId : undefined;
  const sessionAccountId = typeof session === 'object' ? session.accountId : undefined;
  const [accountBoundary, setAccountBoundary] = useState(0);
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

  const restoreDemo = useCallback((active: () => boolean = () => true) =>
    demoStore.load().then(async saved => {
      const marker = await AsyncStorage.getItem(demoSessionKey);
      const profile = marker ? saved.profile ?? JSON.parse(marker) as Person : null;
      if (profile && !saved.profile) {
        await demoStore.update(current => current.profile ? current : { ...current, profile });
      }
      if (active()) {
        setUser(profile);
        setSession(profile ? 'demo:me' : undefined);
      }
    }).catch(() => {
      if (active()) setSessionError('Couldn’t open your saved demo data. Try again.');
    }).finally(() => {
      if (active()) setLoading(false);
    }), []);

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

    let refresh: { id: string; task: Promise<string | undefined> } | undefined;

    function renew(id: string, rejectedToken?: string) {
      if (refresh?.id === id) return refresh.task;
      const task = (async () => {
        const previous = scope.current;
        const current = latestSession.current;
        if (!active || signingOut.current || previous?.id !== id || !current) return undefined;
        if (rejectedToken && current.accessToken !== rejectedToken) return current.accessToken;
        try {
          const updated = await exchangeSessionToken(current.opaqueToken);
          if (!active || signingOut.current || scope.current !== previous || updated.accountId !== current.accountId
              || updated.providerId !== current.providerId) {
            return undefined;
          }
          if (latestSession.current !== current) return latestSession.current?.accessToken;
          latestSession.current = updated;
          setEmail(updated.email);
          setNeedsEmailVerification(updated.needsEmailVerification);
          return updated.accessToken;
        } catch (cause) {
          if (cause instanceof AuthError && cause.status === 401) {
            await changeAuthSession(async () => {
              if (active && !signingOut.current && scope.current === previous && latestSession.current === current) {
                await clearSession(previous, true);
              }
            }).catch(() => {
              setSessionError('Could not clear your saved session. Try again.');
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

    const releaseApiAuth = setApiAuthAdapter({
      isCurrent: (id) => active && !signingOut.current && scope.current?.id === id,
      async getAccessToken(id) {
        if (!active || signingOut.current || scope.current?.id !== id) return undefined;
        const current = latestSession.current;
        if (!current) return undefined;
        if (current.expiresAt > Math.floor(Date.now() / 1000) + 30) return current.accessToken;
        return renew(id, current.accessToken);
      },
      refreshAccessToken(id) {
        return renew(id, latestSession.current?.accessToken);
      },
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
        if (active && scope.current === current && !signingOut.current) setSignOutUnconfirmed(failed);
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
      const scopeChanged = previous?.accountId !== next.accountId || previous.providerId !== next.providerId;
      if (scopeChanged) {
        clearAuthenticatedImageCache();
        stopDiagnosticSharing();
        clearCrashCorrelation();
        scope.current = { id: randomUUID(), accountId: next.accountId, providerId: next.providerId };
        setSession(scope.current);
      }
      setEmail(next.email);
      setNeedsEmailVerification(next.needsEmailVerification);
      if (previous && previous.accountId !== next.accountId) {
        emailCurrentFlow.current = undefined;
        emailVerificationFlow.current = undefined;
        deletionFlow.current = undefined;
        exportFlow.current = undefined;
        setUser(null);
        setAccountBoundary((value) => value + 1);
      }
      const current = scope.current;
      if (!current || (!scopeChanged && previous)) return current;
      if (!previous || previous.accountId !== next.accountId) setLoading(true);
      setSessionError(undefined);
      setSignOutUnconfirmed(false);
      void finishPreviousSignOuts(current);
      setTimeout(() => {
        if (!active || scope.current !== current) return;
        void profileForSession(current.id, next.accountId).then((profile) => {
          if (active && scope.current === current) setUser(profile);
        }).catch(() => {
          if (active && scope.current === current) setSessionError('Could not load your profile.');
        }).finally(() => {
          if (active && scope.current === current) setLoading(false);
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
      setSession(undefined);
      setEmail(undefined);
      setNeedsEmailVerification(false);
      setUser(null);
      setSessionError(undefined);
      setSignOutUnconfirmed(false);
      setLoading(false);
      setAccountBoundary((value) => value + 1);
      clearAuthenticatedImageCache();
      authAttempt.current += 1;
      authFlow.current = undefined;
      deletionFlow.current = undefined;
      exportFlow.current = undefined;
      emailCurrentFlow.current = undefined;
      emailVerificationFlow.current = undefined;
      if (storageError) throw storageError;
    }
    clearLocalSession.current = clearSession;

    let restoring: Promise<void> | undefined;

    function restoreStoredSession() {
      restoring ??= restore().finally(() => { restoring = undefined; });
      return restoring;
    }

    async function restore() {
      const attempt = authAttempt.current;
      const canRestore = () => active && !scope.current && !signingOut.current && authAttempt.current === attempt;
      if (!canRestore()) return;
      try {
        const stored = await changeAuthSession(async () => canRestore() ? sessionStorage.read() : null);
        if (!canRestore()) return;
        if (!stored) {
          const pending = await pendingSignOuts();
          if (!canRestore()) return;
          setSignOutUnconfirmed(pending.entries.length > 0 || pending.unreadable);
          setSessionError(undefined);
          setLoading(false);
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
            try {
              await sessionStorage.clear();
              setSessionError(undefined);
            } catch {
              setSessionError('Could not clear your saved session. Try again.');
            }
            setLoading(false);
          });
        } else {
          setSessionError('Could not open your saved session.');
          setLoading(false);
        }
      }
    }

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
  }, [restoreDemo]);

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
        setUser(null);
        setSession(undefined);
        setAccountBoundary((value) => value + 1);
        return;
      }
      if (!authBaseUrl || signingOut.current || scope.current !== expected || (!expected && !sessionError)) return;
      const previous = expected;
      const session = latestSession.current;
      let opaqueToken = session?.opaqueToken;
      let marker = deleted ? undefined : session?.marker;
      signingOut.current = true;
      authAttempt.current += 1;
      try {
        await changeAuthSession(async () => {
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
        setSessionError('Could not clear your saved session. Try signing out again.');
        throw new Error('Could not clear the session from this device.');
      } finally {
        signingOut.current = false;
      }
      if (session || opaqueToken) {
        const signedOutAttempt = authAttempt.current;
        void revokeSignedOutSession(opaqueToken, session).then(async (revoked) => {
          if (revoked && marker) await finishSignOut(marker).catch(() => {});
          if (!revoked && !scope.current && authAttempt.current === signedOutAttempt) setSignOutUnconfirmed(true);
        });
      }
    }

    async function requestPrivacyCode(target: typeof deletionFlow, purpose?: 'gdpr-data-download') {
      if (demoMode) return;
      const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
      const current = latestSession.current;
      if (!current || !email) throw new Error('Your session expired. Sign in again.');
      const path = '/self-service/login/api?refresh=true';
      const flow = await getFlow(purpose ? `${path}&purpose=${purpose}` : path, current.opaqueToken);
      requireCurrent(expected);
      if (isReviewAddress(email)) {
        if (purpose) throw new Error('Review accounts have no delivery inbox.');
        if (flow.refresh !== true) throw new Error('Your session expired. Sign in again.');
        target.current = { id: flow.id, email };
        return;
      }
      if (purpose && flow.refresh !== true) throw new Error('Your session expired. Sign in again.');
      await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`,
        { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
      requireCurrent(expected);
      target.current = { id: flow.id, email: email.toLowerCase() };
    }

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
      dismissSignOutWarning: () => setSignOutUnconfirmed(false),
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
          const profile = (await demoStore.load()).profile ?? { id: 'me', username: '', displayName: '' };
          await AsyncStorage.setItem(demoSessionKey, JSON.stringify(profile));
          setUser(profile);
          setSession('demo:me');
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
        setUser((profile) => profile?.id === current.accountId
          ? { ...profile, acceptedTermsVersion: termsVersion }
          : profile);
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
          setUser(saved);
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
        setUser(saved);
      },
      async requestEmailChange(nextEmail) {
        if (isReviewAddress(email) || isReviewAddress(nextEmail)) throw new Error('Review addresses cannot be changed.');
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const current = latestSession.current;
        if (!current || !email) throw new Error('Your session expired. Sign in again.');
        const address = nextEmail.trim().toLowerCase();
        const flow = await getFlow('/self-service/login/api?refresh=true', current.opaqueToken);
        await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
        requireCurrent(expected);
        emailCurrentFlow.current = { id: flow.id, email: email.toLowerCase(), nextEmail: address };
      },
      async resendEmailVerification(address) {
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const current = latestSession.current;
        const normalized = address.trim().toLowerCase();
        if (!current || (emailVerificationFlow.current?.email !== normalized &&
            !(current.needsEmailVerification && current.email === normalized))) {
          throw new Error('Reopen Settings to check your current email address.');
        }
        const flow = await getFlow('/self-service/verification/api', current.opaqueToken);
        await submitCodeChallenge(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`,
          { method: 'code', email: normalized }, current.opaqueToken);
        requireCurrent(expected);
        emailVerificationFlow.current = { id: flow.id, email: normalized };
      },
      async verifyEmailChange(address, code, phase) {
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const normalized = address.trim().toLowerCase();
        const current = latestSession.current;
        if (!current) throw new Error('Your session expired. Sign in again.');
        if (phase === 'current') {
          const change = emailCurrentFlow.current;
          if (change?.email !== normalized) throw new CodeVerificationError('Request a new code for your current email.');
          const token = await verifyRefreshCode(change, code, current.opaqueToken);
          try {
            requireCurrent(expected);
            if (emailCurrentFlow.current !== change) throw new CodeVerificationError('Your email change request changed. Request a new code.');
            const refreshed = await exchangeSessionToken(token);
            if (refreshed.accountId !== current.accountId) {
              emailCurrentFlow.current = undefined;
              throw new CodeVerificationError('Use the code for the account you are signed in to.', false, true);
            }
            const activeScope = await changeAuthSession(async () => {
              requireCurrent(expected);
              return await applySessionRef.current?.(refreshed) ?? null;
            });
            requireCurrent(activeScope);
            if (change.settingsAttempted && refreshed.email === change.nextEmail) {
              emailCurrentFlow.current = undefined;
              return 'request-new-code';
            }
            const settings = await getFlow('/self-service/settings/api', refreshed.opaqueToken);
            requireCurrent(activeScope);
            change.settingsAttempted = true;
            const result = await postFlow(`/self-service/settings?flow=${encodeURIComponent(settings.id)}`, {
              method: 'profile', traits: { email: change.nextEmail },
            }, refreshed.opaqueToken);
            if (!result.response.ok) throw providerError(result.response, result.body);
            requireCurrent(activeScope);
            latestSession.current = { ...refreshed, email: change.nextEmail, needsEmailVerification: true };
            setEmail(change.nextEmail);
            setNeedsEmailVerification(true);
            emailCurrentFlow.current = undefined;
            const verification = result.body.continue_with?.find((item: AuthJson) =>
              item.action === 'show_verification_ui' && item.flow?.verifiable_address === change.nextEmail)?.flow;
            emailVerificationFlow.current = typeof verification?.id === 'string'
              ? { id: verification.id, email: change.nextEmail } : undefined;
            return emailVerificationFlow.current ? 'verified' : 'request-new-code';
          } catch (cause) {
            if (cause instanceof CodeVerificationError) throw cause;
            if (cause instanceof AuthError && [401, 403].includes(cause.status)) {
              if (emailCurrentFlow.current === change) emailCurrentFlow.current = undefined;
              throw new CodeVerificationError('This verification session expired. Request a new code.');
            }
            if (emailCurrentFlow.current !== change) throw new Error('Your account changed. Reopen Settings and try again.');
            throw new CodeVerificationError('Your code was accepted. Continue when your connection is ready.', true);
          }
        }
        const flow = emailVerificationFlow.current;
        if (!flow || flow.email !== normalized) return 'request-new-code';
        const resumeVerification = () => new CodeVerificationError('Your code was accepted. Continue when your connection is ready.', true);
        let updated: KratosSession | undefined;
        if (flow.checkBeforeRetry) {
          try {
            updated = await exchangeSessionToken(current.opaqueToken);
          } catch (cause) {
            if (flow.codeAccepted && !(cause instanceof AuthError && [401, 403].includes(cause.status))) throw resumeVerification();
            throw cause;
          }
        }
        requireCurrent(expected);
        if (!flow.codeAccepted && (updated?.email !== normalized || updated.needsEmailVerification)) {
          flow.checkBeforeRetry = true;
          const { response, body } = await postFlow(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`, {
            method: 'code', code,
          }, current.opaqueToken);
          if (response.status < 500) flow.checkBeforeRetry = false;
          if (!response.ok) {
            if ([400, 404, 410, 422].includes(response.status)) return 'invalid';
            throw providerError(response, body);
          }
          if (body.state !== 'passed_challenge') return 'invalid';
          flow.checkBeforeRetry = true;
          flow.codeAccepted = true;
          try {
            updated = await exchangeSessionToken(current.opaqueToken);
          } catch {
            throw resumeVerification();
          }
        }
        if (!updated || updated.accountId !== current.accountId || updated.email !== normalized || updated.needsEmailVerification) {
          if (flow.codeAccepted) throw resumeVerification();
          return 'invalid';
        }
        try {
          await changeAuthSession(async () => {
            requireCurrent(expected);
            if (emailVerificationFlow.current !== flow) throw new Error('Verification changed.');
            requireCurrent(await applySessionRef.current?.(updated) ?? null);
            emailVerificationFlow.current = undefined;
          });
        } catch {
          throw resumeVerification();
        }
        return 'verified';
      },
      requestDeletionCode: () => requestPrivacyCode(deletionFlow),
      requestExportCode: () => requestPrivacyCode(exportFlow, 'gdpr-data-download'),
      async verifyAndRequestExport(code) {
        const currentScope = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const current = latestSession.current;
        const flow = exportFlow.current;
        if (!current || !email || !flow || flow.email !== email.toLowerCase()) {
          throw new CodeVerificationError('Request a new email code.');
        }
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const token = await verifyRefreshCode(flow, code, current.opaqueToken);
        try {
          const fresh = flow.freshSession ?? await exchangeSessionToken(token);
          requireCurrent(currentScope);
          if (exportFlow.current !== flow || fresh.accountId !== currentScope.accountId) {
            throw new CodeVerificationError('Use the code for the account requesting the download.', false, true);
          }
          flow.freshSession = fresh;
          const result = await api.requestDataExport(currentScope.id, fresh.accessToken);
          requireCurrent(currentScope);
          if (exportFlow.current === flow) exportFlow.current = undefined;
          return result;
        } catch (cause) {
          if (cause instanceof CodeVerificationError) throw cause;
          const status = cause instanceof AuthError ? cause.status : cause instanceof ResponseError ? cause.response.status : 0;
          if (cause instanceof ResponseError && status === 429) {
            exportFlow.current = undefined;
            throw cause;
          }
          if (status === 401 || status === 403) {
            exportFlow.current = undefined;
            throw new CodeVerificationError('This verification session expired. Request a new code.');
          }
          throw new CodeVerificationError('Couldn’t confirm the request. Try again when you’re connected.', true);
        }
      },
      async verifyAndDelete(code) {
        if (!user) throw new Error('Your session expired. Sign in again.');
        let deletedScope = scope.current;
        if (!demoMode) {
          const currentSession = latestSession.current;
          const currentScope = scope.current;
          const flow = deletionFlow.current;
          if (!email || !sessionId || !currentSession || !currentScope || currentScope.id !== sessionId) {
            throw new Error('Your session expired. Sign in again.');
          }
          if (!flow || flow.email !== email.toLowerCase()) throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'Request a new deletion code.');
          if (isReviewAddress(email)) {
            if (!validReviewPassword(code)) throw new Error('Enter the reviewer password.');
          } else if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
          const token = await verifyRefreshCode(flow, code, currentSession.opaqueToken);
          try {
            requireCurrent(currentScope);
            if (deletionFlow.current !== flow) throw new CodeVerificationError('Your deletion request changed. Request a new code.');
            const fresh = flow.freshSession && flow.freshSession.expiresAt > Date.now() / 1000
              ? flow.freshSession : await exchangeSessionToken(token);
            if (fresh.accountId !== user.id || currentScope.accountId !== user.id) {
              deletionFlow.current = undefined;
              throw new CodeVerificationError('Use the code for the account you want to delete.', false, true);
            }
            flow.freshSession = fresh;
            await clearPendingBallots(currentScope.accountId);
            requireCurrent(currentScope);
            await api.deleteAccount(currentScope.id, fresh.accessToken);
          } catch (cause) {
            if (cause instanceof CodeVerificationError) throw cause;
            if (deletionFlow.current !== flow) throw new Error('Your account changed. Reopen Settings and try again.');
            if ((cause instanceof AuthError || cause instanceof ResponseError) &&
                [401, 403].includes(cause instanceof AuthError ? cause.status : cause.response.status)) {
              deletionFlow.current = undefined;
              throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'This verification session expired. Request a new code.');
            }
            throw new CodeVerificationError('Couldn’t confirm account deletion. Try again when you’re connected.', true);
          }
          deletedScope = currentScope;
          deletionFlow.current = undefined;
        }
        try {
          await Promise.all([
            ...(demoMode ? [demoStore.deleteAccount().then(async () => {
              const { clearDemoRoundPhotos } = await import('@/demo-photos');
              clearDemoRoundPhotos();
            })] : []),
            clearDeletedPushDevices(user.id),
            clearPendingRoundUpload(user.id),
            clearRoundDraft(user.id),
            encryptedStorage.removeItem(roundReceiptStorageKey(user.id)),
            pendingGroupAttempts.clear(user.id),
            clearPhoneTemplates(user.id),
            clearTemplateDrafts(user.id),
            AsyncStorage.getAllKeys().then((keys) =>
              AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(inviteStoragePrefix(user.id))
                || key.startsWith(roundCelebrationStoragePrefix(user.id))
                || key.startsWith(reportStoragePrefix(user.id))))),
          ]);
        } finally {
          await signOut(deletedScope, true);
        }
      },
      async reloadProfile() {
        if (demoMode) {
          setLoading(true);
          setSessionError(undefined);
          await restoreDemo();
          return;
        }
        const current = scope.current;
        if (!current) {
          await restoreSession.current?.();
          return;
        }
        setLoading(true);
        setSessionError(undefined);
        try {
          const profile = await profileForSession(current.id, current.accountId);
          if (scope.current === current) setUser(profile);
        } catch {
          if (scope.current === current) setSessionError('Could not load your profile.');
        } finally {
          if (scope.current === current) setLoading(false);
        }
      },
      signOut: () => signOut(scope.current?.id === sessionId ? scope.current : null),
    };
  }, [accountBoundary, cancelCode, codeRequestRetryAt, email, needsEmailVerification, loading, providerSessionId,
    restoreDemo, sessionAccountId, sessionError, sessionId, signOutUnconfirmed, user]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('SessionProvider is missing');
  return context;
}
