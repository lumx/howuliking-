// Shipped with each mobile build. ADR 0004 defines the maximum time private content can stay visible.
export const privateViewTiming = {
  maxAgeMs: 30_000,
  roundPollMs: 15_000,
  openHostPollMs: 10_000,
  retryMs: 5_000,
  feedPollMs: 30_000,
};

export const searchDebounceMs = 180;

export const requestDeadlines = {
  apiMs: 20_000,
  diagnosticsMs: 8_000,
  authMs: 8_000,
  signOutStepMs: 5_000,
  pushRegistrationMs: 10_000,
};
