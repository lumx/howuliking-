// Owner-only tool. The Kratos admin listener is private. All app actions use the public client paths.
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { open, readFile, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { readReviewDetailPhoto } from './fixtures/review-detail-photo.mjs';

const api = 'https://howuliking-api.zhaveli.com';
const auth = 'https://howuliking-auth.zhaveli.com';
const roles = { host: 'Jules', voter: 'Sam', outsider: 'Morgan', deletion: 'Taylor' };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const root = fileURLToPath(new URL('../', import.meta.url));

function requireResult(condition) {
  if (!condition) throw new Error('Review check failed');
}

export function newReviewSet() {
  const group = randomBytes(6).toString('hex');
  return Object.entries(roles).map(([role, displayName]) => ({
    role, displayName, email: role + '-' + group + '@review.howuliking.test',
    password: randomBytes(24).toString('base64url'),
  }));
}

async function request(url, expected, method = 'GET', body, headers = {}) {
  const response = await fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  requireResult(response.status === expected);
  if (expected !== 204 && expected < 400) return response.json();
}

async function login(account, work) {
  const flow = await request(auth + '/self-service/login/api', 200);
  requireResult(uuid.test(flow.id));
  const result = await request(auth + '/self-service/login?flow=' + flow.id, 200, 'POST',
    { method: 'password', identifier: account.email, password: account.password });
  const session = result.session_token;
  requireResult(typeof session === 'string' && session.length > 0);
  try {
    const current = await request(auth + '/sessions/whoami?tokenize_as=api', 200, 'GET', undefined,
      { 'X-Session-Token': session });
    requireResult(current.identity.id === account.id && current.identity.schema_id === 'store-review'
      && current.identity.traits.email === account.email && typeof current.tokenized === 'string');
    const call = (path, status = 200, method, data, headers) => request(api + '/v1' + path, status, method, data,
      { ...headers, authorization: 'Bearer ' + current.tokenized });
    return await work(call);
  } finally {
    await request(auth + '/self-service/logout/api', 204, 'DELETE', { session_token: session });
  }
}

async function publish(host, voter, title) {
  const detail = readReviewDetailPhoto();
  const thumbnail = await readFile(new URL('./fixtures/review-karaoke-square.jpg', import.meta.url));
  const descriptor = bytes => ({ byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('base64') });
  const round = { title, publishKey: randomUUID(), questions: ['Song choice', 'Sound quality', 'Playlist variety'],
    recipients: { friendIds: [voter.id], groupIds: [] } };
  let job = await host('/media/uploads', 202, 'POST', {
    kind: 'ROUND', detail: descriptor(detail), thumbnail: descriptor(thumbnail), round,
  }, { 'Idempotency-Key': randomUUID() });
  requireResult(uuid.test(job.id));
  for (const transfer of job.transfers ?? []) {
    const url = new URL(transfer.url);
    requireResult(url.origin === api && !url.username && !url.password && url.pathname.startsWith('/photos/staging/'));
    const response = await fetch(url, { method: 'PUT', headers: transfer.headers, redirect: 'error',
      signal: AbortSignal.timeout(30000), body: transfer.variant === 'DETAIL' ? detail : thumbnail });
    requireResult(response.ok);
  }
  for (let attempt = 0; attempt < 120 && ['UPLOADING', 'PROCESSING'].includes(job.status); attempt++) {
    await wait(1000);
    job = await host('/media/uploads/' + job.id);
  }
  requireResult(job.status === 'SUCCEEDED' && uuid.test(job.roundId) && uuid.test(job.assetId));
  return job;
}

async function seed(accounts, calls) {
  const { host, voter, outsider } = calls;
  const friend = await host('/friend-requests', 200, 'POST', { recipientId: accounts.voter.id });
  await voter('/friend-requests/' + friend.id + '/decision', 200, 'POST', { decision: 'ACCEPT' });
  const voted = await publish(host, accounts.voter, 'Karaoke playlist');
  const round = await voter('/rounds/' + voted.roundId);
  await voter('/rounds/' + voted.roundId + '/ballot', 200, 'PUT', {
    scores: round.questions.map((q, index) => ({ questionId: q.id, score: [0, 5, 4][index] })),
  });
  const pending = await publish(host, accounts.voter, 'Last song of the night');
  await voter('/rounds/' + pending.roundId);
  for (const job of [voted, pending]) {
    await outsider('/rounds/' + job.roundId, 404);
    await outsider('/media/' + job.assetId, 404);
    await outsider('/media/' + job.assetId + '?variant=THUMBNAIL', 404);
  }
  return { voted: api + '/r/' + voted.roundId, pending: api + '/r/' + pending.roundId };
}

export async function runReview(command, file) {
  const port = Number(process.env.KRATOS_ADMIN_PORT || 4434);
  requireResult(Number.isInteger(port) && port > 0 && port <= 65535);
  const admin = 'http://127.0.0.1:' + port + '/admin/identities';
  requireResult(['create', 'check', 'disable'].includes(command) && file);
  const directory = await realpath(dirname(resolve(file)));
  requireResult(!(directory + sep).startsWith(root));
  const create = command === 'create';
  const handle = await open(file, constants.O_NOFOLLOW | (create
    ? constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY : constants.O_RDONLY), 0o600);
  try {
    const stat = await handle.stat();
    requireResult(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077));
    const append = async data => {
      await handle.writeFile(JSON.stringify(data) + '\n');
      await handle.sync();
    };
    const accounts = {};
    if (create) {
      // Check the installed login strategy before writing any identities.
      const flow = await request(auth + '/self-service/login/api', 200);
      requireResult(flow.ui.nodes.some(node => node.group === 'password'));
      for (const item of newReviewSet()) {
        const identity = await request(admin, 201, 'POST', { schema_id: 'store-review', traits: { email: item.email },
          credentials: { password: { config: { password: item.password } } } });
        requireResult(uuid.test(identity.id) && identity.schema_id === 'store-review' && identity.traits.email === item.email);
        accounts[item.role] = { ...item, id: identity.id };
        await append(accounts[item.role]);
      }
    } else {
      for (const line of (await handle.readFile('utf8')).trim().split('\n')) {
        const item = JSON.parse(line);
        if (item.voted && item.pending) continue;
        requireResult(Object.hasOwn(roles, item.role) && uuid.test(item.id) && !accounts[item.role]);
        accounts[item.role] = item;
      }
    }
    if (command === 'disable') {
      for (const account of Object.values(accounts)) {
        const url = admin + '/' + account.id;
        const identity = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (identity.status === 404) continue; // Already erased by the deletion check.
        requireResult(identity.ok);
        const record = await identity.json();
        requireResult(record.schema_id === 'store-review' && record.traits.email === account.email);
        await request(url, 200, 'PATCH', [{ op: 'replace', path: '/state', value: 'inactive' }],
          { 'content-type': 'application/json-patch+json' });
        await request(url + '/sessions', 204, 'DELETE');
      }
      return;
    }
    const calls = {};
    async function signIn(remaining) {
      if (!remaining.length) {
        if (create) await append(await seed(accounts, calls));
        return;
      }
      const [role, ...rest] = remaining;
      const account = accounts[role];
      await login(account, async call => {
        if (create) {
          await call('/me', 404);
          await call('/me/terms', 204, 'PUT', { version: 2 });
          await call('/me', 200, 'PATCH', { username: 'fixture_' + account.id.slice(0, 8), displayName: account.displayName });
        }
        requireResult((await call('/me')).id === account.id);
        calls[role] = call;
        await signIn(rest);
      });
    }
    await signIn(Object.keys(roles));
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runReview(process.argv[2], process.argv[3]);
    console.log('Store review operation completed. Keep the owner file private.');
  } catch {
    // Never log a provider response, password, URL, signed upload, account address or token.
    console.error('Store review operation failed. Check the release, private admin connection and owner file. Disable any partially created set before retrying.');
    process.exitCode = 1;
  }
}
