import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const subscription = '() => ({remove(){}})';
registerProvider('/product-analytics.tsx', {
  'react-native': `export const Platform={OS:'ios'}, Text=()=>null, AppState={currentState:'active',addEventListener:${subscription}}`,
  'expo-network': `export const addNetworkStateListener=${subscription}`,
  'expo-constants': 'export default {}',
  'expo-crypto': 'export { randomUUID } from "node:crypto"',
  '@react-native-async-storage/async-storage': 'export default globalThis.analyticsFixture.storage',
  '@howuliking/api-client': 'export class ProductAnalyticsApi {constructor(){return globalThis.analyticsFixture.api}}; export class ResponseError extends Error {}',
  '@/api': 'export const createApiConfiguration=()=>({}), isApiSessionCurrent=()=>true',
  '@/state': 'export const useSession=()=>({sessionId:"session",sessionAccountId:"voter"})',
  '@/components/ui': 'export const Button=()=>null, Notice=()=>null',
  '@/components/dialog': 'export const AppDialog=()=>null',
  '@/theme': 'export const themedStyles=()=>()=>({}), typography={}',
});
const fixture = globalThis.analyticsFixture = { api: {}, storage: {} };
const { ProductAnalyticsProvider, useProductAnalytics } = await import('../src/product-analytics.tsx');
const mount = () => mountProvider(ProductAnalyticsProvider, useProductAnalytics);
test('a failed marker write and offline withdrawal keep collection stopped through remount and reconnect', async () => {
  let offline = true, attempts = 0;
  let choice = { available:true, decided:true, enabled:true, revision:'grant' };
  const sent = [];
  fixture.storage.getItem = async () => null;
  fixture.storage.setItem = async () => { throw Error('disk full'); };
  fixture.storage.removeItem = async () => {};
  fixture.api.getProductAnalytics = async () => choice;
  fixture.api.recordProductEvent = async ({productEvent}) => { sent.push(productEvent.name); };
  fixture.api.setProductAnalytics = async ({productDecision}) => {
    attempts++;
    assert.equal(productDecision.enabled, false);
    assert.equal(productDecision.revision, 'grant');
    if (offline) throw Error('disconnected');
    return choice = { ...choice, enabled:false, revision:'withdrawn' };
  };
  let app = await mount();
  try {
    assert.deepEqual(sent, ['APP_ACTIVE']);
    await act(async () => app.state.decide(false));
    assert.ok(attempts > 0);
    assert.equal(app.state.pending, true);
    assert.equal(app.state.currentGrant(), undefined);
    app.state.record('BELL_OPEN');
    await app.close();
    app = await mount();
    assert.equal(app.state.pending, true);
    app.state.record('BELL_OPEN');
    offline = false;
    await act(async () => app.state.refresh());
    assert.equal(app.state.choice.enabled, false);
    assert.equal(app.state.pending, false);
    assert.deepEqual(sent, ['APP_ACTIVE']);
  } finally { await app.close(); }
});

test('a rate-limited tap retries with the original event ID', async () => {
  const { ResponseError } = await import('@howuliking/api-client');
  const taps = [];
  fixture.storage.getItem = async () => null;
  fixture.api.getProductAnalytics = async () => ({ available:true, decided:true, enabled:true, revision:'grant' });
  fixture.api.recordProductEvent = async ({ productEvent }) => {
    if (productEvent.name !== 'PUSH_OPEN') return;
    taps.push(productEvent.id);
    if (taps.length === 1) throw Object.assign(new ResponseError(), { response: { status: 429 } });
  };
  const app = await mount();
  try {
    app.state.record('PUSH_OPEN', undefined, undefined, {
      dispatchId: 'dispatch', destinationId: 'round', notificationKind: 'ROUND_INVITE',
    });
    await act(async () => app.state.refresh());
    assert.equal(taps.length, 2);
    assert.equal(taps[1], taps[0]);
  } finally { await app.close(); }
});
