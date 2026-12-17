// Runs exclusively against the private howuliking-bench project and its test CA.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, rmdirSync } from 'node:fs';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { fixtureIdentity, fixtureSigner } from './fixtures/benchmark-identity.mjs';

const { values: { sustained, runner } } = parseArgs({ options: {
  sustained: { type: 'boolean', default: false }, runner: { type: 'string' },
} });
assert.ok(!runner || sustained, '--runner is only used with --sustained');
if (runner) accessSync(runner, constants.X_OK);
const state = process.env.BENCH_STATE_DIR || '.data/workstation-bench';
const context = process.env.BENCH_CONTEXT;
assert.ok(context, 'Set BENCH_CONTEXT to the disposable synthetic cluster');
const target = ['--context', context, '-n', 'howuliking-bench'];
const scrapeToken = readFileSync(state + '/scrape-token', 'utf8').trim();
const ca = readFileSync(state + '/ca.crt');
const run = 'fault-' + randomUUID();
const id = (kind, n = 0) => fixtureIdentity(run, kind, n);
const sign = fixtureSigner(state + '/keys/signing.jwks.json', 'https://auth.bench.test:18443/', sustained ? 3600 : 1800);
const host = sign(id('host'), id('host-session'));
const viewer = n => sign(id('viewer', n), id('session', n));
const origin = name => new URL('https://' + name + '.bench.test:18443');
const apis = [origin('a'), origin('b')];
const health = '/actuator/health/readiness';
const activity = '/v1/activity/feed?view=NOTIFICATIONS';
const results = kind => '/v1/rounds/' + id(kind) + '/results?includeBallots=false';
const wait = promisify(execFile);
let signal;
for (const name of ['SIGTERM', 'SIGINT']) process.on(name, () => { signal = name; });

async function kube(...args) {
  return (await wait('kubectl', [...target, ...args], { timeout: 45000 })).stdout.trim();
}
function resource(service) {
  return (['postgres', 'standby'].includes(service) ? 'statefulset/' : 'deployment/') + service;
}
const scale = (service, replicas) => kube('scale', resource(service), '--replicas=' + replicas);
const inside = (service, ...args) => kube('exec', resource(service), '--', ...args);
const fixture = (...args) => inside('moderation-fixture', ...args);
function sql(service, query) {
  return inside(service, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'howuliking',
    '-c', 'set search_path=howuliking,public; ' + query);
}
function api(base, path, { bearer, method = 'GET', headers = {}, body } = {}) {
  const url = new URL(path, base);
  assert.ok(['a.bench.test', 'b.bench.test', 'api.bench.test', 'photos.objects.bench.test'].includes(url.hostname)
    && url.protocol === 'https:' && url.port === '18443', 'Unexpected benchmark origin');
  const payload = Buffer.isBuffer(body) ? body : body && Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, ca, family: 4, lookup: (_host, _opts, cb) => cb(null, '127.0.0.1', 4),
      headers: { ...(bearer && { authorization: 'Bearer ' + bearer }),
        ...(payload && { 'content-type': 'application/json', 'content-length': payload.length }), ...headers },
      signal: AbortSignal.timeout(7000),
    }, res => {
      const chunks = [];
      res.on('error', reject);
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}
function expect(response, status, label) {
  assert.equal(response.status, status, label + ' returned HTTP ' + response.status);
  return response;
}
function json(response, status, label) {
  return JSON.parse(expect(response, status, label).body);
}
async function until(label, timeoutMs, probe) {
  const end = performance.now() + timeoutMs;
  let last;
  do {
    if (signal) throw new Error('Interrupted by ' + signal);
    try {
      const value = await probe();
      if (value && performance.now() <= end) return value;
    } catch (error) { last = error; }
    await sleep(300);
  } while (performance.now() < end);
  throw new Error(label + ' exceeded its deadline' + (last ? ' (' + last.message + ')' : ''));
}
async function readiness(status) {
  return (await Promise.all(apis.map(async base => {
    const r = await api(base, health);
    const state = JSON.parse(r.body).status;
    return r.status === status && (status === 200 ? state === 'UP' : ['DOWN', 'OUT_OF_SERVICE'].includes(state));
  }))).every(Boolean);
}
function seed() {
  const seed = spawnSync(process.execPath, ['scripts/beta-capacity.mjs', 'seed', run, '--smoke']);
  assert.equal(seed.status, 0, 'Generate fresh synthetic rows');
  const result = spawnSync('kubectl', [...target, 'exec', '-i', resource('postgres'), '--',
    'env', 'PGOPTIONS=-c search_path=howuliking', 'psql', '-Xq', '-U', 'postgres', '-d', 'howuliking'],
    { input: seed.stdout, timeout: 20000 });
  assert.equal(result.status, 0, 'Insert fresh synthetic rows');
}
const blocked = id('viewer', 0);
const blockCount = `select count(*) from blocks where blocker_id='${id('host')}' and blocked_id='${blocked}'`;
async function visible(base) {
  const page = json(await api(base, activity, { bearer: viewer(0) }), 200, 'Notifications');
  return page.items.map(item => item.entityId);
}

let paused = false, primaryDown = false, apiDown = false, held = false;
const evidence = { run, revision: spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim() };
async function verifyReplicaLag() {
  await until('Standby fixture replay', 60000, async () =>
    await sql('standby', `select count(*) from rounds where id='${id('closed')}'`) === '1');
  assert.equal(await sql('postgres', 'select pg_is_in_recovery()'), 'f');
  assert.equal(await sql('standby', 'select pg_is_in_recovery()'), 't');
  await until('PgDog selects the healthy standby', 60000, async () => {
    const routed = await inside('postgres', 'sh', '-ec',
    'PGPASSWORD="$BENCH_DB_PASSWORD" psql -XAt -h pgdog -p 6432 -U bench -d howuliking -c "/* pgdog_role: replica */ select pg_is_in_recovery()"');
    return routed === 't';
  });
  const old = expect(await api(origin('api'), results('closed'), { bearer: viewer(0) }), 200, 'Initial results');
  const tag = old.headers.etag;
  assert.ok(tag, 'Closed results must have an ETag');
  const conditional = { bearer: viewer(0), headers: { 'if-none-match': tag } };
  for (const base of apis) {
    expect(await api(base, results('closed'), conditional), 304, 'Authorized conditional results');
    assert.ok((await visible(base)).includes(id('closed')), 'Fixture Activity visible before the block');
  }
  paused = true;
  await sql('standby', 'select pg_wal_replay_pause()');
  await until('Paused WAL replay', 10000, async () => await sql('standby', 'select pg_get_wal_replay_pause_state()') === 'paused');
  expect(await api(apis[0], '/v1/blocks/' + blocked, { method: 'PUT', bearer: host }), 204, 'Block');
  assert.equal(await sql('postgres', blockCount), '1');
  assert.equal(await sql('standby', blockCount), '0');
  for (const base of apis) {
    expect(await api(base, results('closed'), conditional), 404, 'Revoked conditional results');
    const items = await visible(base);
    assert.ok(!items.includes(id('closed')) && !items.includes(id('open')), 'Revoked Activity');
  }
  await sql('standby', 'select pg_wal_replay_resume()');
  await until('Standby replay of block', 30000, async () => await sql('standby', blockCount) === '1');
  paused = false;
  evidence.lag = { staleStandbyConfirmed: true, conditionalDenials: 2, activityDenials: 2 };
}

function ballot(base, n) {
  return api(base, '/v1/rounds/' + id('open') + '/ballot', { method: 'PUT', bearer: viewer(n),
    body: { scores: [{ questionId: id('open-question'), score: n }] } });
}
async function databaseRecovery() {
  const receipts = [];
  assert.equal(json(await api(apis[0], results('open'), { bearer: host }), 200, 'Host baseline').summary.votedCount, 0);
  primaryDown = true;
  const stopAt = performance.now();
  await scale('postgres', 0);
  await until('Both APIs unready', 30000, () => readiness(503));
  for (const base of apis) {
    assert.equal(json(await api(base, '/actuator/health/liveness'), 200, 'Liveness during primary outage').status, 'UP');
  }
  const restartAt = performance.now();
  await scale('postgres', 1);
  primaryDown = false;
  const restored = performance.now();
  const times = await Promise.all(apis.map(async (base, index) => {
    receipts[index] = await until('Recovery on ' + base.hostname, 60000, async () => {
      if (json(await api(base, health), 200, 'Readiness').status !== 'UP') return false;
      if (json(await api(base, results('open'), { bearer: host }), 200, 'Authorized read').role !== 'HOST') return false;
      const receipt = json(await ballot(base, index + 1), 200, 'Fresh ballot');
      assert.ok(receipt.submittedAt, 'Fresh ballot timestamp');
      assert.equal(receipt.scores[0].score, index + 1);
      return receipt;
    });
    return Math.ceil(performance.now() - restored);
  }));
  assert.ok(times.every(ms => ms <= 60000), 'Both APIs recovered inside the shared 60-second window');
  for (const [i, base] of apis.entries()) {
    const replay = json(await ballot(base, 2 - i), 200, 'Cross-instance ballot replay');
    assert.equal(replay.submittedAt, receipts[1 - i].submittedAt);
    assert.deepEqual(replay.scores, receipts[1 - i].scores);
    assert.equal(json(await api(base, results('open'), { bearer: host }), 200, 'Host count').summary.votedCount, 2);
  }
  assert.equal(await sql('postgres', `select count(*) from ballots where round_id='${id('open')}'`), '2');
  evidence.primary = { bothUnready: true, bothLive: true, interruptionThroughUnreadyMs: Math.ceil(restartAt - stopAt),
    startCommandMs: Math.ceil(restored - restartAt), apiRecoveryMs: times, reconciledVotes: 2 };
}
async function sustainedWorkload() {
  const flags = ['--load-percent=100', '--seconds=1800', '--uploads-per-minute=0'];
  // A separately placed runner uses the same flags and emits beta-capacity's JSON.
  const controller = new AbortController();
  const started = performance.now();
  const completed = wait(runner || 'scripts/workstation-bench', runner ? flags : ['measure', ...flags], {
    signal: controller.signal, timeout: 35 * 60000, maxBuffer: 256 * 1024,
  }).then(({ stdout }) => ({ stdout, ok: true }), error => ({ stdout: error.stdout, ok: false }));
  let samples = 0, streamingSamples = 0;
  let minActive = 8, maxActive = 0;
  let result;
  try {
    do {
      if (signal) throw new Error('Interrupted by ' + signal);
      const [unpublished, streaming] = await Promise.all([
        sql('postgres', `select count(*) from media_uploads where owner_id='${id('host')}'
          and status='PROCESSING' and round_id is null and asset_id is null`),
        sql('standby', `select pg_is_in_recovery() and not pg_is_wal_replay_paused()
          and exists (select from pg_stat_wal_receiver where status='streaming')`),
      ]);
      assert.equal(streaming, 't', 'Standby must be streaming with WAL replay enabled');
      streamingSamples++;
      assert.equal(unpublished, '8', 'All eight uploads must stay unpublished throughout the capacity sample');
      const active = Number(await fixture('cat', '/tmp/bench-moderation-active'));
      assert.ok(Number.isInteger(active) && active >= 0 && active <= 8, 'Fixture active moderation count');
      minActive = Math.min(minActive, active);
      maxActive = Math.max(maxActive, active);
      samples++;
      result = await Promise.race([completed, sleep(15000, undefined, { ref: false })]);
    } while (!result);
  } finally {
    controller.abort();
    await completed;
  }
  let load;
  try {
    load = JSON.parse(result.stdout || '{}');
  } catch {
    throw new Error('The capacity runner did not emit a JSON workload report');
  }
  const expected = { vote: 144000, activity: 288000, closed: 240000 };
  const elapsedMs = Math.round(performance.now() - started);
  const passed = result.ok && samples >= 60 && streamingSamples === samples && maxActive > 0
    && elapsedMs >= 1800000 && load.seconds === 1800
    && load.votesPerSecond === 80 && load.activityReadsPerSecond === 160 && load.viewers === 2000
    && load.verifiedBallots === expected.vote && load.uploadsPerMinute === 0 && load.streams?.length === 3
    && Object.entries(expected).every(([name, offered]) =>
      load.streams.some(s => s.operation === name && s.offered === offered && s.passed && s.dropped === 0));
  evidence.sustained = { passed, elapsedMs, unpublishedPerSample: 8, samples, streamingSamples, minActive, maxActive, load };
  console.error(passed ? 'Passed sustained traffic with eight stalled uploads.' : 'Sustained capacity gate missed.');
}

const jpeg = readFileSync('scripts/fixtures/review-karaoke-square.jpg');
const photo = { byteLength: jpeg.length, sha256: createHash('sha256').update(jpeg).digest('base64') };
async function uploads() {
  const recipient = id('viewer', 3);
  const jobs = Array.from({ length: 8 }, (_, i) => ({
    headers: { 'Idempotency-Key': randomUUID() },
    body: { kind: 'ROUND', detail: photo, thumbnail: photo, round: {
      publishKey: run + '-' + i, title: 'Fixture photo', questions: ['Photo quality'],
      recipients: { friendIds: [recipient], groupIds: [] } } },
  }));
  const reserve = (base, job) => api(base, '/v1/media/uploads', { ...job, method: 'POST', bearer: host });
  held = true;
  await fixture('touch', '/tmp/bench-storage-hold', '/tmp/bench-moderation-hold');
  for (const [i, job] of jobs.entries()) {
    const reserved = json(await reserve(apis[i % 2], job), 202, 'Photo reservation');
    job.id = reserved.id;
    assert.deepEqual(reserved.transfers.map(t => t.variant).sort(), ['DETAIL', 'THUMBNAIL']);
    for (const transfer of reserved.transfers) {
      const url = new URL(transfer.url);
      if (i === 0 && transfer.variant === 'DETAIL') {
        expect(await api(url, url.pathname, { method: 'PUT', body: jpeg }), 403, 'Unsigned object write');
      }
      const put = await api(url, url, { method: 'PUT', body: jpeg, headers: transfer.headers });
      expect(put, 200, 'Signed object write');
    }
  }
  for (const kind of ['storage', 'moderation']) {
    await until('Eight active ' + kind + ' calls', 45000,
      async () => await fixture('cat', '/tmp/bench-' + kind + '-active') === '8');
    const claimed = `from media_uploads where owner_id='${id('host')}' and status='PROCESSING' and claim_id is not null`;
    assert.equal(await sql('postgres', 'select count(*) ' + claimed), '8', 'Eight distinct claimed jobs');
    // Both pools should be free between the dispatch ticks while the workers await HTTP.
    await until('Workers released both Hikari pools', 10000, async () => (await Promise.all(apis.map(async base => {
      const scrape = expect(await api(base, '/actuator/prometheus', { bearer: scrapeToken }), 200, 'Scrape');
      return /^hikaricp_connections_active\{[^\n]*\} 0(?:\.0)?$/m.test(scrape.body.toString());
    }))).every(Boolean));
    assert.equal(await sql('postgres', "select count(*) from pg_stat_activity where usename='bench' and state like 'idle in transaction%'"), '0');
    const n = kind === 'storage' ? 4 : 5;
    json(await ballot(apis[0], n), 200, 'Fresh ballot during stalled ' + kind);
    const page = json(await api(apis[1], activity, { bearer: viewer(n) }), 200, 'Activity during stalled ' + kind);
    assert.ok(page.items.some(item => item.entityId === id('open')));
    if (kind === 'storage') await fixture('rm', '-f', '/tmp/bench-storage-hold');
  }
  if (sustained) {
    await sustainedWorkload();
    // Normal HTTP timeouts put each stalled job into backoff between claims.
    // Five active calls guarantee that at least one of the four slots on A holds a claim.
    await until('Both pods hold moderation claims before stopping A', 90000,
      async () => Number(await fixture('cat', '/tmp/bench-moderation-active')) > 4);
  }
  // Keep A down until B publishes every accepted Send using the actual claim expiry.
  apiDown = true;
  await scale('api-a', 0);
  await until('Ingress distinguishes the stopped API from its peer', 10000, async () =>
    [502, 503, 504].includes((await api(apis[0], health)).status) && (await api(apis[1], health)).status === 200);
  for (const job of jobs) {
    assert.equal(json(await reserve(apis[1], job), 202, 'Pending Send replay').id, job.id);
  }
  await fixture('rm', '-f', '/tmp/bench-storage-hold', '/tmp/bench-moderation-hold');
  held = false;
  const released = performance.now();
  await until('Peer drained the eight uploads', 210000, async () => {
    const row = await sql('postgres', `select count(*) from media_uploads where owner_id='${id('host')}' and status='SUCCEEDED'`);
    return row === '8';
  });
  const drainMs = Math.ceil(performance.now() - released);
  for (const job of jobs) {
    const done = json(await api(apis[1], '/v1/media/uploads/' + job.id, { bearer: host }), 200, 'Completed upload');
    assert.equal(done.status, 'SUCCEEDED');
    const replay = json(await reserve(apis[1], job), 202, 'Completed Send replay');
    assert.equal(replay.id, job.id);
    assert.equal(replay.roundId, done.roundId);
    assert.ok(done.assetId && done.roundId);
    const counts = await sql('postgres', `select
      (select count(*) from rounds where owner_id='${id('host')}' and publish_key='${job.body.round.publishKey}'),
      (select count(*) from round_recipients where round_id='${done.roundId}'),
      (select count(*) from activity_items where entity_id='${done.roundId}' and kind='ROUND_INVITE'),
      (select count(*) from activity_items where entity_id='${done.roundId}' and kind='ROUND_INVITE' and user_id='${recipient}')`);
    assert.equal(counts, '1|1|1|1', 'One published round and one invitation and Activity item for its recipient');
    const media = expect(await api(apis[1], '/v1/media/' + done.assetId, { bearer: viewer(3) }), 200, 'Recipient photo');
    assert.ok(media.body.equals(jpeg), 'Recipient can read the approved JPEG');
  }
  assert.equal(await sql('postgres', `select count(*) from ballots where round_id='${id('open')}'`), '4');
  await scale('api-a', 1);
  await until('Restored API ready', 60000, () => readiness(200));
  apiDown = false;
  evidence.uploads = { storageStalled: 8, moderationStalled: 8, publishedOnce: 8, peerDrainedMs: drainMs };
}

const lock = state + '/faults.lock';
assert.equal(await kube('get', 'namespace', 'howuliking-bench', '-o', 'jsonpath={.metadata.labels.purpose}'), 'howuliking-synthetic');
assert.equal(await kube('get', 'configmap', 'rehearsal-purpose', '--ignore-not-found', '-o', 'jsonpath={.data.domain}'), '',
  'The pod fault drill requires the fixture installation');
mkdirSync(lock);
try {
  assert.equal(await kube('get', 'configmap', 'native-placement', '--ignore-not-found', '-o', 'name'), '',
    'The destructive pod fault drill requires the all-K3s placement.');
  for (const service of ['api-a', 'api-b']) {
    await kube('rollout', 'status', resource(service), '--timeout=30s');
    const apiImage = await kube('get', resource(service), '-o',
      'jsonpath={.spec.template.spec.containers[?(@.name=="api")].image}');
    assert.ok(apiImage, 'Missing API image');
    evidence.apiImage ??= apiImage;
    assert.equal(apiImage, evidence.apiImage, 'Both API deployments must use the same image');
    assert.equal(await kube('get', resource(service), '-o', 'jsonpath={.spec.replicas}'), '1',
      'The cross-pod fault drill requires api.a=1,api.b=1,moderation=fault');
  }
  assert.equal(await kube('get', 'service/private-storage', '-o', 'jsonpath={.spec.selector.app}'), 'moderation-fixture',
    'Install the workstation chart with moderation=fault for this drill');
  for (const service of ['api-a', 'api-b']) {
    assert.equal(await inside(service, 'printenv', 'RATING_MODERATION_URL'), 'http://moderation-fixture:8000');
    assert.equal(await inside(service, 'printenv', 'RATING_PHOTO_WORKERS'), '4', 'Four workers per API');
  }
  await until('Both APIs initially ready', 90000, () => readiness(200));
  for (const kind of ['storage', 'moderation']) await fixture('test', '!', '-e', '/tmp/bench-' + kind + '-hold');
  seed();
  await verifyReplicaLag();
  console.error('Passed stale-replica authorization on both APIs.');
  await databaseRecovery();
  console.error('Passed primary recovery, cross-instance ballot replay and counts.');
  await uploads();
  console.log(JSON.stringify(evidence, null, 2));
  if (sustained && !evidence.sustained.passed) process.exitCode = 1;
} finally {
  try {
    if (held) await fixture('rm', '-f', '/tmp/bench-storage-hold', '/tmp/bench-moderation-hold');
  } finally {
    try {
      if (primaryDown) await scale('postgres', 1);
      if (paused) await sql('standby', 'select pg_wal_replay_resume()');
    } finally {
      try { if (apiDown) await scale('api-a', 1); }
      finally { rmdirSync(lock); }
    }
  }
}
