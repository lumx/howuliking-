import 'react-native-url-polyfill/auto';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { isReviewAddress } from '@/store-review';
import { requestDeadlines } from '@/client-policy';
import { AccountsApi } from '@howuliking/api-client';
import { signOutConfiguration } from '@/api';
import { unregisterPushDevice } from '@/push';
import { beginDiagnostic } from '@/diagnostic-events';
import { signOutMarker } from './pending-sign-out';

const authFetch = expoFetch as unknown as typeof fetch;
export const authBaseUrl = Constants.expoConfig?.extra?.authBaseUrl ?? process.env.EXPO_PUBLIC_AUTH_URL;
const authOrigin = authBaseUrl ? new URL(authBaseUrl).origin : undefined;

export type AuthJson = Record<string, any>;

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

function authUrl(path: string) {
  if (!authBaseUrl || !authOrigin) throw new Error('Email sign-in is unavailable on this build.');
  const target = new URL(path, `${authBaseUrl.replace(/\/$/, '')}/`);
  if (target.origin !== authOrigin || target.username || target.password) {
    throw new Error('The sign-in service origin is not trusted.');
  }
  return target;
}

async function responseBody(response: Response): Promise<AuthJson> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value as AuthJson : {};
  } catch {
    return {};
  }
}

export async function authRequest(path: string, init: RequestInit = {}) {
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
    if (response.status >= 400) diagnostic?.finish({ outcome: 'HTTP_ERROR', status: response.status, headers: response.headers });
    return { response, body: response.status === 204 ? {} : await responseBody(response) };
  } catch (error) {
    if (!init.signal?.aborted) diagnostic?.finish({ outcome: timeout?.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR' });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function providerError(response: Response, body: AuthJson): AuthError {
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

export async function registrationAvailable() {
  const { response, body } = await authRequest('/admission');
  return response.status === 200 && body.registrationOpen === true;
}

export async function getFlow(path: string, sessionToken?: string): Promise<AuthJson> {
  const headers = sessionToken ? { 'X-Session-Token': sessionToken } : undefined;
  const { response, body } = await authRequest(path, { headers });
  if (!response.ok || typeof body.id !== 'string') throw providerError(response, body);
  return body;
}

export async function postFlow(path: string, payload: AuthJson, sessionToken?: string): Promise<{ response: Response; body: AuthJson }> {
  return authRequest(path, {
    method: 'POST',
    headers: sessionToken ? { 'X-Session-Token': sessionToken } : undefined,
    body: JSON.stringify(payload),
  });
}

export function decodeJwt(token: string): AuthJson {
  try {
    const encoded = token.split('.')[1];
    if (!encoded) return {};
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (encoded.length % 4)) % 4);
    return JSON.parse(atob(padded)) as AuthJson;
  } catch {
    return {};
  }
}

export type KratosSession = {
  opaqueToken: string;
  accessToken: string;
  accountId: string;
  email: string;
  needsEmailVerification: boolean;
  providerId: string;
  expiresAt: number;
  marker: NonNullable<ReturnType<typeof signOutMarker>>;
};

function identityEmail(body: AuthJson, claims: AuthJson) {
  const identity = body.identity as AuthJson | undefined;
  const traits = identity?.traits as AuthJson | undefined;
  const addresses = Array.isArray(identity?.verifiable_addresses) ? identity.verifiable_addresses as AuthJson[] : [];
  const address = addresses.find((item) => typeof item.value === 'string')?.value;
  const email = typeof traits?.email === 'string' ? traits.email : address;
  return email ?? (typeof claims.email === 'string' ? claims.email : '');
}

export async function exchangeSessionToken(opaqueToken: string): Promise<KratosSession> {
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
  const marker = signOutMarker(accountId, providerId, claims.session_end);
  if (!marker || typeof accountId !== 'string' || claims.sub !== accountId || typeof providerId !== 'string' || claims.sid !== providerId
      || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= Date.now() / 1000) {
    throw new AuthError(response.status, 'The sign-in service returned an invalid session.');
  }
  const email = identityEmail(body, claims).toLowerCase();
  if (isReviewAddress(email) || claims.store_review !== undefined) {
    if (!isReviewAddress(email) || claims.store_review !== email || identity?.schema_id !== 'store-review'
        || !Array.isArray(claims.review_password_at) || !claims.review_password_at.length) {
      throw new AuthError(403, 'The review session is invalid.');
    }
  }
  const addresses = identity?.verifiable_addresses;
  return {
    opaqueToken, accessToken, accountId, email,
    needsEmailVerification: Array.isArray(addresses) && addresses.some((a: AuthJson) =>
      typeof a.value === 'string' && a.value.toLowerCase() === email && a.verified === false),
    providerId, marker, expiresAt,
  };
}

export async function revokeSignedOutSession(opaqueToken: string | undefined, session: KratosSession | undefined) {
  let apiRevoked = false;
  try {
    let accessToken = session?.accessToken;
    if (opaqueToken && (!session || session.expiresAt * 1000 <= Date.now() + 5_000 || !decodeJwt(accessToken ?? '').sid)) {
      accessToken = (await exchangeSessionToken(opaqueToken)).accessToken;
    }
    if (accessToken) {
      if (session) void unregisterPushDevice(session.accountId, session.providerId, accessToken).catch(() => {});
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), requestDeadlines.signOutStepMs);
      try {
        await new AccountsApi(signOutConfiguration(accessToken)).revokeCurrentSession({ signal: controller.signal });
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
      method: 'DELETE', body: JSON.stringify({ session_token: opaqueToken }), signal: controller.signal,
    });
    return apiRevoked && (response.ok || response.status === 401);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
