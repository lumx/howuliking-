import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoundAccess, roundRouteId } from '../src/features/rounds/round-access.ts';

test('round links accept either UUID case and reject invalid or ambiguous route parameters', () => {
  const id = '26378554-336d-4902-a98b-1bd68b28e61d';
  assert.equal(roundRouteId(id), id);
  assert.equal(roundRouteId(id.toUpperCase()), id);
  assert.equal(roundRouteId('not-a-round'), undefined);
  assert.equal(roundRouteId([id, id]), undefined);
});

test('time spent waiting for the response consumes the offline window', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 25_000;
  let hidden = 0;
  const access = new RoundAccess(() => now);
  assert.equal(access.renew(0, () => hidden++), true);
  now = 30_000;
  assert.equal(access.valid, false);
  t.mock.timers.tick(5_000);
  assert.equal(hidden, 1);
  assert.equal(access.renew(0, () => hidden++), false);
  assert.equal(hidden, 2);
});

test('renewal replaces the old deadline and blur cancels it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const access = new RoundAccess(() => now);
  const unexpected = () => assert.fail('Expired after replacement or blur');
  access.renew(now, unexpected);
  now = 15_000;
  t.mock.timers.tick(15_000);
  access.renew(now, unexpected);
  now = 30_000;
  t.mock.timers.tick(15_000);
  assert.ok(access.valid);
  access.clear();
  assert.equal(access.valid, false);
  t.mock.timers.tick(30_000);
});
