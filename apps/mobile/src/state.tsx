import { clearPhoneTemplates } from './phone-templates';
import 'react-native-url-polyfill/auto';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { ResponseError, type DataExportStatus, type Score } from '@howuliking/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';

import { api, Group, Person, Template, newIdempotencyKey, setApiAuthAdapter, termsVersion } from '@/api';
import { createDemoPublishedRound, currentDemoRound, demoPeople, submitDemoBallot, type DemoRoundEntry } from './demo-data.ts';
import { createDemoStore, initialDemoPreferences, type DemoPreference } from './demo-store.ts';
import { clearAuthenticatedImageCache } from '@/media';
import { clearDeletedPushDevices, unregisterPushDevice } from '@/push';
import { inviteStoragePrefix } from '@/pending-invites';
import { roundCelebrationStoragePrefix } from '@/round-celebration';
import { clearPendingBallots } from '@/pending-ballot';
import { pendingGroupAttempts } from '@/group-attempt';
import { reportStoragePrefix } from '@/report-submission';
import { cleanInterruptedPhotoUploads, clearPendingRoundUpload, clearRoundDraft, roundReceiptStorageKey, type RoundDraft } from '@/round-draft';
import { requestDeadlines } from '@/client-policy';
import { createSessionStorage } from '@/session-storage';

import { clearCrashCorrelation } from '@/crash-correlation';
import { beginDiagnostic, stopDiagnosticSharing } from '@/diagnostic-events';

const authFetch = expoFetch as unknown as typeof fetch;

const demoMode = __DEV__ && Constants.expoConfig?.extra?.profile === 'local' && process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
const demoStore = createDemoStore(AsyncStorage);
const demoSessionKey = 'hul-user';
const authBaseUrl = Constants.expoConfig?.extra?.authBaseUrl ?? process.env.EXPO_PUBLIC_AUTH_URL;
const authOrigin = authBaseUrl ? new URL(authBaseUrl).origin : undefined;
const sessionStorageKey = 'howuliking.kratos.session';
const installationMarkerKey = 'howuliking.auth.installation';
const sessionStorage = createSessionStorage({
  read: () => SecureStore.getItemAsync(sessionStorageKey),
  write: (token) => SecureStore.setItemAsync(sessionStorageKey, token, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }),
  clear: () => SecureStore.deleteItemAsync(sessionStorageKey),
}, Platform.OS === 'ios' ? {
  read: () => AsyncStorage.getItem(installationMarkerKey),
  write: (version) => AsyncStorage.setItem(installationMarkerKey, version),
} : undefined);
const changeAuthSession = sessionStorage.change;

export type AuthMode = 'sign-in' | 'sign-up';

export class AuthError extends Error {
  constructor(readonly status: number, message = 'Could not complete the authentication request.', readonly retryAt?: number) {
    super(message);
    this.name = 'AuthError';
  }
}

export function isAuthRateLimit(cause: unknown): cause is AuthError {
  return cause instanceof AuthError && cause.status === 429;
}

export class CodeVerificationError extends Error {
  constructor(message: string, readonly codeVerified = false, readonly invalidCode = false) {
    super(message);
    this.name = 'CodeVerificationError';
  }
}

type AuthJson = Record<string, any>;

function authUrl(path: string) {
  if (!authBaseUrl || !authOrigin) throw new Error('Email sign-in is unavailable on this build.');
  const target = new URL(path, `${authBaseUrl.replace(/\/$/, '')}/`);
  if (target.origin !== authOrigin || target.username || target.password) {
    throw new Error('The sign-in service origin is not trusted.');
  }
  return target;
}

async function authRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  headers.set('Cache-Control', 'no-cache, no-store');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const diagnostic = beginDiagnostic('AUTH');
  if (diagnostic) headers.set('X-Mobile-Attempt-ID', diagnostic.attemptId);
  const timeout = init.signal ? undefined : new AbortController();
  const timer = timeout ? setTimeout(() => timeout.abort(), requestDeadlines.authMs) : undefined;
  try {
    const response = await authFetch(authUrl(path).href, {
      ...init, headers, signal: init.signal ?? timeout?.signal, redirect: 'error', credentials: 'omit',
    });
    if (response.status >= 400) {
      diagnostic?.finish({ outcome: 'HTTP_ERROR', status: response.status, headers: response.headers });
    }
    return { response, body: response.status === 204 ? {} : await responseBody(response) };
  } catch (error) {
    if (!init.signal?.aborted) diagnostic?.finish({ outcome: timeout?.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR' });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function registrationAvailable() {
  const { response, body } = await authRequest('/admission');
  return response.status === 200 && body.registrationOpen === true;
}

async function responseBody(response: Response): Promise<AuthJson> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value as AuthJson : {};
  } catch {
    return {};
  }
}

function providerError(response: Response, body: AuthJson): AuthError {
  const state = typeof body.state === 'string' ? body.state : undefined;
  if (response.status === 429) {
    const now = Date.now();
    const header = response.headers.get('Retry-After')?.trim() ?? '';
    const deadline = /^\d+$/.test(header) ? now + Number(header) * 1_000 : Date.parse(header);
    const retryAt = Number.isFinite(deadline) ? deadline : now + 30_000;
    return new AuthError(429, 'Please wait before trying again.', retryAt);
  }
  if (state === 'sent_email') return new AuthError(response.status, 'A verification code was sent.');
  return new AuthError(response.status);
}

async function getFlow(path: string, sessionToken?: string): Promise<AuthJson> {
  const headers = sessionToken ? { 'X-Session-Token': sessionToken } : undefined;
  const { response, body } = await authRequest(path, { headers });
  if (!response.ok || typeof body.id !== 'string') throw providerError(response, body);
  return body;
}

async function postFlow(path: string, payload: AuthJson, sessionToken?: string): Promise<{ response: Response; body: AuthJson }> {
  return authRequest(path, {
    method: 'POST',
    headers: sessionToken ? { 'X-Session-Token': sessionToken } : undefined,
    body: JSON.stringify(payload),
  });
}

function decodeJwt(token: string): AuthJson {
  try {
    const encoded = token.split('.')[1];
    if (!encoded) return {};
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (encoded.length % 4)) % 4);
    return JSON.parse(atob(padded)) as AuthJson;
  } catch {
    return {};
  }
}

type KratosSession = {
  opaqueToken: string;
  accessToken: string;
  accountId: string;
  email: string;
  needsEmailVerification: boolean;
  providerId: string;
  expiresAt: number;
};

function identityEmail(body: AuthJson, claims: AuthJson) {
  const identity = body.identity as AuthJson | undefined;
  const traits = identity?.traits as AuthJson | undefined;
  const addresses = Array.isArray(identity?.verifiable_addresses) ? identity.verifiable_addresses as AuthJson[] : [];
  const address = addresses.find((item) => typeof item.value === 'string')?.value;
  const email = typeof traits?.email === 'string' ? traits.email : address;
  return email ?? (typeof claims.email === 'string' ? claims.email : '');
}

async function exchangeSessionToken(opaqueToken: string): Promise<KratosSession> {
  const { response, body } = await authRequest('/sessions/whoami?tokenize_as=api', {
    headers: { 'X-Session-Token': opaqueToken },
  });
  if (!response.ok) throw providerError(response, body);
  const accessToken = typeof body.tokenized === 'string' ? body.tokenized : '';
  const claims = decodeJwt(accessToken);
  const identity = body.identity as AuthJson | undefined;
  const accountId = identity?.id;
  const providerId = body.id;
  const expiresAt = claims.exp;
  if (typeof accountId !== 'string' || claims.sub !== accountId || typeof providerId !== 'string'
      || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= Date.now() / 1000) {
    throw new AuthError(response.status, 'The sign-in service returned an invalid session.');
  }
  const email = identityEmail(body, claims).toLowerCase();
  const addresses = identity?.verifiable_addresses;
  return {
    opaqueToken,
    accessToken,
    accountId,
    email,
    needsEmailVerification: Array.isArray(addresses) && addresses.some((a: AuthJson) =>
      typeof a.value === 'string' && a.value.toLowerCase() === email && a.verified === false),
    providerId,
    expiresAt,
  };
}

async function revokeSignedOutSession(opaqueToken: string | undefined, session: KratosSession | undefined) {
  let apiRevoked = false;
  try {
    let accessToken = session?.accessToken;
    if (opaqueToken && (!session || session.expiresAt * 1000 <= Date.now() + 5_000 || !decodeJwt(accessToken ?? '').sid)) {
      accessToken = (await exchangeSessionToken(opaqueToken)).accessToken;
    }
    if (accessToken) {
      if (session) await unregisterPushDevice(session.accountId, session.providerId, accessToken).catch(() => {});
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), requestDeadlines.signOutStepMs);
      try {
        await api.revokeSession(accessToken, controller.signal);
        apiRevoked = true;
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Revoke the provider session even if API-side logout could not be confirmed.
  }
  if (!opaqueToken) return apiRevoked;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestDeadlines.signOutStepMs);
  try {
    const { response } = await authRequest('/self-service/logout/api', {
      method: 'DELETE',
      body: JSON.stringify({ session_token: opaqueToken }),
      signal: controller.signal,
    });
    return apiRevoked && (response.ok || response.status === 401);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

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
  const { response, body } = await postFlow(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, {
    method: 'code', identifier: flow.email, code,
  }, opaqueToken);
  if (!response.ok || typeof body.session_token !== 'string') {
    if ([400, 404, 410, 422].includes(response.status)) {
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

    async function applySession(next: KratosSession, isCurrent = () => true) {
      if (!active || signingOut.current || !isCurrent()) return null;
      const previousSession = latestSession.current;
      try {
        await sessionStorage.write(next.opaqueToken);
      } catch {
        throw new Error('Could not save your session. Request a new code and try again.');
      }
      if (!active || signingOut.current) return null;
      if (!isCurrent()) {
        if (previousSession) await sessionStorage.write(previousSession.opaqueToken);
        else await sessionStorage.clear();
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
      if (next === 'active') void restoreStoredSession();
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

    async function signOut(expected: SessionScope | null) {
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
      signingOut.current = true;
      authAttempt.current += 1;
      try {
        await changeAuthSession(async () => {
          if (!previous) opaqueToken = await sessionStorage.read().catch(() => undefined) ?? undefined;
          await clearLocalSession.current?.(previous);
        });
      } catch {
        setSessionError('Could not clear your saved session. Try signing out again.');
        throw new Error('Could not clear the session from this device.');
      } finally {
        signingOut.current = false;
      }
      if (session || opaqueToken) {
        const signedOutAttempt = authAttempt.current;
        void revokeSignedOutSession(opaqueToken, session).then((revoked) => {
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
        const path = `/self-service/${mode === 'sign-up' ? 'registration' : 'login'}`;
        const payload = mode === 'sign-up'
          ? { method: 'code', traits: { email: address } }
          : { method: 'code', identifier: address };
        try {
          const flow = await getFlow(`${path}/api`);
          if (attempt !== authAttempt.current) throw new Error('Your sign-in request changed. Try again.');
          await submitCodeChallenge(`${path}?flow=${encodeURIComponent(flow.id)}`, payload, undefined, mode === 'sign-in');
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
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const attempt = ++authAttempt.current;
        const expected = scope.current;
        const normalized = address.trim().toLowerCase();
        const flow = authFlow.current;
        if (!flow || flow.email !== normalized || flow.mode !== mode) {
          throw new CodeVerificationError('Request a new code.');
        }
        const isCurrent = () => attempt === authAttempt.current && scope.current === expected && !signingOut.current;
        if (!flow.verifiedToken) {
          const payload = mode === 'sign-up'
            ? { method: 'code', traits: { email: normalized }, code }
            : { method: 'code', identifier: normalized, code };
          const { response, body } = await postFlow(`/self-service/${mode === 'sign-up' ? 'registration' : 'login'}?flow=${encodeURIComponent(flow.id)}`, payload);
          if (!response.ok || typeof body.session_token !== 'string') {
            if ([400, 404, 410, 422].includes(response.status)) {
              throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.', false, true);
            }
            throw providerError(response, body);
          }
          if (!isCurrent()) throw new CodeVerificationError('Your sign-in request changed. Try again.');
          flow.verifiedToken = body.session_token;
        }
        try {
          const next = await exchangeSessionToken(flow.verifiedToken);
          await changeAuthSession(async () => {
            if (!await applySessionRef.current?.(next, isCurrent)) throw new Error('Sign-in changed.');
            authFlow.current = undefined;
          });
        } catch (cause) {
          if (!isCurrent()) throw new CodeVerificationError('Your sign-in request changed. Try again.');
          if (cause instanceof AuthError && [401, 403].includes(cause.status)) {
            authFlow.current = undefined;
            throw new CodeVerificationError('Your sign-in session expired. Request a new code.');
          }
          throw new CodeVerificationError('Your code was accepted. Try continuing sign-in in a moment.', true);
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
          return;
        }
        const current = scope.current;
        if (!sessionId || current?.id !== sessionId) throw new Error('Your session expired. Sign in again.');
        const saved = await api.updateMe(profile, sessionId);
        requireCurrent(current);
        setUser(saved);
      },
      async requestEmailChange(nextEmail) {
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
          if (!flow || flow.email !== email.toLowerCase()) throw new CodeVerificationError('Request a new deletion code.');
          if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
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
              throw new CodeVerificationError('This verification session expired. Request a new code.');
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
            AsyncStorage.removeItem(roundReceiptStorageKey(user.id)),
            pendingGroupAttempts.clear(user.id),
            clearPhoneTemplates(user.id),
            AsyncStorage.getAllKeys().then((keys) =>
              AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(inviteStoragePrefix(user.id))
                || key.startsWith(roundCelebrationStoragePrefix(user.id))
                || key.startsWith(reportStoragePrefix(user.id))))),
          ]);
        } finally {
          await signOut(deletedScope);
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

type DataContextValue = {
  people: Person[];
  groups: Group[];
  templates: Template[];
  setDemoTemplates: (change: (current: Template[]) => Template[]) => Promise<void>;
  demoRounds: DemoRoundEntry[];
  publishDemoRound: (draft: RoundDraft, friendIds: string[]) => Promise<DemoRoundEntry>;
  hideDemoRound: (id: string, hidden: boolean) => Promise<void>;
  voteInDemoRound: (id: string, scores: Score[]) => Promise<void>;
  demoPreferences: typeof initialDemoPreferences;
  saveDemoPreference: (key: DemoPreference, value: boolean) => Promise<void>;
  addGroup: (name: string, memberIds?: string[]) => Promise<string>;
  editGroup: (id: string, name: string, add: string[], remove: string[]) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
};
const DataContext = createContext<DataContextValue | null>(null);
const noPeople: Person[] = [];
const noGroups: Omit<Group, 'members'>[] = [];
const noRounds: DemoRoundEntry[] = [];

export function DataProvider({ children }: PropsWithChildren) {
  const { user, sessionId, sessionAccountId } = useSession();
  const persistedDemo = useSyncExternalStore(demoStore.subscribe, demoStore.getSnapshot, demoStore.getSnapshot);
  const demo = demoMode ? persistedDemo : undefined;
  const people = demoMode ? demoPeople : noPeople;
  const storedGroups = demo?.groups ?? noGroups;
  const storedRounds = demo?.rounds ?? noRounds;
  const [demoClock, setDemoClock] = useState(Date.now);
  useEffect(() => {
    const deadlines = storedRounds.flatMap(({ round }) => round.status === 'OPEN' && round.closesAt ? [round.closesAt.getTime()] : []);
    if (!deadlines.length) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      const now = Date.now();
      setDemoClock(now);
      const next = Math.min(...deadlines.filter(deadline => deadline > now));
      if (Number.isFinite(next)) timer = setTimeout(schedule, Math.min(next - now, 2_147_483_647));
    }
    schedule();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') schedule(); });
    return () => { clearTimeout(timer); foreground.remove(); };
  }, [storedRounds]);
  const demoRounds = useMemo(() => storedRounds.map(entry => currentDemoRound(entry, demoClock)),
    [storedRounds, demoClock]);
  const groups = useMemo(() => {
    const friends = new Map(people.map((person) => [person.id, person]));
    return storedGroups.map((item) => ({
      ...item,
      members: item.memberIds.map((id) => friends.get(id)).filter((person): person is Person => Boolean(person)),
    }));
  }, [people, storedGroups]);

  const addGroup = async (name: string, memberIds: string[] = []) => {
    if (demoMode) {
      const id = `g-${randomUUID()}`;
      await demoStore.update(current => ({ ...current, groups: [...current.groups, { id, name, memberIds }] }));
      return id;
    }
    if (!sessionId || !sessionAccountId) throw new Error('Your session expired. Please sign in again.');
    const attempt = await pendingGroupAttempts.begin(sessionAccountId, name, memberIds, newIdempotencyKey);
    const created = await api.createGroup(name, memberIds, sessionId, attempt.key);
    await pendingGroupAttempts.finish(sessionAccountId, attempt.key);
    return created.id;
  };

  const editGroup = async (id: string, name: string, add: string[], remove: string[]) => {
    if (demoMode) {
      await demoStore.update(current => ({
        ...current,
        groups: current.groups.map(group => {
          if (group.id !== id) return group;
          const members = new Set([...group.memberIds, ...add]);
          remove.forEach(member => members.delete(member));
          return { ...group, name, memberIds: [...members] };
        }),
      }));
      return;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    await api.clients(sessionId).groups.editGroupMembers({ id, groupChanges: { name, add, remove } });
  };

  const deleteGroup = async (id: string) => {
    if (demoMode) {
      await demoStore.update(current => ({ ...current, groups: current.groups.filter(group => group.id !== id) }));
      return;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    await api.deleteGroup(id, sessionId);
  };

  const publishDemoRound = async (draft: RoundDraft, friendIds: string[]) => {
    if (!demoMode || !user?.username || sessionId !== 'demo:me') throw new Error('Sign in to your demo profile.');
    return demoStore.publishRound(draft.idempotencyKey, async () => {
      const { saveDemoRoundPhotos } = await import('@/demo-photos');
      const { id, discardPhotos } = await saveDemoRoundPhotos(user.id, draft);
      try {
        return { entry: createDemoPublishedRound({
          id, publishKey: draft.idempotencyKey, host: user, title: draft.title,
          questions: draft.questions, friendIds, closesAt: draft.closesAt, votingDurationMinutes: draft.votingDurationMinutes,
        }), discardPhotos };
      } catch (error) {
        discardPhotos();
        throw error;
      }
    });
  };
  const hideDemoRound = (id: string, hidden: boolean) => demoStore.update(current => ({
    ...current,
    rounds: current.rounds.map(entry => entry.round.id === id && entry.round.role === 'HOST'
      ? { ...entry, round: { ...entry.round, hidden } } : entry),
  }));
  const voteInDemoRound = (id: string, scores: Score[]) => demoStore.update(current => ({
    ...current,
    rounds: current.rounds.map(entry => entry.round.id === id ? submitDemoBallot(entry, scores) : entry),
  }));
  const setDemoTemplates = (change: (current: Template[]) => Template[]) => demoStore.update(current => ({
    ...current, templates: change(current.templates),
  }));
  const saveDemoPreference = (key: DemoPreference, value: boolean) => demoStore.update(current => ({
    ...current, notificationPreferences: { ...current.notificationPreferences, [key]: value },
  }));

  return <DataContext.Provider value={{ people, groups, templates: demo?.templates ?? [], setDemoTemplates,
    demoRounds, publishDemoRound, hideDemoRound, voteInDemoRound, demoPreferences: demo?.notificationPreferences ?? initialDemoPreferences, saveDemoPreference,
    addGroup, editGroup, deleteGroup }}>{children}</DataContext.Provider>;
}
export function useData() { const context = useContext(DataContext); if (!context) throw new Error('DataProvider is missing'); return context; }
