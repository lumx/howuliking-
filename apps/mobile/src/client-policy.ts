// Shipped with each mobile build. ADR 0004 defines the maximum time private content can stay visible.
export const privateViewTiming = {
  maxAgeMs: 30_000,
  roundPollMs: 15_000,
  openHostPollMs: 10_000,
  retryMs: 5_000,
  feedPollMs: 15_000,
};

export function staggeredPollMs(intervalMs: number, random = Math.random()) {
  return intervalMs + Math.round(intervalMs * 0.1 * (2 * random - 1));
}

export function backgroundRetryAt(retryAfterSeconds: number, now = Date.now(), random = Math.random()) {
  return now + 1_000 * retryAfterSeconds + Math.floor(1_000 * random);
}

export const searchDebounceMs = 180;

export const requestDeadlines = {
  apiMs: 20_000,
  diagnosticsMs: 8_000,
  authMs: 8_000,
  signOutStepMs: 5_000,
  pushRegistrationMs: 10_000,
};

export function writeOutcomeUncertain(status?: number) {
  return !status || status === 408 || status >= 500;
}

// Retry-After can be longer than the largest signed 32-bit timer delay.
export function onRetryDue(deadline: number | undefined, retry: () => void) {
  if (deadline === undefined) return;
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    const remaining = deadline - Date.now();
    if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    else retry();
  };
  check();
  return () => clearTimeout(timer);
}
