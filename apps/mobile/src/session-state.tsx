import { clearTemplateDrafts } from './features/templates/library/template-recovery';
import { isReviewAddress, validReviewPassword } from '@/store-review';
import { clearPhoneTemplates } from './features/templates/phone-templates';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { AccountsApi, DataExportsApi, ResponseError, type DataExportStatus } from '@howuliking/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { encryptedStorage } from '@/secure-local-storage';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';

import { createApiConfiguration, type Person, setApiAuthAdapter, termsVersion } from '@/api';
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
import { onRetryDue } from '@/client-policy';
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

const SessionContext = createContext<ReturnType<typeof useSessionState> | null>(null);

// A credential refresh keeps the scope. A different provider session invalidates all in-flight work.
type SessionScope = {
  id: string;
  credentials: KratosSession;
  accounts: AccountsApi;
  flows: { email?: EmailChangeFlow; verification?: EmailVerificationFlow; delete?: PrivacyFlow; export?: PrivacyFlow };
  refresh?: Promise<string | undefined>;
  recovering?: boolean;
};
type SessionInfo = Pick<KratosSession, 'accountId' | 'providerId' | 'email' | 'needsEmailVerification'> & { id: string };
type FlowRef = { id: string; email: string; mode?: AuthMode; verifiedToken?: string };
type EmailChangeFlow = FlowRef & { nextEmail: string; settingsAttempted?: boolean };
type EmailVerificationFlow = FlowRef & { checkBeforeRetry?: boolean; codeAccepted?: boolean };
type PrivacyFlow = FlowRef & { freshSession?: KratosSession };

async function verifyFlow(flow: FlowRef, code: string, opaqueToken?: string, isCurrent?: () => boolean) {
  if (flow.verifiedToken) return flow.verifiedToken;
  const review = isReviewAddress(flow.email);
  const payload = review ? { method: 'password', identifier: flow.email, password: code }
    : flow.mode === 'sign-up' ? { method: 'code', traits: { email: flow.email }, code }
    : { method: 'code', identifier: flow.email, code };
  const path = flow.mode === 'sign-up' ? 'registration' : 'login';
  const { response, body } = await postFlow(`/self-service/${path}?flow=${encodeURIComponent(flow.id)}`, payload, opaqueToken);
  if (!response.ok || typeof body.session_token !== 'string') {
    if ([400, 404, 410, 422].includes(response.status)) {
      if (review) throw new CodeVerificationError(isCurrent ? 'Check the reviewer email and password or restart sign-in.'
        : 'Check your reviewer password or restart verification.', false, true);
      throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.', false, true);
    }
    throw providerError(response, body);
  }
  if (isCurrent && !isCurrent()) throw new CodeVerificationError('Your sign-in request changed. Try again.');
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

function useSessionState() {
  const [user, setUser] = useState<Person | null>(null);
  const [loading, setLoading] = useState(Boolean(demoMode || authBaseUrl));
  const [sessionError, setSessionError] = useState<string>();
  const [signOutUnconfirmed, setSignOutUnconfirmed] = useState(false);
  const [session, setSession] = useState<SessionInfo>();
  const sessionId = demoMode && user ? 'demo:me' : session?.id;
  const { providerId: providerSessionId, accountId: sessionAccountId, email, needsEmailVerification = false } = session ?? {};
  const [accountBoundary, setAccountBoundary] = useState(0);
  const [codeRequestRetryAt, setCodeRequestRetryAt] = useState<number>();
  const scope = useRef<SessionScope>(null);
  const signingOut = useRef(false);
  const restoreSession = useRef<() => Promise<void>>(undefined);
  const applySessionRef = useRef<((session: KratosSession, isCurrent?: () => boolean) => Promise<SessionScope | null>) | undefined>(undefined);
  const clearLocalSession = useRef<((expected: SessionScope | null) => Promise<void>) | undefined>(undefined);
  const authFlow = useRef<FlowRef>(undefined);
  const authAttempt = useRef(0);
  const cancelCode = useCallback(() => {
    authAttempt.current += 1;
    authFlow.current = undefined;
  }, []);

  const publishCredentials = useCallback((current: SessionScope, credentials: KratosSession) => {
    current.credentials = credentials;
    const { accountId, providerId, email, needsEmailVerification } = credentials;
    setSession({ id: current.id, accountId, providerId, email, needsEmailVerification });
  }, []);

  const loadProfile = useCallback(async (current: SessionScope, active: () => boolean = () => true) => {
    const valid = () => active() && scope.current === current;
    if (!valid()) return;
    try {
      const profile = await current.accounts.getMe();
      if (valid()) setUser(profile);
    } catch (cause) {
      if (!valid()) return;
      if (cause instanceof ResponseError && cause.response.status === 404) {
        setUser({ id: current.credentials.accountId, username: '', displayName: '' });
      } else setSessionError('Could not load your profile.');
    } finally {
      if (valid()) setLoading(false);
    }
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
      }
    }).catch(() => {
      if (active()) setSessionError('Couldn’t open your saved demo data. Try again.');
    }).finally(() => {
      if (active()) setLoading(false);
    }), []);

  useEffect(() => onRetryDue(codeRequestRetryAt, () => {
    setCodeRequestRetryAt(current => current === codeRequestRetryAt ? undefined : current);
  }), [codeRequestRetryAt]);

  useEffect(() => {
    clearAuthenticatedImageCache();
    void cleanInterruptedPhotoUploads().catch(() => {});
    let active = true;
    if (demoMode) {
      void restoreDemo(() => active);
      return () => { active = false; };
    }
    if (!authBaseUrl) return;

    const isCurrent = (id: string) => active && !signingOut.current && scope.current?.id === id;

    async function renew(current: SessionScope) {
      const credentials = current.credentials;
      try {
        const updated = await exchangeSessionToken(credentials.opaqueToken);
        if (!isCurrent(current.id) || updated.accountId !== credentials.accountId
            || updated.providerId !== credentials.providerId) return;
        if (current.credentials === credentials) publishCredentials(current, updated);
        return current.credentials.accessToken;
      } catch (cause) {
        if (cause instanceof AuthError && cause.status === 401) {
          await changeAuthSession(async () => {
            if (isCurrent(current.id) && current.credentials === credentials) await clearSession(current, true);
          }).catch(() => setSessionError('Could not clear your saved session. Try again.'));
        }
      } finally {
        current.refresh = undefined;
      }
    }

    async function getAccessToken(id: string, rejectedToken?: string) {
      const current = scope.current;
      if (!current || !isCurrent(id)) return;
      const { expiresAt, accessToken } = current.credentials;
      // A late 401 for a replaced token can use the current one.
      if (accessToken !== rejectedToken && expiresAt > Date.now() / 1000 + 30) return accessToken;
      current.refresh ??= renew(current);
      return current.refresh;
    }

    const releaseApiAuth = setApiAuthAdapter({ isCurrent, getAccessToken });

    async function finishPreviousSignOuts(current: SessionScope) {
      if (current.recovering) return;
      current.recovering = true;
      let failed = false;
      try {
        const pending = await pendingSignOuts();
        failed = pending.unreadable;
        for (const marker of pending.entries) {
          if (!isCurrent(current.id)) return;
          if (marker.accountId !== current.credentials.accountId || marker.providerId === current.credentials.providerId) continue;
          try {
            await current.accounts.revokePreviousSession({ previousSession: { sessionId: marker.providerId } });
            await finishSignOut(marker);
          } catch {
            failed = true;
          }
        }
      } catch {
        failed = true;
      } finally {
        current.recovering = false;
        if (isCurrent(current.id)) setSignOutUnconfirmed(failed);
      }
    }

    function resetPrivateState(accountChanged: boolean) {
      clearAuthenticatedImageCache();
      stopDiagnosticSharing();
      clearCrashCorrelation();
      setSessionError(undefined);
      setSignOutUnconfirmed(false);
      if (!accountChanged) return;
      setUser(null);
      setAccountBoundary(value => value + 1);
    }

    async function applySession(next: KratosSession, isCurrent = () => true) {
      if (!active || signingOut.current || !isCurrent()) return null;
      const previousSession = scope.current?.credentials;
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
      const prior = previous?.credentials;
      if (previous && prior?.accountId === next.accountId && prior.providerId === next.providerId) {
        publishCredentials(previous, next);
        return previous;
      }
      if (prior) void unregisterPushDevice(prior.accountId, prior.providerId, prior.accessToken).catch(() => {});
      const flows = previous?.credentials.accountId === next.accountId ? previous.flows : {};
      const id = randomUUID();
      const current = { id, credentials: next, flows, accounts: new AccountsApi(createApiConfiguration({ sessionId: id })) };
      scope.current = current;
      publishCredentials(current, next);
      resetPrivateState(Boolean(prior && prior.accountId !== next.accountId));
      if (prior?.accountId !== next.accountId) setLoading(true);
      void finishPreviousSignOuts(current);
      setTimeout(() => void loadProfile(current, () => active), 0);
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
      scope.current = null;
      setSession(undefined);
      resetPrivateState(true);
      setLoading(false);
      cancelCode();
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
  }, [cancelCode, loadProfile, publishCredentials, restoreDemo]);

  return useMemo(() => {
    function requireCurrent(expected: SessionScope | null = scope.current?.id === sessionId ? scope.current : null) {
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
      const session = expected?.credentials;
      let opaqueToken = session?.opaqueToken;
      let marker = deleted ? undefined : session?.marker;
      signingOut.current = true;
      authAttempt.current += 1;
      try {
        await changeAuthSession(async () => {
          if (!expected) opaqueToken = await sessionStorage.read().catch(() => undefined) ?? undefined;
          if (!expected && opaqueToken && !deleted) marker = await lastSessionMarker().catch(() => undefined);
          if (marker) await markSignOut(marker);
          try {
            await clearLocalSession.current?.(expected);
          } catch (error) {
            if (marker) await finishSignOut(marker).catch(() => {});
            throw error;
          }
          if (deleted && expected) await clearPendingSignOuts(expected.credentials.accountId).catch(() => {});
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

    async function requestCode(action: 'delete' | 'export' | 'email', nextEmail = '') {
      if (action === 'email' && (isReviewAddress(email) || isReviewAddress(nextEmail))) {
        throw new Error('Review addresses cannot be changed.');
      }
      if (demoMode && action !== 'email') return;
      const expected = requireCurrent();
      const { flows } = expected;
      const { opaqueToken } = expected.credentials;
      if (!email) throw new Error('Your session expired. Sign in again.');
      const purpose = action === 'export' ? '&purpose=gdpr-data-download' : '';
      const flow = await getFlow('/self-service/login/api?refresh=true' + purpose, opaqueToken);
      requireCurrent(expected);
      const review = isReviewAddress(email);
      if (review && purpose) throw new Error('Review accounts have no delivery inbox.');
      if ((review || purpose) && flow.refresh !== true) throw new Error('Your session expired. Sign in again.');
      const challenge = { id: flow.id, email: review ? email : email.toLowerCase() };
      if (!review) {
        await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`,
          { method: 'code', identifier: challenge.email }, opaqueToken);
        requireCurrent(expected);
      }
      if (action === 'email') flows.email = { ...challenge, nextEmail: nextEmail.trim().toLowerCase() };
      else flows[action] = challenge;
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
      async requestCode(nextEmail: string, mode: AuthMode = 'sign-in') {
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
      async verifyCode(address: string, code: string, mode: AuthMode = 'sign-in') {
        if (demoMode) {
          const profile = (await demoStore.load()).profile ?? { id: 'me', username: '', displayName: '' };
          await AsyncStorage.setItem(demoSessionKey, JSON.stringify(profile));
          setUser(profile);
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
        const token = await verifyFlow(flow, code, undefined, isCurrent);
        try {
          const next = await exchangeSessionToken(token);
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
        const current = requireCurrent();
        await current.accounts.acceptTerms({ termsAcceptance: { version: termsVersion } });
        requireCurrent(current);
        setUser((profile) => profile?.id === current.credentials.accountId
          ? { ...profile, acceptedTermsVersion: termsVersion }
          : profile);
      },
      async completeProfile(displayName: string, username: string, avatarId?: string | null) {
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
        const current = requireCurrent();
        const saved = await current.accounts.saveProfile({ profileInput: { displayName, username: profile.username, avatarId } });
        requireCurrent(current);
        setUser(saved);
      },
      requestEmailChange: (address: string) => requestCode('email', address),
      async resendEmailVerification(address: string) {
        const expected = requireCurrent();
        const { flows } = expected;
        const current = expected.credentials;
        const normalized = address.trim().toLowerCase();
        if (flows.verification?.email !== normalized &&
            !(current.needsEmailVerification && current.email === normalized)) {
          throw new Error('Reopen Settings to check your current email address.');
        }
        const flow = await getFlow('/self-service/verification/api', current.opaqueToken);
        requireCurrent(expected);
        await submitCodeChallenge(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`,
          { method: 'code', email: normalized }, current.opaqueToken);
        requireCurrent(expected);
        flows.verification = { id: flow.id, email: normalized };
      },
      async verifyEmailChange(address: string, code: string, phase: 'current' | 'verification'): Promise<'invalid' | 'verified' | 'request-new-code'> {
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const expected = requireCurrent();
        const { flows } = expected;
        const normalized = address.trim().toLowerCase();
        const current = expected.credentials;
        if (phase === 'current') {
          const change = flows.email;
          if (change?.email !== normalized) throw new CodeVerificationError('Request a new code for your current email.');
          const token = await verifyFlow(change, code, current.opaqueToken);
          try {
            requireCurrent(expected);
            if (flows.email !== change) throw new CodeVerificationError('Your email change request changed. Request a new code.');
            const refreshed = await exchangeSessionToken(token);
            if (refreshed.accountId !== current.accountId) {
              flows.email = undefined;
              throw new CodeVerificationError('Use the code for the account you are signed in to.', false, true);
            }
            const activeScope = await changeAuthSession(async () => {
              requireCurrent(expected);
              return await applySessionRef.current?.(refreshed) ?? null;
            });
            requireCurrent(activeScope);
            if (change.settingsAttempted && refreshed.email === change.nextEmail) {
              flows.email = undefined;
              return 'request-new-code';
            }
            const settings = await getFlow('/self-service/settings/api', refreshed.opaqueToken);
            requireCurrent(activeScope);
            change.settingsAttempted = true;
            const result = await postFlow(`/self-service/settings?flow=${encodeURIComponent(settings.id)}`, {
              method: 'profile', traits: { email: change.nextEmail },
            }, refreshed.opaqueToken);
            if (!result.response.ok) throw providerError(result.response, result.body);
            publishCredentials(requireCurrent(activeScope), { ...refreshed, email: change.nextEmail, needsEmailVerification: true });
            flows.email = undefined;
            const verification = result.body.continue_with?.find((item: AuthJson) =>
              item.action === 'show_verification_ui' && item.flow?.verifiable_address === change.nextEmail)?.flow;
            flows.verification = typeof verification?.id === 'string'
              ? { id: verification.id, email: change.nextEmail } : undefined;
            return flows.verification ? 'verified' : 'request-new-code';
          } catch (cause) {
            if (cause instanceof CodeVerificationError) throw cause;
            if (cause instanceof AuthError && [401, 403].includes(cause.status)) {
              if (flows.email === change) flows.email = undefined;
              throw new CodeVerificationError('This verification session expired. Request a new code.');
            }
            if (flows.email !== change) throw new Error('Your account changed. Reopen Settings and try again.');
            throw new CodeVerificationError('Your code was accepted. Continue when your connection is ready.', true);
          }
        }
        const flow = flows.verification;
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
            if (flows.verification !== flow) throw new Error('Verification changed.');
            requireCurrent(await applySessionRef.current?.(updated) ?? null);
            flows.verification = undefined;
          });
        } catch {
          throw resumeVerification();
        }
        return 'verified';
      },
      requestDeletionCode: () => requestCode('delete'),
      requestExportCode: () => requestCode('export'),
      async verifyAndRequestExport(code: string): Promise<DataExportStatus> {
        const currentScope = requireCurrent();
        const { flows } = currentScope;
        const current = currentScope.credentials;
        const flow = flows.export;
        if (!email || !flow || flow.email !== email.toLowerCase()) {
          throw new CodeVerificationError('Request a new email code.');
        }
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const token = await verifyFlow(flow, code, current.opaqueToken);
        try {
          const fresh = flow.freshSession ?? await exchangeSessionToken(token);
          requireCurrent(currentScope);
          if (flows.export !== flow || fresh.accountId !== currentScope.credentials.accountId) {
            throw new CodeVerificationError('Use the code for the account requesting the download.', false, true);
          }
          flow.freshSession = fresh;
          const config = createApiConfiguration({ sessionId: currentScope.id, freshToken: fresh.accessToken });
          const result = await new DataExportsApi(config).requestDataExport();
          requireCurrent(currentScope);
          if (flows.export === flow) flows.export = undefined;
          return result;
        } catch (cause) {
          if (cause instanceof CodeVerificationError) throw cause;
          const status = cause instanceof AuthError ? cause.status : cause instanceof ResponseError ? cause.response.status : 0;
          if (cause instanceof ResponseError && status === 429) {
            if (flows.export === flow) flows.export = undefined;
            throw cause;
          }
          if (status === 401 || status === 403) {
            if (flows.export === flow) flows.export = undefined;
            throw new CodeVerificationError('This verification session expired. Request a new code.');
          }
          throw new CodeVerificationError('Couldn’t confirm the request. Try again when you’re connected.', true);
        }
      },
      async verifyAndDelete(code: string) {
        if (!user) throw new Error('Your session expired. Sign in again.');
        let deletedScope = scope.current;
        if (!demoMode) {
          const currentScope = requireCurrent();
          const { flows } = currentScope;
          const flow = flows.delete;
          if (!email) throw new Error('Your session expired. Sign in again.');
          if (!flow || flow.email !== email.toLowerCase()) throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'Request a new deletion code.');
          if (isReviewAddress(email)) {
            if (!validReviewPassword(code)) throw new Error('Enter the reviewer password.');
          } else if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
          const checkDeletion = () => {
            requireCurrent(currentScope);
            if (flows.delete !== flow) throw new CodeVerificationError('Your deletion request changed. Request a new code.');
          };
          const token = await verifyFlow(flow, code, currentScope.credentials.opaqueToken);
          try {
            checkDeletion();
            const fresh = flow.freshSession && flow.freshSession.expiresAt > Date.now() / 1000
              ? flow.freshSession : await exchangeSessionToken(token);
            checkDeletion();
            if (fresh.accountId !== user.id || currentScope.credentials.accountId !== user.id) {
              flows.delete = undefined;
              throw new CodeVerificationError('Use the code for the account you want to delete.', false, true);
            }
            flow.freshSession = fresh;
            await clearPendingBallots(currentScope.credentials.accountId);
            checkDeletion();
            const config = createApiConfiguration({ sessionId: currentScope.id, freshToken: fresh.accessToken });
            await new AccountsApi(config).deleteAccount();
          } catch (cause) {
            if (cause instanceof CodeVerificationError) throw cause;
            if (flows.delete !== flow) throw new Error('Your account changed. Reopen Settings and try again.');
            if ((cause instanceof AuthError || cause instanceof ResponseError) &&
                [401, 403].includes(cause instanceof AuthError ? cause.status : cause.response.status)) {
              flows.delete = undefined;
              throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'This verification session expired. Request a new code.');
            }
            throw new CodeVerificationError('Couldn’t confirm account deletion. Try again when you’re connected.', true);
          }
          deletedScope = currentScope;
          flows.delete = undefined;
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
        await loadProfile(current);
      },
      signOut: () => signOut(scope.current?.id === sessionId ? scope.current : null),
    };
  }, [accountBoundary, cancelCode, codeRequestRetryAt, email, needsEmailVerification, loading, providerSessionId,
    loadProfile, publishCredentials, restoreDemo, sessionAccountId, sessionError, sessionId, signOutUnconfirmed, user]);
}

export function SessionProvider({ children }: PropsWithChildren) {
  return <SessionContext.Provider value={useSessionState()}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('SessionProvider is missing');
  return context;
}
