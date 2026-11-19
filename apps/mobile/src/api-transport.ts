export type ApiAuth = {
  isCurrent: (sessionId: string) => boolean;
  getAccessToken: (sessionId: string) => Promise<string | undefined>;
  refreshAccessToken: (sessionId: string) => Promise<string | undefined>;
};

type Credentials = { sessionId: string | undefined; freshToken?: string } | { anonymous: true } | { logoutToken: string };
type FetchRequest = (url: string, init?: RequestInit) => Promise<Response>;

export class ApiSessionError extends Error {
  constructor() {
    super('This request needs an active session. Sign in or try again.');
    this.name = 'ApiSessionError';
  }
}

export function createApiTransport(baseUrl: string, fetchRequest: FetchRequest, getAuth: () => ApiAuth | undefined) {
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

  return async (url: string, init: RequestInit, credentials: Credentials): Promise<Response> => {
    const target = new URL(url, baseUrl);
    if (target.origin !== origin || target.username || target.password) {
      throw new Error('The API request origin is not trusted.');
    }
    const headers = new Headers(init.headers);
    headers.delete('Authorization');
    const request = { ...init, headers, redirect: 'error' as const, credentials: 'omit' as const };
    if ('anonymous' in credentials) return fetchRequest(target.href, request);

    if ('logoutToken' in credentials) {
      headers.set('Authorization', `Bearer ${credentials.logoutToken}`);
      return fetchRequest(target.href, request);
    }

    const auth = getAuth();
    const { sessionId, freshToken } = credentials;
    if (!auth || !sessionId) throw new ApiSessionError();

    const checkCurrent = () => {
      if (request.signal?.aborted) {
        throw request.signal.reason ?? new Error('The request was canceled.');
      }
      if (getAuth() !== auth || !auth.isCurrent(sessionId)) throw new ApiSessionError();
    };

    function send(token: string) {
      checkCurrent();
      headers.set('Authorization', `Bearer ${token}`);
      return fetchRequest(target.href, { ...request, headers: new Headers(headers) });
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

    const json = response.json.bind(response);
    const arrayBuffer = response.arrayBuffer.bind(response);
    response.json = async () => {
      const value = await json();
      checkCurrent();
      return value;
    };
    response.arrayBuffer = async () => {
      const value = await arrayBuffer();
      checkCurrent();
      return value;
    };
    return response;
  };
}
