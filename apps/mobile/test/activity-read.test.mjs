import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useState } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const fixture = globalThis.activityReadFixture = {};
registerProvider('/activity-read.tsx', {
  'react-native': 'export const AppState = { currentState: "active", addEventListener: () => ({ remove() {} }) };',
  'expo-network': 'export const addNetworkStateListener = () => ({ remove() {} });',
  'expo-crypto': 'export const randomUUID = () => String(++globalThis.activityReadFixture.visit);',
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
  '@/api': `
    export const api = { clients: () => ({ activity: { markActivityRead: ({id}) => globalThis.activityReadFixture.read(id) } }) };
    export const isApiSessionCurrent = () => true;
  `,
  '@/api-errors': `
    export const describeApiError = async error => ({ status: error.status, retryAfterSeconds: error.retryAfterSeconds });
    export { writeOutcomeUncertain } from ${JSON.stringify(import.meta.resolve('../src/client-policy.ts'))};
  `,
  '@/state': 'export const useSession = () => ({ sessionId: globalThis.activityReadFixture.session, demoMode: false });',
  '@/use-focused-reload': 'export const useFocusedReload = () => {};',
  '@/foreground-notifications': 'export const foregroundPush = { subscribe: () => () => {} };',
});

const { ActivityReadProvider, useActivityRead } = await import('../src/activity-read.tsx');

async function openActivity(t, read) {
  fixture.read = read;
  fixture.visit = 0;
  fixture.session = 'session';
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  function Session({ children }) {
    const [session, switchSession] = useState('session');
    fixture.session = session;
    fixture.switchSession = switchSession;
    return createElement(ActivityReadProvider, null, children);
  }
  const app = await mountProvider(Session, useActivityRead);
  t.after(() => app.close());
  return {
    get state() { return app.state; },
    mark: (...ids) => act(async () => ids.forEach(id => app.state.markRead(id))),
    advance: elapsed => act(async () => t.mock.timers.tick(elapsed)),
  };
}

test('an individual read is deduplicated and retries independently of the next row', async t => {
  const calls = [];
  const app = await openActivity(t, async id => {
    calls.push(id);
    if (calls.length === 1) throw { status: 500 };
  });
  await app.mark('first', 'first', 'second');
  assert.deepEqual(calls, ['first', 'second']);
  assert.deepEqual(app.state.readStatuses, { first: 'pending' });
  assert.equal(app.state.revision, 1);
  await app.advance(1_000);
  assert.deepEqual(calls, ['first', 'second', 'first']);
  assert.deepEqual(app.state.readStatuses, {});
  assert.equal(app.state.revision, 2);
});

test('an individual read exposes a manual retry after repeated transport failure', async t => {
  let attempts = 0;
  const app = await openActivity(t, async () => {
    if (++attempts < 4) throw new TypeError('Connection lost');
  });
  await app.mark('first');
  await app.advance(1_000);
  await app.advance(2_000);
  assert.equal(attempts, 3);
  assert.deepEqual(app.state.readStatuses, { first: 'failed' });
  await app.mark('first');
  assert.equal(attempts, 4);
  assert.deepEqual(app.state.readStatuses, {});
  assert.equal(app.state.revision, 1);
});

test('read retries respect a service Retry-After value', async t => {
  const calls = [];
  const app = await openActivity(t, async id => {
    calls.push(id);
    if (calls.length === 1) throw { status: 429, retryAfterSeconds: 4 };
  });
  await app.mark('first', 'second');
  await app.advance(3_999);
  assert.deepEqual(calls, ['first']);
  await app.advance(1);
  assert.deepEqual(calls, ['first', 'first', 'second']);
});

test('only the latest bell visit may claim the bulk inbox write', async t => {
  const app = await openActivity(t, async () => {});
  const first = app.state.beginInboxVisit();
  const release = app.state.claimInboxVisit(first);
  assert.equal(typeof release, 'function');
  assert.equal(app.state.claimInboxVisit(first), undefined);
  release();
  assert.equal(typeof app.state.claimInboxVisit(first), 'function');
  const second = app.state.beginInboxVisit();
  release();
  assert.equal(app.state.claimInboxVisit(first), undefined);
  assert.equal(typeof app.state.claimInboxVisit(second), 'function');
});

test('a visit started before an account change cannot open the next account’s inbox', async t => {
  const app = await openActivity(t, async () => {});
  const visit = app.state.beginInboxVisit();
  await act(async () => fixture.switchSession('different-session'));
  assert.equal(app.state.claimInboxVisit(visit), undefined);
  assert.equal(typeof app.state.claimInboxVisit(app.state.beginInboxVisit()), 'function');
});
