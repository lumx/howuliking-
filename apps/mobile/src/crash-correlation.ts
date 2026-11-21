const trace = /^[0-9a-f]{32}$/;
const request = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

let enabled = false;
let recent: { expires: number; tags: Record<string, string> } | undefined;

export function setCrashCorrelationEnabled(value: boolean) {
  enabled = value;
  recent = undefined;
}

export function clearCrashCorrelation() {
  recent = undefined;
}

export function noteCrashCorrelation(response: Response) {
  if (!enabled) return;
  const traceId = response.headers.get('X-Trace-ID') ?? '';
  const requestId = response.headers.get('X-Request-ID') ?? '';
  const tags: Record<string, string> = {};
  if (trace.test(traceId)) tags.trace_id = traceId;
  if (request.test(requestId)) tags.request_id = requestId;
  if (Object.keys(tags).length) recent = { expires: Date.now() + 30_000, tags };
}

export function crashCorrelation() {
  return recent && recent.expires >= Date.now() ? recent.tags : undefined;
}
