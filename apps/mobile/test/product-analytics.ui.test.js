import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ Platform: {OS:'ios'}, Text: ()=>null, AppState: {currentState:'active',addEventListener:() => ({remove(){}})} }));
jest.doMock("expo-network", () => ({ addNetworkStateListener: () => ({remove(){}}) }));
jest.doMock("expo-constants", () => ({ __esModule: true, default: {} }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: fixture.storage }));
jest.doMock("@howuliking/api-client", () => {
  class ProductAnalyticsApi {constructor(){return fixture.api}}
  ;
  class ResponseError extends Error {}
  return { ProductAnalyticsApi, ResponseError };
});
jest.doMock("@/api", () => ({ createApiConfiguration: ()=>({}), isApiSessionCurrent: ()=>true }));
jest.doMock("@/state", () => ({ useSession: ()=>({sessionId:"session",sessionAccountId:"voter"}) }));
jest.doMock("@/components/ui", () => ({ Button: ()=>null, Notice: ()=>null }));
jest.doMock("@/components/dialog", () => ({ AppDialog: ()=>null }));
jest.doMock("@/theme", () => ({ themedStyles: ()=>()=>({}), typography: {} }));
const fixture = { api: {}, storage: {} };
const { ProductAnalyticsProvider, useProductAnalytics } = require('../src/product-analytics.tsx');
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
});

test('a rate-limited tap retries with the original event ID', async () => {
  const { ResponseError } = require('@howuliking/api-client');
  const taps = [];
  fixture.storage.getItem = async () => null;
  fixture.api.getProductAnalytics = async () => ({ available:true, decided:true, enabled:true, revision:'grant' });
  fixture.api.recordProductEvent = async ({ productEvent }) => {
    if (productEvent.name !== 'PUSH_OPEN') return;
    taps.push(productEvent.id);
    if (taps.length === 1) throw Object.assign(new ResponseError(), { response: { status: 429 } });
  };
  const app = await mount();
  app.state.record('PUSH_OPEN', undefined, undefined, {
    dispatchId: 'dispatch', destinationId: 'round', notificationKind: 'ROUND_INVITE',
  });
  await act(async () => app.state.refresh());
  assert.equal(taps.length, 2);
  assert.equal(taps[1], taps[0]);
});
