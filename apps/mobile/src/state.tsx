import 'react-native-url-polyfill/auto';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { ResponseError } from '@howuliking/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';

import { api, Group, Person, Question, Template, newIdempotencyKey, setApiAuthAdapter, termsVersion } from '@/api';
import { clearAuthenticatedImageCache } from '@/media';
import { clearDeletedPushDevices, unregisterPushDevice } from '@/push';
import { inviteStoragePrefix } from '@/pending-invites';
import { cleanInterruptedPhotoUploads, clearPendingRoundUpload, clearRoundDraft } from '@/round-draft';
import { requestDeadlines } from '@/client-policy';
import { createSessionStorage } from '@/session-storage';

import { clearCrashCorrelation } from '@/crash-correlation';
import { beginDiagnostic, stopDiagnosticSharing } from '@/diagnostic-events';

const authFetch = expoFetch as unknown as typeof fetch;

const demoMode = __DEV__ && Constants.expoConfig?.extra?.profile === 'local' && process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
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
  constructor(message: string, readonly codeVerified = false) {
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
  const timer = timeout ? setTimeout(() => timeout.abort(), 8_000) : undefined;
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
  return {
    opaqueToken,
    accessToken,
    accountId,
    email: identityEmail(body, claims).toLowerCase(),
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

const demoQuestions: Question[] = [
  { id: 'q-song', prompt: 'Song choice', position: 0 },
  { id: 'q-energy', prompt: 'Sing-along value', position: 1 },
  { id: 'q-commitment', prompt: 'Would sing again', position: 2 },
];
const demoPeople: Person[] = [
  { id: 'p-1', username: 'maria', displayName: 'Maria', initials: 'M' },
  { id: 'p-2', username: 'alex', displayName: 'Alex', initials: 'A' },
  { id: 'p-3', username: 'sam', displayName: 'Sam', initials: 'S' },
];
const demoGroups: Group[] = [{ id: 'g-1', name: 'Karaoke crew', memberIds: ['p-1', 'p-2'], members: demoPeople.slice(0, 2) }];
const demoTemplates: Template[] = [
  { id: 't-1', title: 'Karaoke night', questions: demoQuestions },
  { id: 't-2', title: 'Pizza night', questions: [{ id: 'q-1', prompt: 'Flavor', position: 0 }, { id: 'q-2', prompt: 'Would order again', position: 1 }] },
];

type SessionContextValue = {
  user: Person | null;
  accountBoundary: number;
  sessionId?: string;
  providerSessionId?: string;
  email?: string;
  loading: boolean;
  sessionError?: string;
  demoMode: boolean;
  codeRequestCoolingDown: boolean;
  requestCode: (email: string, mode?: AuthMode) => Promise<void>;
  cancelCode: () => void;
  verifyCode: (email: string, code: string, mode?: AuthMode) => Promise<void>;
  completeProfile: (displayName: string, username: string, avatarId?: string | null) => Promise<void>;
  acceptTerms: () => Promise<void>;
  requestEmailChange: (email: string) => Promise<void>;
  verifyEmailChange: (email: string, code: string) => Promise<boolean>;
  requestDeletionCode: () => Promise<void>;
  verifyAndDelete: (code: string) => Promise<void>;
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
  const [email, setEmail] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string>();
  const [sessionId, setSessionId] = useState<string>();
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
  const deletionFlow = useRef<FlowRef>(undefined);
  const emailCurrentFlow = useRef<FlowRef>(undefined);
  const emailVerificationFlow = useRef<FlowRef>(undefined);
  const pendingEmail = useRef<string>(undefined);
  const cancelCode = useCallback(() => {
    authAttempt.current += 1;
    authFlow.current = undefined;
  }, []);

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
      void AsyncStorage.getItem('hul-user').then((value) => {
        if (active) {
          const next = value ? JSON.parse(value) as Person : null;
          setUser(next);
          if (next) setSessionId('demo:me');
        }
      }).catch(() => {}).finally(() => { if (active) setLoading(false); });
      return () => { active = false; };
    }
    if (!authBaseUrl) {
      setLoading(false);
      return;
    }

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

    setApiAuthAdapter({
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
        setSessionId(scope.current.id);
      }
      setEmail(next.email);
      if (previous && previous.accountId !== next.accountId) {
        setUser(null);
        setAccountBoundary((value) => value + 1);
      }
      const current = scope.current;
      if (!current || (!scopeChanged && previous)) return current;
      if (!previous || previous.accountId !== next.accountId) setLoading(true);
      setSessionError(undefined);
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
      setSessionId(undefined);
      setEmail(undefined);
      setUser(null);
      setSessionError(undefined);
      setLoading(false);
      setAccountBoundary((value) => value + 1);
      clearAuthenticatedImageCache();
      authAttempt.current += 1;
      authFlow.current = undefined;
      deletionFlow.current = undefined;
      emailCurrentFlow.current = undefined;
      emailVerificationFlow.current = undefined;
      pendingEmail.current = undefined;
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
      setApiAuthAdapter(undefined);
    };
  }, []);

  const value = useMemo<SessionContextValue>(() => {
    function requireCurrent(expected: SessionScope | null) {
      if (!expected || scope.current !== expected || signingOut.current) {
        throw new Error('Your session changed. Try again.');
      }
      return expected;
    }

    async function signOut(expected: SessionScope | null) {
      if (demoMode) {
        await AsyncStorage.removeItem('hul-user');
        setUser(null);
        setSessionId(undefined);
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
        void revokeSignedOutSession(opaqueToken, session).then((revoked) => {
          if (!revoked && !scope.current) Alert.alert('Signed out on this device', 'Server revocation could not be confirmed.');
        });
      }
    }

    return {
      user,
      accountBoundary,
      sessionId,
      providerSessionId: scope.current?.providerId,
      email,
      loading,
      sessionError,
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
          const profile = { id: 'me', username: '', displayName: '' };
          setUser(profile);
          setSessionId('demo:me');
          await AsyncStorage.setItem('hul-user', JSON.stringify(profile));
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
              throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.');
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
          setUser(saved);
          await AsyncStorage.setItem('hul-user', JSON.stringify(saved));
          return;
        }
        const current = scope.current;
        if (!sessionId || current?.id !== sessionId) throw new Error('Your session expired. Sign in again.');
        const saved = await api.updateMe(profile, sessionId);
        if (scope.current === current) setUser(saved);
      },
      async requestEmailChange(nextEmail) {
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const current = latestSession.current;
        if (!current || !email) throw new Error('Your session expired. Sign in again.');
        const address = nextEmail.trim().toLowerCase();
        const flow = await getFlow('/self-service/login/api?refresh=true', current.opaqueToken);
        await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
        requireCurrent(expected);
        emailCurrentFlow.current = { id: flow.id, email: email.toLowerCase() };
        pendingEmail.current = address;
      },
      async verifyEmailChange(address, code) {
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const normalized = address.trim().toLowerCase();
        const current = latestSession.current;
        if (!current) throw new Error('Your session expired. Sign in again.');
        if (emailCurrentFlow.current?.email === normalized) {
          const flow = emailCurrentFlow.current;
          const { response, body } = await postFlow(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, {
            method: 'code', identifier: normalized, code,
          }, current.opaqueToken);
          if (!response.ok || typeof body.session_token !== 'string') throw providerError(response, body);
          const refreshed = await exchangeSessionToken(body.session_token);
          if (refreshed.accountId !== current.accountId) throw new Error('Use the code for the account you are signed in to.');
          const activeScope = await changeAuthSession(async () => {
            requireCurrent(expected);
            return await applySessionRef.current?.(refreshed) ?? null;
          });
          requireCurrent(activeScope);
          const nextEmail = pendingEmail.current;
          if (!nextEmail) throw new Error('Your email change request expired. Try again.');
          const settings = await getFlow('/self-service/settings/api', refreshed.opaqueToken);
          requireCurrent(activeScope);
          const settingsResult = await postFlow(`/self-service/settings?flow=${encodeURIComponent(settings.id)}`, {
            method: 'profile', traits: { email: nextEmail },
          }, refreshed.opaqueToken);
          if (!settingsResult.response.ok) throw providerError(settingsResult.response, settingsResult.body);
          const verification = await getFlow('/self-service/verification/api', refreshed.opaqueToken);
          requireCurrent(activeScope);
          await submitCodeChallenge(`/self-service/verification?flow=${encodeURIComponent(verification.id)}`, {
            method: 'code', email: nextEmail,
          }, refreshed.opaqueToken);
          requireCurrent(activeScope);
          emailVerificationFlow.current = { id: verification.id, email: nextEmail };
          emailCurrentFlow.current = undefined;
          return true;
        }
        const flow = emailVerificationFlow.current;
        if (!flow || flow.email !== normalized) throw new Error('Your email change request expired. Try again.');
        const { response, body } = await postFlow(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`, {
          method: 'code', code,
        }, current.opaqueToken);
        if (!response.ok) throw providerError(response, body);
        const updated = await exchangeSessionToken(current.opaqueToken);
        await changeAuthSession(async () => {
          requireCurrent(expected);
          await applySessionRef.current?.(updated);
          emailVerificationFlow.current = undefined;
          pendingEmail.current = undefined;
        });
        return true;
      },
      async requestDeletionCode() {
        if (demoMode) return;
        const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
        const current = latestSession.current;
        if (!current || !email) throw new Error('Your session expired. Sign in again.');
        const flow = await getFlow('/self-service/login/api?refresh=true', current.opaqueToken);
        await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
        requireCurrent(expected);
        deletionFlow.current = { id: flow.id, email: email.toLowerCase() };
      },
      async verifyAndDelete(code) {
        if (!user) throw new Error('Your session expired. Sign in again.');
        let deletedScope = scope.current;
        if (!demoMode) {
          const currentSession = latestSession.current;
          const currentScope = scope.current;
          const flow = deletionFlow.current;
          if (!email || !sessionId || !currentSession || !currentScope || currentScope.id !== sessionId || !flow) {
            throw new Error('Your session expired. Sign in again.');
          }
          if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
          const { response, body } = await postFlow(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, {
            method: 'code', identifier: email.toLowerCase(), code,
          }, currentSession.opaqueToken);
          if (!response.ok || typeof body.session_token !== 'string') throw providerError(response, body);
          const fresh = await exchangeSessionToken(body.session_token);
          requireCurrent(currentScope);
          if (fresh.accountId !== user.id || currentScope.accountId !== user.id) {
            throw new Error('Use the code for the account you want to delete.');
          }
          await api.deleteAccount(currentScope.id, fresh.accessToken);
          deletedScope = currentScope;
          deletionFlow.current = undefined;
        }
        try {
          await Promise.all([
            clearDeletedPushDevices(user.id),
            clearPendingRoundUpload(user.id),
            clearRoundDraft(user.id),
            AsyncStorage.getAllKeys().then((keys) =>
              AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(inviteStoragePrefix(user.id))))),
          ]);
        } finally {
          await signOut(deletedScope);
        }
      },
      async reloadProfile() {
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
  }, [accountBoundary, cancelCode, codeRequestRetryAt, email, loading, sessionError, sessionId, user]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('SessionProvider is missing');
  return context;
}

type DataList = 'friends' | 'groups' | 'templates';
export type ListStatus = 'loading' | 'ready' | 'error';

type DataContextValue = {
  people: Person[];
  groups: Group[];
  templates: Template[];
  addGroup: (name: string, memberIds?: string[]) => Promise<string>;
  saveGroup: (id: string, name: string, memberIds: string[]) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
  listStatus: Record<DataList, ListStatus>;
  refresh: (list?: DataList) => Promise<void>;
};
const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: PropsWithChildren) {
  const { sessionId, user, loading: sessionLoading } = useSession();
  const [people, setPeople] = useState<Person[]>(demoMode ? demoPeople : []);
  const [storedGroups, setGroups] = useState<Omit<Group, 'members'>[]>(demoMode ? demoGroups : []);
  const [templates, setTemplates] = useState<Template[]>(demoMode ? demoTemplates : []);
  const account = useRef(user?.id);
  const initialStatus = demoMode ? 'ready' : 'loading';
  const [listStatus, setListStatus] = useState<DataContextValue['listStatus']>({
    friends: initialStatus, groups: initialStatus, templates: initialStatus,
  });
  const refreshSequence = useRef({ friends: 0, groups: 0, templates: 0 });
  const groupRevision = useRef(0);
  const groupAttempts = useRef(new Map<string, string>());
  const groups = useMemo(() => {
    const friends = new Map(people.map((person) => [person.id, person]));
    return storedGroups.map((item) => ({
      ...item,
      members: item.memberIds.map((id) => friends.get(id)).filter((person): person is Person => Boolean(person)),
    }));
  }, [people, storedGroups]);

  const refresh = useCallback(async (list?: DataList) => {
    if (demoMode) return;
    if (!sessionId || !user?.username) return;
    const accountId = user.id;
    async function load<T>(name: DataList, read: () => Promise<T>, apply: (value: T) => void) {
      if (list && list !== name) return;
      const request = ++refreshSequence.current[name];
      const current = () => request === refreshSequence.current[name] && account.current === accountId;
      setListStatus((status) => ({ ...status, [name]: 'loading' }));
      try {
        const value = await read();
        if (!current()) return;
        apply(value);
        setListStatus((status) => ({ ...status, [name]: 'ready' }));
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof ResponseError && [401, 403, 404].includes(cause.response.status)) {
          if (name === 'friends') setPeople([]);
          else if (name === 'groups') setGroups([]);
          else setTemplates([]);
        }
        setListStatus((status) => ({ ...status, [name]: 'error' }));
      }
    }
    await Promise.all([
      load('friends', () => api.friends(sessionId), setPeople),
      load('groups', async () => {
        let revision: number;
        let snapshot: Awaited<ReturnType<typeof api.groups>>;
        do {
          revision = groupRevision.current;
          snapshot = await api.groups(sessionId);
        } while (revision !== groupRevision.current && account.current === accountId);
        return snapshot;
      }, setGroups),
      load('templates', () => api.templates(sessionId), setTemplates),
    ]);
  }, [sessionId, user?.id, user?.username]);

  useEffect(() => {
    if (!demoMode && account.current !== user?.id) {
      account.current = user?.id;
      groupAttempts.current.clear();
      setPeople([]);
      setGroups([]);
      setTemplates([]);
    }
    if (!sessionLoading) void refresh();
  }, [user?.id, sessionLoading, refresh]);

  const addGroup = async (name: string, memberIds: string[] = []) => {
    if (demoMode) {
      const id = `g-${Date.now()}`;
      setGroups((current) => [...current, { id, name, memberIds }]);
      return id;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    const attempt = JSON.stringify([name.trim(), [...new Set(memberIds)].sort()]);
    const idempotencyKey = groupAttempts.current.get(attempt) ?? newIdempotencyKey();
    groupAttempts.current.set(attempt, idempotencyKey);
    const created = await api.createGroup(name, memberIds, sessionId, idempotencyKey);
    groupAttempts.current.delete(attempt);
    groupRevision.current += 1;
    setGroups((current) => [...current.filter(({ id }) => id !== created.id), created]);
    return created.id;
  };

  const saveGroup = async (id: string, name: string, memberIds: string[]) => {
    if (demoMode) {
      setGroups((current) => current.map((group) => group.id === id ? { ...group, name, memberIds } : group));
      return;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    const saved = await api.saveGroup(id, name, memberIds, sessionId);
    groupRevision.current += 1;
    setGroups((current) => current.map((group) => group.id === id ? saved : group));
  };

  const deleteGroup = async (id: string) => {
    if (!demoMode) {
      if (!sessionId) throw new Error('Your session expired. Please sign in again.');
      await api.deleteGroup(id, sessionId);
    }
    groupRevision.current += 1;
    setGroups((current) => current.filter((group) => group.id !== id));
  };

  return <DataContext.Provider value={{ people, groups, templates, listStatus, addGroup, saveGroup, deleteGroup, refresh }}>{children}</DataContext.Provider>;
}
export function useData() { const context = useContext(DataContext); if (!context) throw new Error('DataProvider is missing'); return context; }
