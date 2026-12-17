import { fixtureIdentity, fixtureSigner } from './fixtures/benchmark-identity.mjs';
import { readReviewDetailPhoto } from './fixtures/review-detail-photo.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

// The seed and runner derive the same synthetic accounts and fresh ballot pairs.
const [mode, run, ...args] = process.argv.slice(2);
const { values } = parseArgs({ args, options: {
  smoke: { type: 'boolean', default: false }, 'load-percent': { type: 'string' }, seconds: { type: 'string' },
  'uploads-per-minute': { type: 'string' }, 'thumbnail-file': { type: 'string' }, 'derived-thumbnail': { type: 'boolean', default: false },
  'vote-order': { type: 'string', default: 'concentrated' }, 'fixture-devices': { type: 'string', default: '0' },
  'replay-busy-ballots': { type: 'boolean', default: false },
  'round-open': { type: 'string', default: 'off' },
  'activity-history': { type: 'string', default: '0' },
  'activity-revalidate': { type: 'boolean', default: false },
} });
const smoke = values.smoke;
const voteOrder = values['vote-order'];
const fixtureDevices = Number(values['fixture-devices']);
const replayBusyBallots = values['replay-busy-ballots'];
const roundOpen = values['round-open'];
const activityHistory = Number(values['activity-history']);
const activityRevalidate = values['activity-revalidate'];
if (!Number.isSafeInteger(activityHistory) || activityHistory < 0 || activityHistory > 100) {
  throw new Error('Use between 0 and 100 historical Activity items per viewer.');
}
if (!['off', 'separate', 'bundled'].includes(roundOpen)) {
  throw new Error('Use off, separate or bundled round-open mode.');
}
if (!['concentrated', 'interleaved'].includes(voteOrder) || !Number.isSafeInteger(fixtureDevices) || fixtureDevices < 0 || fixtureDevices > 100) {
  throw new Error('Use concentrated or interleaved vote order and between 0 and 100 fixture devices.');
}
if (!['seed', 'run'].includes(mode) || !/^[a-z0-9-]{8,64}$/.test(run ?? '') ||
    (smoke && (values['load-percent'] !== undefined || values.seconds !== undefined))) {
  throw new Error('Usage: seed|run RUN_ID [--smoke | --load-percent=PERCENT --seconds=SECONDS]');
}
const profile = JSON.parse(readFileSync(new URL('../config/benchmarks/adr-0004.json', import.meta.url), 'utf8'));
const base = smoke ? profile.smoke : profile.full;
const loadPercent = Number(values['load-percent'] ?? 100);
const seconds = Number(values.seconds ?? base.seconds);
const viewers = base.viewers * loadPercent / 100;
const votesPerSecond = base.votesPerSecond * loadPercent / 100;
const activityReadsPerSecond = base.activityReadsPerSecond * loadPercent / 100;
const { recipientsPerRound, viewerPollSeconds } = profile;
const counts = [seconds, viewers, votesPerSecond, activityReadsPerSecond, recipientsPerRound, viewerPollSeconds];
if (!counts.every(value => Number.isSafeInteger(value) && value > 0) || seconds % viewerPollSeconds !== 0) {
  throw new Error('The workload requires positive integer counts and complete viewer polling cycles.');
}
if (![profile.voteP95Ms, profile.activityP95Ms].every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(profile.maxFailureFractionExclusive)
    || profile.maxFailureFractionExclusive <= 0 || profile.maxFailureFractionExclusive >= 1) {
  throw new Error('Set both latency targets and an exclusive failure fraction between zero and one.');
}
const uploadsPerMinute = Number(values['uploads-per-minute'] ?? 0);
if (!Number.isSafeInteger(uploadsPerMinute) || uploadsPerMinute < 0 || !Number.isSafeInteger(seconds * uploadsPerMinute / 60)) {
  throw new Error('Choose a nonnegative upload rate and duration that schedule a whole number of photos.');
}
const votes = seconds * votesPerSecond;
const activity = seconds * activityReadsPerSecond;
if (Math.max(votes, viewers, viewers * activityHistory) > 2147483647) throw new Error('Fixture exceeds PostgreSQL integer IDs.');
if (viewers < Math.min(votes, recipientsPerRound)) {
  throw new Error('The workload needs a distinct viewer for each recipient in an open fixture round.');
}

if (mode === 'seed') {
  writeFileSync(1, `\\set ON_ERROR_STOP on\n\\set run '${run}'\n\\set viewers ${viewers}\n\\set votes ${votes}\n\\set recipients ${recipientsPerRound}\n\\set history_depth ${activityHistory}\n\\set fixture_devices ${fixtureDevices}\n\\set fixture_push ${fixtureDevices > 0}\n`);
  writeFileSync(1, readFileSync(new URL('./fixtures/beta-capacity.sql', import.meta.url)));
  process.exit(0);
}

const loopbackHosts = ['localhost', '127.0.0.1', '[::1]'];
const origin = new URL(process.env.BENCH_API);
if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopbackHosts.includes(origin.hostname))) {
  throw new Error('Use private HTTPS or loopback HTTP for the fixture API.');
}
const uploadOrigin = benchmarkUploadOrigin(origin, process.env.BENCH_UPLOAD_ORIGIN);
if (replayBusyBallots && !(origin.protocol === 'http:' && loopbackHosts.includes(origin.hostname))) {
  throw new Error('Admission retry experiments require a loopback HTTP API.');
}
const issuer = process.env.BENCH_ISSUER;
if (!issuer) throw new Error('Set BENCH_ISSUER to the benchmark issuer.');
const id = (kind, n) => fixtureIdentity(run, kind, n);
const token = fixtureSigner(process.env.BENCH_SIGNING_JWKS, issuer, seconds + 300);

const tokens = Array.from({ length: viewers }, (_, n) => token(id('viewer', n), id('session', n)));
const hostToken = token(id('host', 0), id('host-session', 0));

function benchmarkUploadOrigin(api, value) {
  if (value === undefined) return api.protocol === 'https:'
    ? 'https://photos.objects.bench.test:18443' : 'http://127.0.0.1:9090';
  const url = URL.parse(value);
  if (api.protocol !== 'http:' || !url || url.protocol !== 'http:' || !loopbackHosts.includes(url.hostname)
      || !url.port || (value !== url.origin && value !== url.origin + '/')) {
    throw new Error('Set BENCH_UPLOAD_ORIGIN to a credential-free loopback HTTP origin with a custom port for a loopback API.');
  }
  return url.origin;
}

const admission = { rejected: 0 };
const busyResponses = new WeakMap();
const deferredBallots = [];

async function request(bearer, path, options = {}) {
  const response = await fetch(new URL(path, origin), { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { authorization: 'Bearer ' + bearer, ...options.headers } });
  const retryAfter = response.headers.get('retry-after');
  if (response.status === 503 && retryAfter &&
      (await response.clone().json().catch(() => null))?.code === 'API_BUSY') {
    admission.rejected++;
    const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
    if (delay >= 1 && delay <= 10) busyResponses.set(response, performance.now() + delay * 1_000);
  }
  return response;
}

const recorded = Array(Math.ceil(votes / recipientsPerRound)).fill(0);
class SummaryPending extends Error {}
async function verifyRounds() {
  for (let start = 0; start < recorded.length; start += 8) {
    await Promise.all(recorded.slice(start, start + 8).map(async (expected, offset) => {
      const round = start + offset;
      const response = await request(hostToken, '/v1/rounds/' + id('open', round) + '/results?includeBallots=false');
      if (response.status !== 200) throw new Error(`Fixture verification requires authorized host results (HTTP ${response.status}).`);
      const { role, status, summary } = await response.json();
      if (role !== 'HOST' || status !== 'OPEN' || summary?.invitedCount !== Math.min(recipientsPerRound, votes - round * recipientsPerRound)
          || !Number.isInteger(summary?.votedCount) || summary.votedCount > expected) {
        throw new Error(`Fixture round ${round} differs from the expected audience or ${expected} confirmed ballots.`);
      }
      if (summary.votedCount < expected) throw new SummaryPending();
    }));
  }
}

await verifyRounds();

const tags = Array(viewers);
const start = performance.now();
class InvalidWorkflowResponse extends Error {}
class PhotoHttpFailure extends Error {
  constructor(status) {
    super(`Photo request returned HTTP ${status}`);
    this.status = status;
  }
}

async function checkPhotoResponse(response, accepted = response.ok) {
  if (accepted) return;
  if (!response.bodyUsed) await response.arrayBuffer();
  if (response.ok) throw new InvalidWorkflowResponse();
  throw new PhotoHttpFailure(response.status);
}

async function stream(operation, count, send, targetP95, observe, { from = start, duration = seconds } = {}) {
  const latency = [];
  const statuses = {};
  const transportErrors = {};
  const pending = new Set();
  let invalidResponses = 0;
  let dropped = 0;
  let failures = 0;
  let bytes = 0;
  const period = duration * 1000 / count;
  const windowSizeMs = 10_000;
  const timeWindows = Array.from({ length: Math.ceil(duration * 1000 / windowSizeMs) }, (_, index) => ({
    startSecond: index * windowSizeMs / 1000, offered: 0, succeeded: 0, overloaded: 0, maxScheduleLagMs: 0,
  }));

  async function measure(n, window) {
    const at = performance.now();
    try {
      const response = await send(n);
      const body = await response.arrayBuffer();
      bytes += body.byteLength;
      latency.push(performance.now() - at);
      statuses[response.status] = (statuses[response.status] ?? 0) + 1;
      const conditional = operation === 'closed' || (operation === 'activity' && activityRevalidate);
      if (response.status !== 200 && !(conditional && response.status === 304)) {
        failures++;
        const retryAt = busyResponses.get(response);
        if (retryAt !== undefined) window.overloaded++;
        if (replayBusyBallots && operation === 'vote' && retryAt !== undefined) {
          deferredBallots.push({ position: n, retryAt });
        }
      } else if (observe && !observe(n, response)) {
        invalidResponses++;
      } else {
        window.succeeded++;
      }
    } catch (error) {
      if (error instanceof InvalidWorkflowResponse) {
        invalidResponses++;
      } else if (error instanceof PhotoHttpFailure) {
        failures++;
        latency.push(performance.now() - at);
        statuses[error.status] = (statuses[error.status] ?? 0) + 1;
      } else {
        failures++;
        statuses.transport = (statuses.transport ?? 0) + 1;
        const code = error?.cause?.code;
        const kind = typeof code === 'string' && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code)
          ? code
          : error?.name === 'TimeoutError' ? 'TimeoutError' : 'other';
        transportErrors[kind] = (transportErrors[kind] ?? 0) + 1;
      }
    }
  }
  for (let n = 0; n < count; n++) {
    const offset = n * period;
    const window = timeWindows[Math.floor(offset / windowSizeMs)];
    window.offered++;
    const scheduled = from + offset;
    const delay = scheduled - performance.now();
    if (delay > 0) await sleep(delay);
    const lag = performance.now() - scheduled;
    window.maxScheduleLagMs = Math.max(window.maxScheduleLagMs, Math.round(lag));
    if (lag > Math.max(100, period) || pending.size >= 2048) {
      dropped++;
      continue;
    }
    const task = measure(n, window);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  await Promise.all(pending);
  latency.sort((a, b) => a - b);
  const percentile = p => latency.length ? Math.round(latency[Math.ceil(p * latency.length) - 1] * 10) / 10 : null;
  const p95 = percentile(0.95);
  return { operation, offered: count, completed: latency.length, statuses, transportErrors, failures, invalidResponses, dropped, bytes, timeWindows,
    p50: percentile(0.5), p95, p99: percentile(0.99),
    passed: invalidResponses === 0 && dropped === 0 && failures / count < profile.maxFailureFractionExclusive && (targetP95 == null || (p95 != null && p95 <= targetP95)) };
}

// Upload owners rotate through the seeded viewers. The host is their eligible friend.
const publicationMs = [];
const photoFailures = {};
function photoWorkload() {
  const detail = readReviewDetailPhoto();
  const thumbnail = values['thumbnail-file'] ? readFileSync(values['thumbnail-file'])
    : readFileSync(new URL('./fixtures/review-karaoke-square.jpg', import.meta.url));
  const descriptor = bytes => ({ byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('base64') });
  const detailFile = descriptor(detail), thumbFile = descriptor(thumbnail);
  // RoundThumbnail.write with the fixture detail and default center crop, 160px JPEG.
  const expectedThumbnailHash = values['derived-thumbnail']
    ? '374f66235ecaaf66dd3e827f078ef7dddd986f8c60fe29c71771515594f81451'
    : createHash('sha256').update(thumbnail).digest('hex');
  async function sendPhoto(n) {
    const owner = tokens[n % viewers];
    let stage = 'reservation';
    try {
      const reserved = await request(owner, '/v1/media/uploads', { method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': id('upload', n) },
        body: JSON.stringify({ kind: 'ROUND', detail: detailFile, thumbnail: thumbFile, round: {
          publishKey: id('publish', n), title: 'Fixture photo', questions: ['Photo quality'],
          recipients: { friendIds: [id('host', 0)], groupIds: [] } } }) });
      await checkPhotoResponse(reserved, reserved.status === 202);
      const job = await reserved.json();
      stage = 'transfer';
      if (job.transfers.map(t => t.variant).sort().join(',') !== 'DETAIL,THUMBNAIL') throw new InvalidWorkflowResponse();
      for (const transfer of job.transfers) {
        const url = new URL(transfer.url);
        if (url.origin !== uploadOrigin || url.username || url.password) throw new InvalidWorkflowResponse();
        const put = await fetch(url, { method: 'PUT', body: transfer.variant === 'THUMBNAIL' ? thumbnail : detail, headers: transfer.headers,
          redirect: 'error', signal: AbortSignal.timeout(10000) });
        await put.arrayBuffer();
        await checkPhotoResponse(put);
      }
      stage = 'publication';
      const uploaded = performance.now();
      while (performance.now() - uploaded < 120000) {
        await sleep(500);
        const status = await request(owner, '/v1/media/uploads/' + job.id);
        await checkPhotoResponse(status);
        const receipt = await status.json();
        if (receipt.status === 'SUCCEEDED') {
          publicationMs.push(performance.now() - uploaded);
          stage = 'authorizedRead';
          const assetPath = '/v1/media/' + receipt.assetId;
          const [image, preview] = await Promise.all([
            request(hostToken, assetPath),
            request(hostToken, assetPath + '?variant=THUMBNAIL'),
          ]);
          const [approvedDetail, approvedThumbnail] = await Promise.all([image.arrayBuffer(), preview.arrayBuffer()]);
          if ((image.status === 200 && !Buffer.from(approvedDetail).equals(detail))
              || (preview.status === 200 && createHash('sha256').update(Buffer.from(approvedThumbnail)).digest('hex') !== expectedThumbnailHash)) {
            throw new InvalidWorkflowResponse();
          }
          await checkPhotoResponse(image, image.status === 200);
          await checkPhotoResponse(preview, preview.status === 200);
          return new Response(new Blob([approvedDetail, approvedThumbnail]));
        }
        if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(receipt.status)) throw new InvalidWorkflowResponse();
      }
      throw new DOMException('Photo publication timed out', 'TimeoutError');
    } catch (error) {
      photoFailures[stage] = (photoFailures[stage] ?? 0) + 1;
      throw error;
    }
  }
  return stream('photo', seconds * uploadsPerMinute / 60, sendPhoto);
}

function ballotPosition(position) {
  if (voteOrder === 'concentrated') return position;
  const fullRounds = Math.floor(votes / recipientsPerRound);
  const partialRoundSize = votes % recipientsPerRound;
  const votesWithPartialRound = partialRoundSize * (fullRounds + 1);
  if (position < votesWithPartialRound) {
    return (position % (fullRounds + 1)) * recipientsPerRound + Math.floor(position / (fullRounds + 1));
  }
  const remaining = position - votesWithPartialRound;
  return (remaining % fullRounds) * recipientsPerRound + partialRoundSize + Math.floor(remaining / fullRounds);
}

function submitFixtureBallot(position) {
  const n = ballotPosition(position);
  const round = Math.floor(n / recipientsPerRound);
  return request(tokens[n % viewers], '/v1/rounds/' + id('open', round) + '/ballot', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scores: [{ questionId: id('open-question', round), score: n % 6 }] }),
  });
}

function recordFixtureBallot(position) {
  recorded[Math.floor(ballotPosition(position) / recipientsPerRound)]++;
  return true;
}

let roundOpenApiRequests = 0;
async function openRound(n) {
  const viewer = n % viewers;
  const group = Math.floor(viewer / recipientsPerRound);
  const round = id('closed', group);
  const path = '/v1/rounds/' + round;
  roundOpenApiRequests++;
  const detail = await request(tokens[viewer], path + (roundOpen === 'bundled' ? '?includeInitialResults=true' : ''));
  if (!detail.ok) return detail;
  const metadata = await detail.clone().json();
  if (metadata.id !== round || metadata.role !== 'VOTER' || !metadata.voted || metadata.status !== 'CLOSED') {
    throw new InvalidWorkflowResponse();
  }
  let response = detail;
  let results = metadata.initialResults;
  if (roundOpen === 'separate') {
    await detail.arrayBuffer();
    roundOpenApiRequests++;
    response = await request(tokens[viewer], path + '/results?includeBallots=false&compactOwnBallot=true');
    if (!response.ok) return response;
    results = await response.clone().json();
  }
  const expectedVoters = Math.min(recipientsPerRound, viewers - group * recipientsPerRound);
  if (results?.role !== 'VOTER' || results.status !== 'CLOSED' || results.summary?.votedCount !== expectedVoters
      || results.ownBallotDetails?.scores?.length !== 1 || (results.ballots?.length ?? 0) !== 0) {
    throw new InvalidWorkflowResponse();
  }
  return response;
}

const activityTags = activityRevalidate ? Array(viewers) : undefined;
function readActivity(n) {
  const viewer = n % viewers;
  const path = '/v1/activity/feed?view=NOTIFICATIONS';
  if (!activityTags) return request(tokens[viewer], path);
  const tag = activityTags[viewer];
  return request(tokens[viewer], path + '&includeAllVotesIn=true&includeRoundDelivery=true',
    { headers: tag ? { 'if-none-match': tag } : {} });
}
function observeActivity(n, response) {
  const viewer = n % viewers;
  if (response.status === 304) return Boolean(activityTags[viewer]);
  activityTags[viewer] = response.headers.get('etag');
  return Boolean(activityTags[viewer]);
}

const streams = await Promise.all([
  ...(uploadsPerMinute ? [photoWorkload()] : []),
  stream('vote', votes, submitFixtureBallot, profile.voteP95Ms, recordFixtureBallot),
  stream('activity', activity, readActivity, profile.activityP95Ms, activityTags ? observeActivity : undefined),
  roundOpen !== 'off' ? stream('round-open', viewers * seconds / viewerPollSeconds, openRound)
    : stream('closed', viewers * seconds / viewerPollSeconds, async n => {
    const viewer = n % viewers;
    return request(tokens[viewer], '/v1/rounds/' + id('closed', Math.floor(viewer / recipientsPerRound)) + '/results?includeBallots=false',
      { headers: tags[viewer] ? { 'if-none-match': tags[viewer] } : {} });
  }, undefined, (n, response) => {
    const viewer = n % viewers;
    if (tags[viewer]) return response.status === 304;
    tags[viewer] = response.headers.get('etag');
    return response.status === 200 && Boolean(tags[viewer]);
  }),
]);
let ballotReplay;
if (deferredBallots.length > 0) {
  const lastRetryAt = deferredBallots.reduce((latest, ballot) => Math.max(latest, ballot.retryAt), 0);
  await sleep(Math.max(0, lastRetryAt - performance.now()));
  const from = performance.now();
  // Replay only explicitly refused writes, at the baseline ballot rate after the burst has drained.
  ballotReplay = await stream('vote-replay', deferredBallots.length,
    n => submitFixtureBallot(deferredBallots[n].position), undefined,
    n => recordFixtureBallot(deferredBallots[n].position),
    { from, duration: Math.max(1, deferredBallots.length / base.votesPerSecond) });
  ballotReplay.elapsedMs = Math.round(performance.now() - from);
}

let verifiedBallots = null;
const verificationStart = performance.now();
try {
  for (;;) {
    try {
      await verifyRounds();
      break;
    } catch (error) {
      if (!(error instanceof SummaryPending) || performance.now() - verificationStart >= 10_000) throw error;
      await sleep(200);
    }
  }
  verifiedBallots = recorded.reduce((total, count) => total + count, 0);
} catch {
  console.error('Post-run verification could not reconcile every round with the acknowledged ballots.');
}
publicationMs.sort((a, b) => a - b);
const publicationP95Ms = publicationMs.length ? Math.round(publicationMs[Math.ceil(publicationMs.length * 0.95) - 1]) : null;
console.log(JSON.stringify({ run, smoke, loadPercent, uploadsPerMinute, voteOrder, fixtureDevices, activityHistory, activityRevalidate, roundOpen, roundOpenApiRequests, publicationP95Ms, photoFailures, admission, ballotReplay, seconds, viewers, votesPerSecond, activityReadsPerSecond, verifiedBallots, streams }, null, 2));
// Replay is an explicit recovery drill. Even one uncommitted ballot fails it.
if (replayBusyBallots && verifiedBallots !== votes) {
  console.error('Ballot recovery did not reconcile every offered vote.');
  process.exitCode = 1;
}
if (verifiedBallots === null || streams.some(result => !result.passed)) process.exitCode = 1;
