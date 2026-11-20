import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionStorage } from '../src/session-storage.ts';

function fixture({ installed = false, useMarker = true } = {}) {
  let token = 'session-before-update';
  let version = installed ? '1' : null;
  const calls = [];
  const credential = {
    read: async () => { calls.push('read credential'); return token; },
    write: async (value) => { calls.push('write credential'); token = value; },
    clear: async () => { calls.push('clear credential'); token = null; },
  };
  const marker = {
    read: async () => { calls.push('read marker'); return version; },
    write: async (value) => { calls.push('write marker'); version = value; },
  };
  return { credential, marker, calls, storage: createSessionStorage(credential, useMarker ? marker : undefined) };
}

test('missing iOS marker clears the saved credential before marking this installation', async () => {
  const { storage, calls } = fixture();
  assert.equal(await storage.change(storage.read), null);
  assert.deepEqual(calls, ['read marker', 'clear credential', 'write marker', 'read credential']);
  await storage.change(() => storage.write('new-session'));
  assert.equal(await storage.change(storage.read), 'new-session');
});

test('restores an established iOS installation or a session on Android', async () => {
  for (const options of [{ installed: true }, { useMarker: false }]) {
    const { storage, calls } = fixture(options);
    assert.equal(await storage.change(storage.read), 'session-before-update');
    assert.deepEqual(calls, options.installed ? ['read marker', 'read credential'] : ['read credential']);
  }
});

for (const [label, target, operation, expected] of [
  ['marker read', 'marker', 'read', []],
  ['credential deletion', 'credential', 'clear', ['read marker']],
  ['marker creation', 'marker', 'write', ['read marker', 'clear credential']],
]) {
  test(`a failed ${label} prevents credential access and permits a retry`, async () => {
    const app = fixture();
    const { storage, calls } = app;
    const original = app[target][operation];
    app[target][operation] = async () => { throw new Error('unavailable'); };
    await assert.rejects(storage.change(storage.read), /unavailable/);
    assert.deepEqual(calls, expected);
    calls.length = 0;
    await assert.rejects(storage.change(() => storage.write('new-session')), /unavailable/);
    assert.deepEqual(calls, expected);
    app[target][operation] = original;
    assert.equal(await storage.change(storage.read), null);
    await storage.change(() => storage.write('new-session'));
    assert.equal(await storage.change(storage.read), 'new-session');
  });
}

test('restore, sign-in and sign-out are serialized while the marker is being created', async () => {
  const { storage, marker, calls } = fixture();
  const creatingMarker = Promise.withResolvers();
  const finishMarker = Promise.withResolvers();
  const writeMarker = marker.write;
  marker.write = async (value) => {
    creatingMarker.resolve();
    await finishMarker.promise;
    await writeMarker(value);
  };

  const restore = storage.change(storage.read);
  await creatingMarker.promise;
  const signIn = storage.change(() => storage.write('overlapping-session'));
  const signOut = storage.change(storage.clear);
  assert.deepEqual(calls, ['read marker', 'clear credential']);
  finishMarker.resolve();
  assert.equal(await restore, null);
  await Promise.all([signIn, signOut]);
  assert.deepEqual(calls, [
    'read marker', 'clear credential', 'write marker', 'read credential',
    'read marker', 'write credential', 'clear credential',
  ]);
  assert.equal(await storage.change(storage.read), null);
});
