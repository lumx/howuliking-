export type SessionIdentity = {
  accountId: string;
  providerId: string;
};

export function sessionIdentityChanged(previous: SessionIdentity | null | undefined, next: SessionIdentity) {
  return previous?.accountId !== next.accountId || previous?.providerId !== next.providerId;
}

export function accountChanged(previous: SessionIdentity | null | undefined, next: SessionIdentity) {
  return previous?.accountId !== next.accountId;
}

export function accessTokenNeedsRefresh(expiresAt: number, now = Date.now()) {
  return expiresAt <= Math.floor(now / 1000) + 30;
}

export function clearFlowRefs(...refs: { current: unknown }[]) {
  for (const ref of refs) ref.current = undefined;
}
