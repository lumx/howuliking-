import { requestDeadlines } from './client-policy.ts';

export type ApiAuth = {
  isCurrent: (sessionId: string) => boolean;
  getAccessToken: (sessionId: string) => Promise<string | undefined>;
  refreshAccessToken: (sessionId: string) => Promise<string | undefined>;
};

type Credentials = { sessionId: string | undefined; freshToken?: string } | { anonymous: true } | { logoutToken: string };
type FetchRequest = (url: string, init?: RequestInit) => Promise<Response>;

type RequestDiagnostic = {
  attemptId: string;
  finish(result: {
    outcome: 'HTTP_ERROR' | 'TIMEOUT' | 'NETWORK_ERROR';
    status?: number;
    headers?: Headers;
  }): void;
};

export class ApiSessionError extends Error {
  constructor() {
    super('This request needs an active session. Sign in or try again.');
    this.name = 'ApiSessionError';
  }
}

export class ApiTimeoutError extends Error {
  constructor() {
    super('The API request timed out.');
    this.name = 'ApiTimeoutError';
  }
}

function abortReason(signal: AbortSignal) {
  return signal.reason ?? Object.assign(new Error('The request was canceled.'), { name: 'AbortError' });
}

async function withDeadline<T>(
  task: () => Promise<T>, abort: () => void, signal: AbortSignal | null | undefined, milliseconds: number,
): Promise<T> {
  if (signal?.aborted) {
    abort();
    throw abortReason(signal);
  }
  let cancel!: (reason: unknown) => void;
  const interrupted = new Promise<never>((_resolve, reject) => { cancel = reject; });
  const stop = (reason: unknown) => {
    cancel(reason);
    abort();
  };
  const onAbort = () => stop(abortReason(signal!));
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => stop(new ApiTimeoutError()), milliseconds);
  try {
    return await Promise.race([task(), interrupted]);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    clearTimeout(timer);
  }
}

export function createApiTransport(
  baseUrl: string, fetchRequest: FetchRequest, getAuth: () => ApiAuth | undefined, timeoutMs = requestDeadlines.apiMs,
  observe?: (path: string) => RequestDiagnostic | undefined,
) {
  const origin = new URL(baseUrl).origin;
  const refreshes = new Map<string, Promise<string | undefined>>();

  async function recover(auth: ApiAuth, sessionId: string, rejectedToken: string) {
    const running = refreshes.get(sessionId);
    if (running) return running;
    const task = (async () => {
      const latest = await auth.getAccessToken(sessionId);
      if (!auth.isCurrent(sessionId)) return undefined;
      if (latest && latest !== rejectedToken) return latest;
      return auth.refreshAccessToken(sessionId);
    })();
    refreshes.set(sessionId, task);
    try {
      return await task;
    } finally {
      if (refreshes.get(sessionId) === task) refreshes.delete(sessionId);
    }
  }

  return async (url: string, init: RequestInit, credentials: Credentials, deadlineMs = timeoutMs) => {
    const target = new URL(url, baseUrl);
    if (target.origin !== origin || target.username || target.password) {
      throw new Error('The API request origin is not trusted.');
    }
    const headers = new Headers(init.headers);
    headers.delete('Authorization');
    const request = { ...init, headers, redirect: 'error' as const, credentials: 'omit' as const };

    async function fetchBounded(checkCurrent: () => void = () => {}) {
      const controller = new AbortController();
      const bounded = <T>(task: () => Promise<T>) =>
        withDeadline(task, () => controller.abort(), request.signal, deadlineMs);
      const diagnostic = 'sessionId' in credentials ? observe?.(target.pathname) : undefined;
      const outgoing = new Headers(headers);
      if (diagnostic) outgoing.set('X-Mobile-Attempt-ID', diagnostic.attemptId);
      let response: Response;
      try {
        response = await bounded(() => fetchRequest(target.href, {
          ...request, headers: outgoing, signal: controller.signal,
        }));
      } catch (error) {
        if (!request.signal?.aborted) {
          diagnostic?.finish({ outcome: error instanceof ApiTimeoutError ? 'TIMEOUT' : 'NETWORK_ERROR' });
        }
        throw error;
      }
      if (response.status >= 400) {
        diagnostic?.finish({ outcome: 'HTTP_ERROR', status: response.status, headers: response.headers });
      }
      const read = <T>(reader: () => Promise<T>) => async () => {
        checkCurrent();
        try {
          const value = await bounded(reader);
          checkCurrent();
          return value;
        } catch (error) {
          if (error instanceof ApiTimeoutError && response.status < 400 && !request.signal?.aborted) {
            checkCurrent();
            diagnostic?.finish({ outcome: 'TIMEOUT', status: response.status, headers: response.headers });
          }
          throw error;
        }
      };
      response.json = read(response.json.bind(response));
      response.arrayBuffer = read(response.arrayBuffer.bind(response));
      response.text = read(response.text.bind(response));
      return Object.assign(response, {
        // Streaming must obey the same account checks, cancellation and body deadline.
        pipeBodyTo: (destination: () => WritableStream<Uint8Array>) => read(async () => {
          if (!response.body) throw new Error('Missing media body');
          await response.body.pipeTo(destination(), { signal: controller.signal });
        })(),
      });
    }

    if ('anonymous' in credentials) return fetchBounded();

    if ('logoutToken' in credentials) {
      headers.set('Authorization', `Bearer ${credentials.logoutToken}`);
      return fetchBounded();
    }

    const auth = getAuth();
    const { sessionId, freshToken } = credentials;
    if (!auth || !sessionId) throw new ApiSessionError();

    const checkCurrent = () => {
      if (request.signal?.aborted) throw abortReason(request.signal);
      if (getAuth() !== auth || !auth.isCurrent(sessionId)) throw new ApiSessionError();
    };

    function send(token: string) {
      checkCurrent();
      headers.set('Authorization', `Bearer ${token}`);
      return fetchBounded(checkCurrent);
    }

    checkCurrent();
    const token = freshToken ?? await auth.getAccessToken(sessionId);
    if (!token) throw new ApiSessionError();
    let response = await send(token);
    checkCurrent();
    if (response.status === 401 && !freshToken) {
      const updatedToken = await recover(auth, sessionId, token);
      checkCurrent();
      const method = (request.method ?? 'GET').toUpperCase();
      if (updatedToken && (method === 'GET' || method === 'HEAD')) {
        void response.body?.cancel().catch(() => {});
        response = await send(updatedToken);
        checkCurrent();
      }
    }

    return response;
  };
}
