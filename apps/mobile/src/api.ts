import { requestDeadlines } from '@/client-policy';
import {
  Configuration,
  DiagnosticsApi,
  MediaApi,
  type Profile,
  type FetchAPI,
  type MediaVariant,
} from '@howuliking/api-client';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { noteCrashCorrelation } from './crash-correlation';
import { beginDiagnostic } from './diagnostic-events';
import { createApiTransport, type ApiAuth } from './api-transport';

const baseUrl: string = Constants.expoConfig?.extra?.apiBaseUrl;
if (!baseUrl) throw new Error('Expo did not resolve an API URL for this build.');

let auth: ApiAuth | undefined;
const fetchApi = createApiTransport(baseUrl, async (url, init) => {
  const response = await (expoFetch as unknown as FetchAPI)(url, init);
  if (!init?.signal?.aborted) noteCrashCorrelation(response);
  return response;
}, () => auth, requestDeadlines.apiMs, (path) =>
  beginDiagnostic('API', path !== '/v1/diagnostics/mobile' && path !== '/v1/me/diagnostics-consent'));

export function setApiAuthAdapter(adapter: ApiAuth) {
  auth = adapter;
  return () => {
    if (auth === adapter) auth = undefined;
  };
}

export function diagnosticsApi(sessionId: string) {
  return new DiagnosticsApi(createApiConfiguration({ sessionId, deadlineMs: requestDeadlines.diagnosticsMs }));
}

export function isApiSessionCurrent(sessionId: string) {
  return auth?.isCurrent(sessionId) ?? false;
}

export type Question = { id: string; prompt: string; position: number };
export const termsVersion = 2;
export const usernamePattern = /^[a-zA-Z0-9_]{3,24}$/;
export const usernameHint = '3–24 letters, numbers, or underscores.';
export type Person = Profile;
export type Template = { id: string; title: string; questions: Question[]; isPublic?: boolean; shareId?: string | null;
  description?: string; tagIds?: string[]; borrowed?: boolean; sourceId?: string; sourceShareId?: string;
  listed?: boolean; everListed?: boolean; editRevision?: number; phone?: boolean };

export function createApiConfiguration(options: {
  sessionId?: string; freshToken?: string; deadlineMs?: number;
}) {
  const { sessionId, freshToken, deadlineMs } = options;
  return new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, { sessionId, freshToken }, deadlineMs),
  });
}

export function signOutConfiguration(logoutToken: string) {
  return new Configuration({
    basePath: baseUrl,
    fetchApi: (url, init) => fetchApi(String(url), init ?? {}, { logoutToken }),
  });
}

export const newIdempotencyKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const apiBaseUrl = baseUrl;

export async function fetchMedia(id: string, sessionId: string, signal: AbortSignal, variant?: MediaVariant) {
  const media = new MediaApi(createApiConfiguration({ sessionId }));
  return (await media.getMediaRaw({ id, variant }, { signal })).raw;
}
