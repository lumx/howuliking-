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
  'uploads-per-minute': { type: 'string' }, 'thumbnail-file': { type: 'string' },
} });
const smoke = values.smoke;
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
if (Math.max(votes, viewers) > 2147483647) throw new Error('Fixture exceeds PostgreSQL integer IDs.');
if (viewers < Math.min(votes, recipientsPerRound)) {
  throw new Error('The workload needs a distinct viewer for each recipient in an open fixture round.');
}

if (mode === 'seed') {
  writeFileSync(1, `\\set ON_ERROR_STOP on\n\\set run '${run}'\n\\set viewers ${viewers}\n\\set votes ${votes}\n\\set recipients ${recipientsPerRound}\n`);
  writeFileSync(1, readFileSync(new URL('./fixtures/beta-capacity.sql', import.meta.url)));
  process.exit(0);
}

const loopbackHosts = ['localhost', '127.0.0.1', '[::1]'];
const origin = new URL(process.env.BENCH_API);
if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopbackHosts.includes(origin.hostname))) {
  throw new Error('Use private HTTPS or loopback HTTP for the fixture API.');
}
const uploadOrigin = benchmarkUploadOrigin(origin, process.env.BENCH_UPLOAD_ORIGIN);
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

async function request(bearer, path, options = {}) {
  return fetch(new URL(path, origin), { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { authorization: 'Bearer ' + bearer, ...options.headers } });
}

const recorded = Array(Math.ceil(votes / recipientsPerRound)).fill(0);
async function verifyRounds() {
  for (let start = 0; start < recorded.length; start += 8) {
    await Promise.all(recorded.slice(start, start + 8).map(async (expected, offset) => {
      const round = start + offset;
      const response = await request(hostToken, '/v1/rounds/' + id('open', round) + '/results?includeBallots=false');
      if (response.status !== 200) throw new Error('Fixture verification requires authorized host results.');
      const { role, status, summary } = await response.json();
      if (role !== 'HOST' || status !== 'OPEN' || summary?.invitedCount !== Math.min(recipientsPerRound, votes - round * recipientsPerRound)
          || summary?.votedCount !== expected) {
        throw new Error(`Fixture round ${round} differs from the expected audience or ${expected} confirmed ballots.`);
      }
    }));
  }
}

await verifyRounds();

const tags = Array(viewers);
const start = performance.now();
class InvalidPhotoResponse extends Error {}

async function stream(operation, count, send, targetP95, observe) {
  const latency = [];
  const statuses = {};
  const pending = new Set();
  let invalidResponses = 0;
  let dropped = 0;
  let failures = 0;
  let bytes = 0;
  const period = seconds * 1000 / count;

  async function measure(n) {
    const at = performance.now();
    try {
      const response = await send(n);
      const body = await response.arrayBuffer();
      bytes += body.byteLength;
      latency.push(performance.now() - at);
      statuses[response.status] = (statuses[response.status] ?? 0) + 1;
      if (response.status !== 200 && !(operation === 'closed' && response.status === 304)) failures++;
      else if (observe && !observe(n, response)) invalidResponses++;
    } catch (error) {
      if (error instanceof InvalidPhotoResponse) {
        invalidResponses++;
      } else {
        failures++;
        statuses.transport = (statuses.transport ?? 0) + 1;
      }
    }
  }
  for (let n = 0; n < count; n++) {
    const scheduled = start + n * period;
    const delay = scheduled - performance.now();
    if (delay > 0) await sleep(delay);
    if (performance.now() - scheduled > Math.max(100, period) || pending.size >= 2048) {
      dropped++;
      continue;
    }
    const task = measure(n);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  await Promise.all(pending);
  latency.sort((a, b) => a - b);
  const percentile = p => latency.length ? Math.round(latency[Math.ceil(p * latency.length) - 1] * 10) / 10 : null;
  const p95 = percentile(0.95);
  return { operation, offered: count, completed: latency.length, statuses, failures, invalidResponses, dropped, bytes,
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
  async function sendPhoto(n) {
    const owner = tokens[n % viewers];
    let stage = 'reservation';
    try {
      const reserved = await request(owner, '/v1/media/uploads', { method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': id('upload', n) },
        body: JSON.stringify({ kind: 'ROUND', detail: detailFile, thumbnail: thumbFile, round: {
          publishKey: id('publish', n), title: 'Fixture photo', questions: ['Photo quality'],
          recipients: { friendIds: [id('host', 0)], groupIds: [] } } }) });
      if (reserved.status !== 202) throw new Error();
      const job = await reserved.json();
      stage = 'transfer';
      if (job.transfers.map(t => t.variant).sort().join(',') !== 'DETAIL,THUMBNAIL') throw new Error();
      for (const transfer of job.transfers) {
        const url = new URL(transfer.url);
        if (url.origin !== uploadOrigin || url.username || url.password) throw new Error();
        const put = await fetch(url, { method: 'PUT', body: transfer.variant === 'THUMBNAIL' ? thumbnail : detail, headers: transfer.headers,
          redirect: 'error', signal: AbortSignal.timeout(10000) });
        await put.arrayBuffer();
        if (!put.ok) throw new Error();
      }
      stage = 'publication';
      const uploaded = performance.now();
      while (performance.now() - uploaded < 120000) {
        await sleep(500);
        const status = await request(owner, '/v1/media/uploads/' + job.id);
        if (!status.ok) throw new Error();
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
              || (preview.status === 200 && !Buffer.from(approvedThumbnail).equals(thumbnail))) {
            throw new InvalidPhotoResponse();
          }
          if (image.status !== 200 || preview.status !== 200) throw new Error();
          return new Response(new Blob([approvedDetail, approvedThumbnail]));
        }
        if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(receipt.status)) throw new Error();
      }
      throw new Error();
    } catch (error) {
      photoFailures[stage] = (photoFailures[stage] ?? 0) + 1;
      throw error;
    }
  }
  return stream('photo', seconds * uploadsPerMinute / 60, sendPhoto);
}

const streams = await Promise.all([
  ...(uploadsPerMinute ? [photoWorkload()] : []),
  stream('vote', votes, n => request(tokens[n % viewers], '/v1/rounds/' + id('open', Math.floor(n / recipientsPerRound)) + '/ballot', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scores: [{ questionId: id('open-question', Math.floor(n / recipientsPerRound)), score: n % 6 }] }),
  }), profile.voteP95Ms, n => {
    recorded[Math.floor(n / recipientsPerRound)]++;
    return true;
  }),
  stream('activity', activity, n => request(tokens[n % viewers], '/v1/activity/feed?view=NOTIFICATIONS'), profile.activityP95Ms),
  stream('closed', viewers * seconds / viewerPollSeconds, async n => {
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
let verifiedBallots = null;
try {
  await verifyRounds();
  verifiedBallots = recorded.reduce((total, count) => total + count, 0);
} catch {
  console.error('Post-run verification could not reconcile every round with the acknowledged ballots.');
}
publicationMs.sort((a, b) => a - b);
const publicationP95Ms = publicationMs.length ? Math.round(publicationMs[Math.ceil(publicationMs.length * 0.95) - 1]) : null;
console.log(JSON.stringify({ run, smoke, loadPercent, uploadsPerMinute, publicationP95Ms, photoFailures, seconds, viewers, votesPerSecond, activityReadsPerSecond, verifiedBallots, streams }, null, 2));
if (verifiedBallots === null || streams.some(result => !result.passed)) process.exitCode = 1;
