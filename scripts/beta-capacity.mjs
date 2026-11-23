import { fixtureIdentity, fixtureSigner } from './fixtures/benchmark-identity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

// The seed and runner derive the same synthetic accounts and fresh ballot pairs.
const [mode, run, flag] = process.argv.slice(2);
if (!['seed', 'run'].includes(mode) || !/^[a-z0-9-]{8,64}$/.test(run ?? '') ||
    (flag && flag !== '--smoke')) {
  throw new Error('Usage: node scripts/beta-capacity.mjs seed|run RUN_ID [--smoke]');
}
const smoke = flag === '--smoke';
const profile = JSON.parse(readFileSync(new URL('../config/benchmarks/adr-0004.json', import.meta.url), 'utf8'));
const { seconds, viewers, votesPerSecond, activityReadsPerSecond } = smoke ? profile.smoke : profile.full;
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
const votes = seconds * votesPerSecond;
const activity = seconds * activityReadsPerSecond;
if (viewers < Math.min(votes, recipientsPerRound)) {
  throw new Error('The workload needs a distinct viewer for each recipient in an open fixture round.');
}

if (mode === 'seed') {
  writeFileSync(1, `\\set ON_ERROR_STOP on\n\\set run '${run}'\n\\set viewers ${viewers}\n\\set votes ${votes}\n\\set recipients ${recipientsPerRound}\n`);
  writeFileSync(1, readFileSync(new URL('./fixtures/beta-capacity.sql', import.meta.url)));
  process.exit(0);
}

const origin = new URL(process.env.BENCH_API);
if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) {
  throw new Error('Use private HTTPS or loopback HTTP for the fixture API.');
}
const issuer = process.env.BENCH_ISSUER;
if (!issuer) throw new Error('Set BENCH_ISSUER to the benchmark issuer.');
const id = (kind, n) => fixtureIdentity(run, kind, n);
const token = fixtureSigner(process.env.BENCH_SIGNING_JWKS, issuer, seconds + 300);

const tokens = Array.from({ length: viewers }, (_, n) => token(id('viewer', n), id('session', n)));
const hostToken = token(id('host', 0), id('host-session', 0));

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
    } catch {
      failures++;
      statuses.transport = (statuses.transport ?? 0) + 1;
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

const streams = await Promise.all([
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
console.log(JSON.stringify({ run, smoke, seconds, viewers, verifiedBallots, streams }, null, 2));
if (verifiedBallots === null || streams.some(result => !result.passed)) process.exitCode = 1;
