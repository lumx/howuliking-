# 0002 — Private photo storage

Accepted for private beta on 28 November 2026. The Linux workstation uses private SeaweedFS. A future Hetzner move requires separate provider qualification. Cloudflare R2 was superseded for photo storage. [Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0002-private-beta-photo-storage.md)

## Decision

Keep each application's primary database and private bucket together. The cleanup worker treats missing references as abandoned objects, so independent databases must never share a bucket. Use S3Mock for disposable development, separate credentials and buckets for hosted rehearsals, and the [invited workstation setup](../../runbooks/application-chart.md#invited-workstation-media) for the persistent site.

Spring authorizes every read on the primary and serves approved bytes through the media endpoint. Keep shared caching disabled. Preserve keys, checksums and ownership during migration. Rehearse a matched restore before opening traffic. [Recovery](../../runbooks/production-secrets.md)

### Bucket settings and operating cost

Scope credentials to their bucket. Match endpoint, region and signed host. Expire `staging/` after two days and verify approved objects survive. Budget for approved images, staging, retries, backups and outbound reads using the [current size limits](../../media.md#photo-uploads-and-storage).

## Write, moderate, and publish

1. Reserve the detail JPEG with its length, SHA-256 and thumbnail crop. An avatar uses one JPEG. Legacy round clients reserve both files.
2. Upload to private staging with the exact signed headers. Resume missing transfers using the original attempt.
3. Claim the job with an expiring primary lease. Check the bytes and generate the thumbnail. Record cleanup ownership before writing approved objects. Keep storage and model calls outside the transaction.
4. Recheck the lease, account and recipients. Commit approved media, round, invitations and Activity atomically. Under the [invited policy](0015-private-beta-moderation.md), observations run after publication. Enforced moderation must succeed before publishing.

### Signed PUT compatibility is a rollout gate

Verify the exact JPEG type, length, checksum and signed headers from both native transports. Reject changed headers or bytes and expired URLs. Check that unauthenticated reads and direct public bucket access fail.

## Cleanup and failure behavior

Apply pending migrations including V76 and grant the runtime role SELECT and UPDATE on the sweep cursor. Use distinct keys per claim. On cancellation, expired work or rollback, retain cleanup records for retry. Before deleting, check the primary for committed references and active attempts. An attached avatar survives cleanup. Keep the existing avatar until its replacement commits.

On an ambiguous write, read back the original job. If a committed object is missing, deny unauthorized requests and report storage unavailability to authorized viewers. Restore from the matching backup. [Original failure matrix](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0002-private-beta-photo-storage.md#cleanup-and-failure-behavior)

## Rollout verification

1. **Local regression.** Use `./scripts/dev check` for the existing S3Mock-backed suite and client checks. If a contract change is needed, run `./scripts/dev api:generate` first. Use the normal signed upload paths on iPhone and Android to verify resume after restart, duplicate Send, expiry, and cancellation. With two API instances on the same primary, force a partial PUT, an expired worker lease, a failure after the approved PUTs but before commit, and an ambiguous commit result. Verify one round per intent, no duplicate Activity for any recipient, committed variants surviving cleanup, and eventual removal of both staged and approved orphans. Verify an unattached avatar is reaped and an attached one is kept. [Photo publication tests](../../../backend/src/test/java/app/howuliking/PhotoPublicationTest.java) · [Signed local smoke script](../../../scripts/test-local-auth.mjs)
2. **Isolated Hetzner smoke before moving tester uploads to that provider.** Use scoped server credentials and synthetic JPEGs. Exercise signed PUT with the current SDK and both transports, the negative cases above, expiry and retries, and server-side approved PUT, HEAD, GET, LIST, and idempotent DELETE. Verify a stranger cannot read either variant through the app or reach it directly through the bucket, an invited recipient can read the right variant, and revocation takes effect. Verify moderation rejection and an outage block publication. Observe lifecycle deleting a staged fixture while leaving approved and legacy fixtures intact. Keep any real provider credentials out of local test commands and application builds.
3. **Hetzner cutover check.** Before reopening tester access on Hetzner, verify the bucket policy, endpoint, secret scope, `staging/` expiry filter, and matching primary database. Check storage failures and request volume, the oldest pending job and cleanup attempt, listing sweep lag, and missing committed objects. Confirm that cleanup records can be retried after storage or database recovery. Keep database and retained media in the recovery plan and rehearse a matched restore before relying on it for a hosting cutover.
