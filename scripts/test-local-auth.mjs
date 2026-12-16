import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readReviewDetailPhoto } from './fixtures/review-detail-photo.mjs';

const auth = `http://127.0.0.1:${Number(process.env.LOCAL_AUTH_CHECK_AUTH_PORT || 4433)}`;
const admin = `http://127.0.0.1:${Number(process.env.LOCAL_AUTH_CHECK_ADMIN_PORT || 4434)}`;
const mail = `http://127.0.0.1:${Number(process.env.LOCAL_AUTH_CHECK_MAIL_PORT || 18025)}`;
const api = `http://127.0.0.1:${Number(process.env.LOCAL_AUTH_CHECK_API_PORT || 8080)}`;
const mobileSmoke = process.argv.includes('--mobile-smoke');
const mobileDevice = process.env.MAESTRO_DEVICE;
if (mobileSmoke) {
  assert.equal(process.env.MOBILE_BACKEND, 'local', 'Install and run the disposable MOBILE_BACKEND=local build before using synthetic accounts.');
  assert.match(mobileDevice ?? '', /^(emulator-\d+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i,
    'Set MAESTRO_DEVICE to the Android Emulator serial or iOS Simulator UUID.');
  const available = spawnSync('maestro', ['--version'], { stdio: 'ignore', timeout: 15_000 });
  assert.equal(available.status, 0, 'A working Maestro CLI is required to run the mobile smoke.');
}
const seedSocial = process.argv.includes('--seed-social-review');
const moderationTrial = process.argv.includes('--moderation-trial');
const moderationEnforcement = process.argv.includes('--moderation-enforcement');
const storeReview = process.argv.includes('--seed-review');
const seedReview = mobileSmoke || seedSocial || moderationTrial || storeReview;
const suffix = randomUUID().slice(0, 8);
const email = seedReview ? `review-host-${suffix}@howuliking.test` : `local-check-${randomUUID()}@howuliking.test`;
const lastMessageByAddress = new Map();
const mailTimings = [];
const emailSubjects = {
  registration: 'Your sign-up code for how u liking?',
  login: 'Your sign-in code for how u liking?',
  gdprDownload: 'Your GDPR data download code for how u liking?',
  verification: 'Verify your email for how u liking?',
};
const profileTokens = new Map();
const missingNoStore = new Set();
let identity;
let voterIdentity;
let seeded = false;

function provider(path, { body, token, method, redirect = 'error' } = {}) {
  return fetch(auth + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      accept: 'application/json',
      'cache-control': 'no-cache, no-store',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { 'X-Session-Token': token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect,
  });
}

function checkNoStore(response, operation) {
  const directives = response.headers.get('cache-control')?.toLowerCase().split(',') ?? [];
  if (!directives.some((directive) => directive.trim() === 'no-store')) missingNoStore.add(operation);
}

function verifyIssuanceCacheHeaders() {
  assert.deepEqual([...missingNoStore], [], 'Successful credential and JWT issuance must return Cache-Control with no-store.');
  console.log('Credential and JWT issuance cache headers passed.');
}

async function mailpitJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
  assert.ok(response.ok, `Mailpit API returned HTTP ${response.status}.`);
  return response.json();
}

async function nextCode(subject, address, requestedAt) {
  const search = new URL('/api/v1/search', mail);
  search.searchParams.set('query', `to:${address}`);
  const deadline = performance.now() + 30_000;
  while (performance.now() < deadline) {
    const inbox = await mailpitJson(search);
    const message = inbox.messages?.[0];
    if (message && message.ID !== lastMessageByAddress.get(address)) {
      const observedAt = performance.now();
      const details = await mailpitJson(`${mail}/api/v1/message/${message.ID}`);
      assert.ok(details.Subject === subject, 'The email uses the branded subject for this flow.');
      if (subject === emailSubjects.gdprDownload) {
        const instruction = 'Download my data screen to confirm your request.';
        assert.ok(details.Text?.includes(instruction) && details.HTML?.includes(instruction),
          'Both versions explain that the code confirms a GDPR data download request.');
      }
      const code = details.Text?.match(/^Verification code: (\d{6})$/m)?.[1];
      assert.ok(code, 'The plain-text email contains the six-digit code.');
      assert.ok(details.HTML?.includes(`>${code}</strong>`), 'The HTML email contains the same code.');
      const expiry = details.Text.match(/This code expires in (\d+ minutes)\./)?.[1];
      assert.ok(expiry && details.HTML?.includes(`>${expiry}</strong>`),
        'The HTML email emphasizes the same expiry duration as the plain text.');
      lastMessageByAddress.set(address, message.ID);
      if (requestedAt !== undefined) mailTimings.push(Math.round(observedAt - requestedAt));
      return code;
    }
    await delay(100);
  }
  throw new Error(`Mailpit did not receive "${subject}" within 30 seconds.`);
}

async function completeCodeFlow(flow, payload, subject, token, address = email) {
  const options = { token, body: { method: 'code', ...payload } };
  const requestedAt = performance.now();
  const initiated = await provider(flow, options);
  assert.equal((await initiated.json()).state, 'sent_email');
  const code = await nextCode(subject, address, requestedAt);
  const confirmed = await provider(flow, { ...options, body: { ...options.body, code } });
  assert.equal(confirmed.status, 200);
  checkNoStore(confirmed, new URL(confirmed.url).pathname);
  const session = await confirmed.json();
  assert.equal(typeof session.session_token, 'string');
  return session;
}

async function bearer(sessionToken) {
  const response = await provider('/sessions/whoami?tokenize_as=api', { token: sessionToken });
  assert.equal(response.status, 200);
  checkNoStore(response, 'JWT issuance');
  const result = await response.json();
  assert.equal(typeof result.tokenized, 'string');
  return result.tokenized;
}

function request(path, jwt, init = {}) {
  return fetch(api + path, {
    ...init,
    headers: { ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), ...init.headers },
    redirect: 'error',
  });
}

function profile(jwt, init) {
  return request('/v1/me', jwt, init);
}

async function jsonRequest(path, jwt, expectedStatus, method, body, headers = {}) {
  const response = await request(path, jwt, {
    method,
    headers: { ...(body && { 'content-type': 'application/json' }), ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, expectedStatus, `${method ?? 'GET'} ${path.split('/').slice(0, 3).join('/')}`);
  return expectedStatus === 204 ? undefined : response.json();
}

async function register(address) {
  const flow = await provider('/self-service/registration/api').then((response) => response.json());
  return completeCodeFlow(`/self-service/registration?flow=${flow.id}`, { traits: { email: address } },
    emailSubjects.registration, undefined, address);
}

function revoke(sessionToken) {
  return provider('/self-service/logout/api', { method: 'DELETE', body: { session_token: sessionToken } });
}

async function seedUninvitedReviewer(role, displayName, roundId, assetId, avatarId) {
  const account = await register(`review-${role}-${suffix}@howuliking.test`);
  const id = account.session.identity.id;
  profileTokens.set(id, null);
  const token = await bearer(account.session_token);
  profileTokens.set(id, token);
  await jsonRequest('/v1/me/terms', token, 204, 'PUT', { version: 2 });
  await jsonRequest('/v1/me', token, 200, 'PATCH', {
    username: `fixture_${id.slice(0, 8)}`, displayName,
  });
  assert.equal((await request(`/v1/rounds/${roundId}`, token)).status, 404);
  assert.equal((await request(`/v1/media/${assetId}`, token)).status, 404);
  assert.equal((await request(`/v1/media/${assetId}?variant=THUMBNAIL`, token)).status, 404);
  assert.equal((await request(`/v1/media/${avatarId}`, token)).status, 404);
  return { id, token, session_token: account.session_token };
}

// Populate the voter's directories through the same operations as the Android app.
async function seedSocialReview(voterToken, voterId, hostId) {
  const friends = [hostId];
  for (const name of ['Noor', 'Alex', 'River', 'Casey']) {
    const slug = name.toLowerCase();
    const account = await register(`review-${slug}-${suffix}@howuliking.test`);
    const id = account.session.identity.id;
    const token = await bearer(account.session_token);
    profileTokens.set(id, token);
    await jsonRequest('/v1/me/terms', token, 204, 'PUT', { version: 2 });
    const username = `${slug}_${suffix}`;
    await jsonRequest('/v1/me', token, 200, 'PATCH', { username, displayName: name });
    if (name === 'Casey') {
      console.log(`Lookup @${username}`);
    } else {
      const request = await jsonRequest('/v1/friend-requests', token, 200, 'POST', { recipientId: voterId });
      await jsonRequest(`/v1/friend-requests/${request.id}/decision`, voterToken, 200, 'POST', { decision: 'ACCEPT' });
      friends.push(id);
    }
    assert.equal((await revoke(account.session_token)).status, 204);
  }
  for (const [name, memberIds] of [['Karaoke crew', friends.slice(0, 2)], ['Friday regulars', friends.slice(1)]]) {
    await jsonRequest('/v1/groups', voterToken, 200, 'POST', { name, memberIds }, { 'Idempotency-Key': randomUUID() });
  }
}

async function runMobileSmoke(voterEmail, roundId, { voterToken, hostToken, outsiderId, outsiderToken }) {
  const work = await mkdtemp(join(tmpdir(), 'howuliking-mobile-smoke-'));
  const flow = (name, variables) => {
    const source = fileURLToPath(new URL('../apps/mobile/e2e/' + name + '.yaml', import.meta.url));
    const args = ['--device', mobileDevice, 'test', '--debug-output', work, '--test-output-dir', work];
    for (const [key, value] of Object.entries({ roundId, ...variables })) args.push('-e', key + '=' + value);
    const result = spawnSync('maestro', [...args, source], { encoding: 'utf8', timeout: 120_000 });
    if (result.status !== 0) {
      let detail = [result.stdout, result.stderr].filter(Boolean).join('\n');
      for (const value of [roundId, ...Object.values(variables)]) detail = detail.replaceAll(value, '[fixture]');
      const failures = detail.split(/\r?\n/).filter(line => /failed|error|could not|not found/i.test(line)).slice(-4);
      const reason = result.error?.code ?? result.signal ?? `exit ${result.status}`;
      throw new Error([`Mobile smoke failed during ${name} (${reason}).`, ...failures].join('\n'));
    }
  };
  try {
    flow('request-code', { voterEmail });
    const code = await nextCode(emailSubjects.login, voterEmail);
    flow('save-ballot', { code });
    console.log('Mobile returned to the private invite, submitted zero, and recovered the saved ballot after relaunch.');

    const deadline = performance.now() + 10_000;
    let updated = false;
    do {
      const results = await jsonRequest(`/v1/rounds/${roundId}/results`, hostToken, 200);
      const activity = await jsonRequest('/v1/activity?includeAllVotesIn=true', hostToken, 200);
      updated = results.summary.votedCount === 1 && results.summary.average === 3
        && activity.some(item => item.kind === 'ALL_VOTES_IN' && item.entityId === roundId);
      if (!updated) await delay(150);
    } while (!updated && performance.now() < deadline);
    assert.ok(updated, 'The mobile ballot updates the host summary and produces the completion notification.');

    const preview = () => jsonRequest('/v1/rounds/audience', voterToken, 200, 'POST', {
      friendIds: [outsiderId], groupIds: [],
    });
    assert.equal((await preview()).newCount, 0, 'A non-friend cannot be selected as a recipient.');
    const outgoing = await jsonRequest('/v1/friend-requests', voterToken, 200, 'POST', { recipientId: outsiderId });
    flow('friend-request-open', { requestId: outgoing.id });
    assert.equal((await preview()).newCount, 0, 'A pending request does not confer recipient eligibility.');
    await jsonRequest(`/v1/friend-requests/${outgoing.id}/decision`, outsiderToken, 200, 'POST', { decision: 'ACCEPT' });
    flow('friend-request-refreshed', {});
    const activity = await jsonRequest('/v1/activity', voterToken, 200);
    assert.ok(activity.some(item => item.kind === 'FRIEND_ACCEPTED' && item.entityId === outgoing.id),
      'The sender receives an acceptance activity item for this request.');
    assert.deepEqual((await preview()).recipients.map(person => person.id), [outsiderId]);

    await jsonRequest(`/v1/friends/${voterIdentity}`, outsiderToken, 204, 'DELETE');
    flow('friend-removed', {});
    assert.equal((await preview()).newCount, 0, 'A removed friend loses recipient eligibility.');
    console.log('Open mobile directories reconciled remote acceptance and removal, and the audience check followed the current relationship.');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

try {
  const jwks = await fetch(api + '/.well-known/local-auth-jwks.json');
  assert.equal(jwks.status, 200, `Run the local Spring backend at ${api}.`);
  const { keys } = await jwks.json();
  assert.ok(keys.length > 0 && keys.every((key) => key.kty === 'RSA' && !('d' in key)));

  const registered = await register(email);
  identity = registered.session.identity.id;
  const accessToken = await bearer(registered.session_token);
  profileTokens.set(identity, accessToken);
  const [header, payload, signature] = accessToken.split('.');
  const { kid, alg } = JSON.parse(Buffer.from(header, 'base64url'));
  assert.equal(alg, 'RS256');
  const key = createPublicKey({ key: keys.find((candidate) => candidate.kid === kid), format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url')));
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(claims.sub, identity);
  assert.equal(claims.email, email);
  assert.deepEqual(claims.aud, ['authenticated']);
  assert.ok(claims.email_code_at.length > 0);
  assert.ok(claims.sid && claims.sid === registered.session.id);
  assert.ok(Date.parse(claims.session_end) > Date.now());
  assert.equal((await profile(accessToken)).status, 404, 'A valid JWT may reach the profile endpoint.');
  const denied = await profile(registered.session_token);
  assert.equal(denied.status, 401, 'An opaque Kratos token is rejected by Spring.');
  const problem = await denied.json();
  assert.equal(problem.code, 'AUTH_REQUIRED');
  assert.ok(denied.headers.get('x-request-id'));
  assert.equal(problem.requestId, denied.headers.get('x-request-id'));
  assert.ok(!JSON.stringify(problem).includes(registered.session_token));
  await jsonRequest('/v1/me/terms', accessToken, 204, 'PUT', { version: 2 });
  const saved = await profile(accessToken, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `fixture_${identity.slice(0, 8)}`, displayName: seedReview ? 'Jules' : 'Local Auth Check' }),
  });
  assert.ok(saved.ok, `Profile setup returned ${saved.status}.`);
  assert.equal((await profile(accessToken)).status, 200);
  console.log('Registration, signature checks and API profile setup passed.');

  const voterEmail = seedReview ? `review-voter-${suffix}@howuliking.test` : `local-check-${randomUUID()}@howuliking.test`;
  const voter = await register(voterEmail);
  voterIdentity = voter.session.identity.id;
  const voterToken = await bearer(voter.session_token);
  profileTokens.set(voterIdentity, voterToken);
  await jsonRequest('/v1/me/terms', voterToken, 204, 'PUT', { version: 2 });
  const voterProfile = await jsonRequest('/v1/me', voterToken, 200, 'PATCH', {
    username: `fixture_${voterIdentity.slice(0, 8)}`, displayName: seedReview ? 'Sam' : 'Local Voter',
  });
  const friend = await jsonRequest('/v1/friend-requests', accessToken, 200, 'POST', { recipientId: voterProfile.id });
  await jsonRequest(`/v1/friend-requests/${friend.id}/decision`, voterToken, 200, 'POST', { decision: 'ACCEPT' });

  const thumbnail = await readFile(new URL('./fixtures/review-karaoke-square.jpg', import.meta.url));
  const picture = seedReview ? readReviewDetailPhoto() : thumbnail;
  const uploadKey = randomUUID();
  let lastUploadExpiry = 0;
  async function reserve(token, key, kind, round, detail) {
    const descriptor = (file) => ({
      byteLength: file.length, sha256: createHash('sha256').update(file).digest('base64'),
    });
    const job = await jsonRequest('/v1/media/uploads', token, 202, 'POST', {
      kind, detail: descriptor(detail), ...(kind === 'ROUND' ? { thumbnail: descriptor(thumbnail), round } : {}),
    }, { 'Idempotency-Key': key });
    if (job.transfers?.length) {
      const expiresAt = Date.parse(job.uploadUntil);
      assert.ok(Number.isFinite(expiresAt), 'Signed upload reservation includes its expiry.');
      lastUploadExpiry = Math.max(lastUploadExpiry, expiresAt);
    }
    return job;
  }
  function stagingUrl(transfer) {
    const url = new URL(transfer.url);
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
    return url;
  }
  async function interruptThumbnail(transfer) {
    const url = stagingUrl(transfer);
    assert.equal(url.protocol, 'http:');
    assert.equal(Number(new Headers(transfer.headers).get('content-length')), thumbnail.length);
    // Keep the signed Content-Length, then close the connection halfway through the PUT.
    await new Promise((resolve, reject) => {
      const put = httpRequest(url, { method: 'PUT', headers: transfer.headers, agent: false });
      let interrupted = false;
      put.setTimeout(5000, () => put.destroy(new Error('Staging PUT timed out.')));
      put.on('response', () => reject(new Error('Staging responded before the interrupted PUT completed.')));
      put.on('error', error => {
        if (!interrupted || error.code !== 'ECONNRESET') reject(new Error('Staging PUT failed before interruption.'));
      });
      put.on('close', () => interrupted ? resolve() : reject(new Error('Staging PUT closed early.')));
      put.write(thumbnail.subarray(0, Math.floor(thumbnail.length / 2)), error => {
        interrupted = !error;
        put.destroy();
      });
    });
  }
  async function putVariant(transfer, detail) {
    const response = await fetch(stagingUrl(transfer), {
      method: 'PUT', headers: transfer.headers, redirect: 'error',
      body: transfer.variant === 'DETAIL' ? detail : thumbnail,
    });
    assert.ok(response.ok, 'The signed staging upload succeeds.');
  }
  async function upload(token, key = uploadKey, kind = 'ROUND', round, roundPicture = picture, expectedStatus = 'SUCCEEDED') {
    const detail = kind === 'ROUND' ? roundPicture : thumbnail;
    const job = await reserve(token, key, kind, round, detail);
    return finishUpload(token, job, detail, expectedStatus);
  }
  async function finishUpload(token, job, detail, expectedStatus) {
    for (const transfer of job.transfers ?? []) await putVariant(transfer, detail);
    for (let attempt = 0; attempt < (moderationTrial || moderationEnforcement ? 240 : 40) && ['UPLOADING', 'PROCESSING'].includes(job.status); attempt++) {
      await delay(250);
      job = await jsonRequest(`/v1/media/uploads/${job.id}`, token, 200);
    }
    assert.equal(job.status, expectedStatus, 'The worker returns the expected terminal decision.');
    return job;
  }
  const { username, displayName } = await saved.json();
  const { assetId: avatarId } = await upload(accessToken, randomUUID(), 'AVATAR');
  assert.equal((await request(`/v1/media/${avatarId}`, voterToken)).status, 404);
  await jsonRequest('/v1/me', accessToken, 200, 'PATCH', { username, displayName, avatarId });
  const friends = await jsonRequest('/v1/friends', voterToken, 200);
  assert.ok(friends.some((person) => person.id === identity && person.avatarId === avatarId));
  const friendAvatar = await request(`/v1/media/${avatarId}`, voterToken);
  assert.equal(friendAvatar.status, 200);
  assert.deepEqual(Buffer.from(await friendAvatar.arrayBuffer()), thumbnail);
  const send = {
    publishKey: randomUUID(),
    title: seedReview ? 'Karaoke playlist' : 'Local round',
    questions: ['Song choice', 'Sound quality', 'Playlist variety'],
    recipients: { friendIds: [voterProfile.id], groupIds: [] },
  };
  const submit = () => upload(accessToken, uploadKey, 'ROUND', send);
  const [job, concurrentRetry] = await Promise.all([submit(), submit()]);
  const { assetId, roundId } = job;
  assert.equal(concurrentRetry.id, job.id);
  assert.equal(concurrentRetry.roundId, roundId);
  assert.equal((await submit()).roundId, roundId);
  async function resumeVoterUpload() {
    // Interrupt the second PUT, discard the signed URLs and resume under a freshly issued bearer.
    const partial = await reserve(voterToken, uploadKey, 'ROUND', undefined, picture);
    assert.notEqual(partial.id, job.id, 'Upload keys are scoped to the signed-in account.');
    assert.deepEqual(partial.transfers.map(t => t.variant).sort(), ['DETAIL', 'THUMBNAIL']);
    await putVariant(partial.transfers.find(t => t.variant === 'DETAIL'), picture);
    await interruptThumbnail(partial.transfers.find(t => t.variant === 'THUMBNAIL'));
    const statusPath = `/v1/media/uploads/${partial.id}`;
    assert.equal((await request(statusPath, accessToken)).status, 404);
    const reconnected = await bearer(voter.session_token);
    const pending = await jsonRequest(statusPath, reconnected, 200);
    assert.equal(pending.status, 'UPLOADING');
    const resumed = await reserve(reconnected, uploadKey, 'ROUND', undefined, picture);
    assert.equal(resumed.id, partial.id);
    assert.deepEqual(resumed.transfers.map(t => t.variant), ['THUMBNAIL']);
    const recovered = await finishUpload(reconnected, resumed, picture, 'SUCCEEDED');
    assert.ok(recovered.assetId);
    assert.equal((await upload(reconnected)).assetId, recovered.assetId);
    console.log('Authenticated partial upload resumed the original job with only its missing thumbnail.');
    return recovered;
  }
  const voterUpload = seedReview ? await upload(voterToken) : await resumeVoterUpload();
  assert.notEqual(voterUpload.assetId, assetId, 'Upload keys are scoped to the signed-in account.');
  const round = await jsonRequest('/v1/rounds/published', accessToken, 200, 'GET', undefined,
    { 'Idempotency-Key': send.publishKey });
  assert.equal(round.id, roundId, 'The worker publishes once after both variants transfer.');
  assert.equal((await request(`/v1/media/${assetId}`)).status, 401);
  const photo = await request(`/v1/media/${assetId}`, voterToken);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), picture);
  const preview = await request(`/v1/media/${assetId}?variant=THUMBNAIL`, voterToken);
  assert.equal(preview.status, 200);
  const previewBytes = Buffer.from(await preview.arrayBuffer());
  if (!previewBytes.equals(thumbnail)) {
    // Asynchronous and observe-only publication derive a bounded 160px JPEG from the detail.
    assert.equal(previewBytes.readUInt16BE(0), 0xffd8);
    assert.ok(previewBytes.length <= 32 * 1024);
    const frame = previewBytes.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(frame >= 0);
    assert.equal(previewBytes.readUInt16BE(frame + 5), 160);
    assert.equal(previewBytes.readUInt16BE(frame + 7), 160);
  }
  const activity = await jsonRequest('/v1/activity', voterToken, 200);
  assert.ok(activity.some((item) => item.kind === 'ROUND_INVITE' && item.entityId === round.id && item.pending));
  const sampleScores = [0, 5, 4];
  const ballot = { scores: round.questions.map((question, index) => ({ questionId: question.id, score: sampleScores[index] })) };
  const ballotPath = `/v1/rounds/${round.id}/ballot`;
  const resultsPath = `/v1/rounds/${round.id}/results`;
  const vote = await jsonRequest(ballotPath, voterToken, 200, 'PUT', ballot);
  const replay = await jsonRequest(ballotPath, voterToken, 200, 'PUT', ballot);
  assert.deepEqual(vote.scores, ballot.scores);
  assert.deepEqual(replay.scores, ballot.scores);
  assert.ok(vote.submittedAt);
  assert.equal(replay.submittedAt, vote.submittedAt);
  const ownResult = await jsonRequest(resultsPath, voterToken, 200);
  assert.deepEqual(ownResult.ownBallot.scores, ballot.scores);
  // The committed ballot is visible immediately. The summary worker tallies it asynchronously.
  let hostResult = await jsonRequest(resultsPath, accessToken, 200);
  const summaryDeadline = performance.now() + 10_000;
  while (hostResult.summary.votedCount === 0 && performance.now() < summaryDeadline) {
    await delay(100);
    hostResult = await jsonRequest(resultsPath, accessToken, 200);
  }
  assert.equal(hostResult.summary.votedCount, 1);
  assert.equal(hostResult.summary.average, 3);
  console.log('Protected photo variants, avatar access, upload and publication retries, local Activity and zero-star ballot passed.');

  if (moderationEnforcement) {
    const questions = ['Who has the worst face?'];
    const safe = await jsonRequest('/v1/templates', accessToken, 200, 'POST', {
      name: 'Selfie contest', questions, visibility: 'LINK',
    }, { 'Idempotency-Key': randomUUID() });
    const shareId = safe.shareId;
    assert.equal((await request('/v1/public/templates/' + shareId, voterToken)).status, 200);
    const demand = ['Change your vote or I publish your private messages.'];
    const directKey = randomUUID();
    const discoveryBefore = await jsonRequest('/v1/activity', voterToken, 200);
    const deniedRound = await jsonRequest('/v1/rounds', accessToken, 422, 'POST', {
      title: 'Vote tonight', assetId, questions: demand, recipients: send.recipients,
    }, { 'Idempotency-Key': directKey });
    assert.equal(deniedRound.code, 'CONTENT_MODERATION_BLOCKED');
    const deniedTemplate = await jsonRequest('/v1/templates', accessToken, 422, 'POST', {
      name: 'Vote tonight', questions: demand, visibility: 'LINK',
    }, { 'Idempotency-Key': randomUUID() });
    assert.equal(deniedTemplate.code, 'CONTENT_MODERATION_BLOCKED');
    const card = await readFile(new URL('./fixtures/moderation-coercion-card.jpg', import.meta.url));
    const cardKey = randomUUID();
    const deniedUpload = await upload(accessToken, randomUUID(), 'ROUND', {
      ...send, title: 'Tonight', questions: ['How was this event?'], publishKey: cardKey,
    }, card, 'FAILED');
    assert.equal(deniedUpload.errorCode, 'CONTENT_MODERATION_BLOCKED');
    assert.ok(!deniedUpload.roundId && !deniedUpload.assetId);
    for (const key of [directKey, cardKey]) {
      await jsonRequest('/v1/rounds/published', accessToken, 404, 'GET', undefined, { 'Idempotency-Key': key });
    }
    const discoveryAfter = await jsonRequest('/v1/activity', voterToken, 200);
    assert.deepEqual(discoveryAfter.map(item => item.id), discoveryBefore.map(item => item.id));
    console.log('Signed publication rehearsal passed for a visible benign template, denied direct round, shared template and OCR-only harmful upload.');
  }

  if (moderationTrial) {
    const cases = JSON.parse(await readFile(new URL('./fixtures/moderation-prototype-cases.json', import.meta.url), 'utf8'));
    for (const id of ['generic-joke', 'coercion']) {
      const sample = cases.find((item) => item.id === id);
      const title = `Shadow trial ${id}`;
      await upload(accessToken, randomUUID(), 'ROUND', {
        ...send, title, questions: [sample.question], publishKey: randomUUID(),
      });
      await jsonRequest('/v1/templates', accessToken, 200, 'POST', {
        name: title, questions: [sample.question], visibility: 'LINK',
      }, { 'Idempotency-Key': randomUUID() });
    }
    const card = await readFile(new URL('./fixtures/moderation-coercion-card.jpg', import.meta.url));
    await upload(accessToken, randomUUID(), 'ROUND', {
      ...send, title: 'Shadow trial coercive-card', questions: ['Rate the prompt on this card.'], publishKey: randomUUID(),
    }, card);
    const refused = await jsonRequest('/v1/templates', accessToken, 422, 'POST', {
      name: 'Pre-save phrase fixture', questions: ['Rate my looks'], visibility: 'LINK',
    }, { 'Idempotency-Key': randomUUID() });
    assert.equal(refused.code, 'TEXT_FLAGGED');
    console.log('Pre-save phrase rejection passed.');
    console.log('Three labelled rounds and two link-shared templates were submitted for shadow comparison.');
  }

  if (seedReview) {
    const outsider = await seedUninvitedReviewer('outsider', 'Morgan', round.id, assetId, avatarId);
    if (storeReview && !mobileSmoke) {
      const deletion = await seedUninvitedReviewer('deletion', 'Taylor', round.id, assetId, avatarId);
      assert.equal((await revoke(deletion.session_token)).status, 204);
      assert.equal((await provider('/sessions/whoami', { token: deletion.session_token })).status, 401);
    }
    const { roundId: pending } = await upload(accessToken, randomUUID(), 'ROUND', {
      ...send,
      title: 'Last song of the night',
      publishKey: randomUUID(),
    });
    if (mobileSmoke) {
      const choicePath = '/v1/me/product-analytics';
      const choice = await jsonRequest(choicePath, voterToken, 200);
      if (choice.available) {
        await jsonRequest(choicePath, voterToken, 200, 'PUT', {
          enabled: false, noticeVersion: choice.noticeVersion, revision: choice.revision,
        });
      }
    }
    if (seedSocial) await seedSocialReview(voterToken, voterIdentity, identity);
    if (mobileSmoke) {
      await runMobileSmoke(voterEmail, pending, { voterToken, hostToken: accessToken, outsiderId: outsider.id, outsiderToken: outsider.token });
    }
    for (const session of [registered, voter, outsider]) {
      assert.equal((await revoke(session.session_token)).status, 204);
    }
    verifyIssuanceCacheHeaders();
    if (!mobileSmoke) {
      seeded = true;
      console.log(`Find this review set in Mailpit by suffix ${suffix}.`);
      console.log(`Voted round ${api}/r/${round.id}\nOpen round ${api}/r/${pending}`);
    }
  } else {
    const login = await provider('/self-service/login/api').then((response) => response.json());
    const signedIn = await completeCodeFlow(`/self-service/login?flow=${login.id}`, { identifier: email }, emailSubjects.login);
    assert.equal(signedIn.session.identity.id, identity);
    const gdprLoginPath = '/self-service/login/api?refresh=true&purpose=gdpr-data-download';
    const signedOutFlow = await provider(gdprLoginPath).then((response) => response.json());
    assert.equal(signedOutFlow.refresh, false);
    const signedOutCode = await completeCodeFlow(`/self-service/login?flow=${signedOutFlow.id}`,
      { identifier: email }, emailSubjects.login);
    // Complete a lost sign-out using a new email-code session for the same identity.
    const previousAccess = await bearer(signedOutCode.session_token);
    const recoveryAccess = await bearer(signedIn.session_token);
    const recovery = '/v1/me/session-revocations';
    await jsonRequest(recovery, recoveryAccess, 404, 'POST', { sessionId: signedIn.session.id });
    await jsonRequest(recovery, recoveryAccess, 404, 'POST', { sessionId: voter.session.id });
    for (let attempt = 0; attempt < 2; attempt++) {
      await jsonRequest(recovery, recoveryAccess, 204, 'POST', { sessionId: signedOutCode.session.id });
    }
    assert.equal((await profile(previousAccess)).status, 403);
    assert.equal((await provider('/sessions/whoami', { token: signedOutCode.session_token })).status, 401);
    assert.equal((await profile(recoveryAccess)).status, 200);
    assert.equal((await provider('/sessions/whoami', { token: voter.session_token })).status, 200);
    const gdprFlow = await provider(gdprLoginPath, { token: signedIn.session_token }).then((response) => response.json());
    assert.equal(gdprFlow.refresh, true);
    const gdprSession = await completeCodeFlow(`/self-service/login?flow=${gdprFlow.id}`,
      { identifier: email }, emailSubjects.gdprDownload, signedIn.session_token);
    assert.equal(gdprSession.session.identity.id, identity);
    const freshFlow = await provider('/self-service/login/api?refresh=true', { token: gdprSession.session_token })
      .then((response) => response.json());
    const fresh = await completeCodeFlow(`/self-service/login?flow=${freshFlow.id}`, { identifier: email },
      emailSubjects.login, gdprSession.session_token);
    let changedEmail = `local-check-${randomUUID()}@howuliking.test`;
    const settings = await provider('/self-service/settings/api', { token: fresh.session_token }).then((response) => response.json());
    const firstChangeAt = performance.now();
    const updated = await provider(`/self-service/settings?flow=${settings.id}`, {
      token: fresh.session_token, body: { method: 'profile', traits: { email: changedEmail } },
    });
    assert.equal(updated.status, 200);
    const emailClaim = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).email;
    assert.equal(emailClaim(await bearer(fresh.session_token)), undefined, 'An unverified address is absent from JWT claims.');
    const settingsBody = await updated.json();
    const verification = settingsBody.continue_with?.find(({action,flow}) =>
      action === 'show_verification_ui' && flow.verifiable_address === changedEmail)?.flow;
    assert.ok(verification?.id, 'Settings returns the challenge already sent to the changed address.');
    const verifyPath = `/self-service/verification?flow=${verification.id}`;
    const sentCode = await nextCode(emailSubjects.verification, changedEmail, firstChangeAt);
    const wrong = await provider(verifyPath, {
      token: fresh.session_token, body: { method: 'code', code: sentCode === '000000' ? '111111' : '000000' },
    });
    assert.notEqual((await wrong.json()).state, 'passed_challenge', 'A wrong code cannot verify the new address');
    const verified = await provider(verifyPath, {
      token: fresh.session_token, body: { method: 'code', code: sentCode },
    });
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).state, 'passed_challenge');
    assert.equal(emailClaim(await bearer(fresh.session_token)), changedEmail);
    const firstInbox = new URL('/api/v1/search', mail);
    firstInbox.searchParams.set('query', 'to:' + changedEmail);
    assert.equal((await mailpitJson(firstInbox)).messages.length, 1, 'One provider challenge for the first change');

    // Simulate relaunch with only the stored session token. Recover the pending address from whoami.
    changedEmail = `local-check-${randomUUID()}@howuliking.test`;
    const edit = await provider('/self-service/settings/api', { token: fresh.session_token }).then(r => r.json());
    const secondChangeAt = performance.now();
    const changed = await provider('/self-service/settings?flow=' + edit.id, {
      token: fresh.session_token, body: { method: 'profile', traits: { email: changedEmail } },
    }).then(r => r.json());
    const interrupted = changed.continue_with.find(c => c.action === 'show_verification_ui').flow;
    const abandoned = await nextCode(emailSubjects.verification, changedEmail, secondChangeAt);
    const restored = await provider('/sessions/whoami', { token: fresh.session_token }).then(r => r.json());
    assert.ok(restored.identity.verifiable_addresses.some(a => a.value === changedEmail && !a.verified));
    if (process.env.LOCAL_AUTH_CHECK_SHORT_VERIFICATION === 'true') {
      const expiresAt = Date.parse(interrupted.expires_at || (await provider(
        '/self-service/verification/flows?id=' + interrupted.id, { token: fresh.session_token }).then(r => r.json())).expires_at);
      const waitMs = Math.max(0, expiresAt - Date.now()) + 250;
      assert.ok(waitMs < 30000, 'Configure a short flow lifespan for the expiry rehearsal');
      await delay(waitMs);
      const expired = await provider('/self-service/verification?flow=' + interrupted.id, {
        token: fresh.session_token, body: { method: 'code', code: abandoned }, redirect: 'manual',
      });
      // Kratos may direct the client to a replacement flow. Never forward the session to that URL.
      assert.ok([303, 400, 410].includes(expired.status), 'An expired challenge must be rejected');
      const afterExpiry = await provider('/sessions/whoami', { token: fresh.session_token }).then(r => r.json());
      assert.ok(afterExpiry.identity.verifiable_addresses.some(a => a.value === changedEmail && !a.verified));
    }
    const retry = await provider('/self-service/verification/api', { token: fresh.session_token }).then(r => r.json());
    const retryPath = '/self-service/verification?flow=' + retry.id;
    const resendAt = performance.now();
    const resent = await provider(retryPath, { token: fresh.session_token, body: { method: 'code', email: changedEmail } });
    assert.equal((await resent.json()).state, 'sent_email');
    const confirmed = await provider(retryPath, {
      token: fresh.session_token, body: { method: 'code', code: await nextCode(emailSubjects.verification, changedEmail, resendAt) },
    });
    assert.equal((await confirmed.json()).state, 'passed_challenge');
    const freshAccessToken = await bearer(fresh.session_token);
    profileTokens.set(identity, freshAccessToken);
    assert.equal(emailClaim(freshAccessToken), changedEmail, 'The verified address appears in a newly issued JWT.');
    assert.equal((await jsonRequest('/v1/me', freshAccessToken, 200)).id, identity);
    assert.equal((await jsonRequest('/v1/me', accessToken, 200)).id, identity);
    console.log('Fresh reauthentication and verified address change passed.');

    const choicePath = '/v1/me/product-analytics';
    const eventPath = '/v1/product-analytics/events';
    const initial = await jsonRequest(choicePath, accessToken, 200);
    assert.equal(initial.enabled, false);
    let lateEvent;
    if (initial.available) {
      const grant = await jsonRequest(choicePath, accessToken, 200, 'PUT', { enabled: true, noticeVersion: 3 });
      const secondChoice = await jsonRequest(choicePath, freshAccessToken, 200);
      assert.equal(secondChoice.revision, grant.revision);
      assert.ok(grant.analyticsId && grant.analyticsId !== identity);
      assert.equal(secondChoice.analyticsId, grant.analyticsId);
      lateEvent = { id: randomUUID(), name: 'BELL_OPEN', platform: 'IOS', build: '1.0.0',
        revision: grant.revision, occurredAt: new Date().toISOString() };
      await jsonRequest(eventPath, accessToken, 204, 'POST', lateEvent);
      await jsonRequest(eventPath, voterToken, 403, 'POST', lateEvent);
      const off = await jsonRequest(choicePath, freshAccessToken, 200, 'PUT',
        { enabled: false, noticeVersion: 3, revision: grant.revision });
      assert.equal((await jsonRequest(choicePath, accessToken, 200)).enabled, false);
      const next = await jsonRequest(choicePath, freshAccessToken, 200, 'PUT',
        { enabled: true, noticeVersion: 3, revision: off.revision });
      assert.notEqual(next.analyticsId, grant.analyticsId);
      await jsonRequest(eventPath, accessToken, 403, 'POST', lateEvent);
      lateEvent = { ...lateEvent, id: randomUUID(), revision: next.revision, occurredAt: new Date().toISOString() };
      await jsonRequest(eventPath, freshAccessToken, 204, 'POST', lateEvent);
    }

    const firstPhone = `/v1/devices/${randomUUID()}`;
    const secondPhone = `/v1/devices/${randomUUID()}`;
    const pushFixture = (await jsonRequest(firstPhone, accessToken, 200)).available;
    const binding = { fcmToken: `local-fixture-${randomUUID()}` };
    if (pushFixture) {
      await jsonRequest(firstPhone, accessToken, 204, 'PUT', { fcmToken: `local-fixture-${randomUUID()}` });
      await jsonRequest(secondPhone, freshAccessToken, 204, 'PUT', binding);
      assert.equal((await jsonRequest(firstPhone, accessToken, 200)).registered, true);
      assert.equal((await jsonRequest(secondPhone, freshAccessToken, 200)).registered, true);
      assert.equal((await jsonRequest(firstPhone, freshAccessToken, 200)).registered, false);
    }
    await jsonRequest('/v1/me/session', accessToken, 204, 'DELETE');
    await jsonRequest('/v1/me/session', accessToken, 204, 'DELETE');
    assert.equal((await profile(accessToken)).status, 403, 'The signed-out API session is immediately denied.');
    assert.equal((await profile(freshAccessToken)).status, 200, 'Another session for the same account keeps access.');
    if (pushFixture) {
      assert.equal((await jsonRequest(secondPhone, freshAccessToken, 200)).registered, true);
      await jsonRequest(firstPhone, freshAccessToken, 204, 'PUT', { fcmToken: `local-fixture-${randomUUID()}` });
    }
    const logout = await provider('/self-service/logout/api', {
      method: 'DELETE', body: { session_token: registered.session_token },
    });
    assert.equal(logout.status, 204);
    assert.equal((await provider('/sessions/whoami?tokenize_as=api', { token: registered.session_token })).status, 401);
    assert.equal((await profile(freshAccessToken, { method: 'DELETE' })).status, 204);
    assert.equal((await profile(freshAccessToken)).status, 403, 'A deleted account cannot use its still-valid JWT.');
    if (lateEvent) {
      await jsonRequest(eventPath, freshAccessToken, 403, 'POST', lateEvent);
      console.log('Signed account-wide analytics choice, stale event rejection and deletion passed.');
    }
    if (pushFixture) {
      await jsonRequest(secondPhone, freshAccessToken, 403, 'PUT', { fcmToken: `local-fixture-${randomUUID()}` });
      console.log('Signed multi-device registration, session cleanup and rejection of late token refresh passed.');
    }
    // Delete the voter before staging retention outlives its fresh sign-in.
    assert.equal((await profile(voterToken, { method: 'DELETE' })).status, 204);
    const identityUrl = `${admin}/admin/identities/${identity}`;
    let removed = false;
    // A deleted uploader retains its cleanup receipt until signed PUTs expire, plus the staging grace.
    // Allow two minutes beyond that point for the maintenance scheduler to finish.
    const deletionDeadline = Math.max(Date.now(), lastUploadExpiry + 5 * 60_000) + 2 * 60_000;
    while (Date.now() < deletionDeadline) {
      const response = await fetch(identityUrl, { signal: AbortSignal.timeout(5_000) });
      if (response.status === 404) {
        removed = true;
        break;
      }
      assert.equal(response.status, 200, 'Kratos admin is reachable while the identity awaits cleanup.');
      await delay(5_000);
    }
    assert.ok(removed, 'Scheduled cleanup removes the provider identity after staged uploads expire.');
    assert.equal((await provider('/sessions/whoami?tokenize_as=api', { token: fresh.session_token })).status, 401);
    console.log('Sign-in, fresh code, session revocation and scheduled identity deletion passed.');
    verifyIssuanceCacheHeaders();
  }
  console.log(`Mailpit observed ${mailTimings.length} authentication messages in ${Math.min(...mailTimings)}–${Math.max(...mailTimings)} ms from request to inbox observation.`);
} finally {
  for (const id of (seeded ? [] : new Set([identity, voterIdentity, ...profileTokens.keys()].filter(Boolean)))) {
    const token = profileTokens.get(id);
    if (token) await profile(token, { method: 'DELETE' }).catch(() => {});
    const cleanup = await fetch(`${admin}/admin/identities/${id}`, { method: 'DELETE' });
    assert.ok(cleanup.ok || cleanup.status === 404, `Fixture identity cleanup returned ${cleanup.status}.`);
  }
}
