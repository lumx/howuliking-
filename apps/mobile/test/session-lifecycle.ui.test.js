import assert from 'node:assert/strict';

const {
  accessTokenNeedsRefresh,
  accountChanged,
  clearFlowRefs,
  sessionIdentityChanged,
} = require('../src/session-lifecycle.ts');

test('session identity helpers distinguish account changes from provider rotation', () => {
  const first = { accountId: 'account-a', providerId: 'provider-a' };
  assert.equal(sessionIdentityChanged(first, first), false);
  assert.equal(sessionIdentityChanged(first, { accountId: 'account-a', providerId: 'provider-b' }), true);
  assert.equal(accountChanged(first, { accountId: 'account-a', providerId: 'provider-b' }), false);
  assert.equal(accountChanged(first, { accountId: 'account-b', providerId: 'provider-a' }), true);
});

test('tokens inside the refresh window renew before expiry', () => {
  const now = 1_700_000_000_000;
  assert.equal(accessTokenNeedsRefresh(Math.floor(now / 1000) + 29, now), true);
  assert.equal(accessTokenNeedsRefresh(Math.floor(now / 1000) + 31, now), false);
});

test('clearing flow refs invalidates every pending account operation', () => {
  const first = { current: 'pending' };
  const second = { current: 'pending' };
  clearFlowRefs(first, second);
  assert.equal(first.current, undefined);
  assert.equal(second.current, undefined);
});
