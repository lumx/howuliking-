# Asynchronous moderation rollout

Apply Flyway through V75 on the application primary and run `workstation-db grants`. Provision the worker role with the bundled `config/workstation/moderation-worker.sql` using psql on that primary. Set its password privately and add the login to the primary PgDog pool. Its two connections claim work and record decisions. Keep old API binaries out of the serving pool before enabling removals because they predate reversible holds.

Provision `app-moderation` in the same secret store as the other application services. Include the primary JDBC URL, schema, worker login, Redis URL, scrape token, storage endpoint, region, bucket, path-style setting and a storage identity with read access to published photos, including legacy keys. Supply the OpenModerate origin and API key. Mirror the active revision-zero screened terms until the first database rule activation. Include the SingGuard key when using the private visual endpoint. Set `asyncModeration.originCaConfigMap` to the public storage CA ConfigMap where needed. Keep worker provider credentials out of the API secret after legacy replicas drain.

When using the generic bootstrap loop in the production secrets guide, add `app-moderation` to the case that reads `$PRIVATE_INPUT_DIR/$name.json` before seeding.

1. Enable `asyncModeration.enabled` with `autoRemove: false`. Use the same candidate image digest for the API and worker. The API validates the signed upload, derives the thumbnail, then commits the publication and review records together. The API publishes the review UUID on Redis Pub/Sub channel `howuliking.moderation.ready.v1` after commit. The worker subscribes on that channel. A five-second primary-database poll recovers missed messages.
2. Check the worker's private readiness endpoint on port 8083. Compare API publication and ballot p95/p99 under the same traffic and media mix. Check the age of the oldest queued review, retry exhaustion and the reviewer's findings. Charts and the image support separate scaling of API and worker pods.
3. Ship the client with **Settings → Moderation decisions**. Enable `asyncModeration.autoRemove` when the observed decisions and latency meet the site's release criteria. An independent positive result applies a hold. After eight incomplete attempts the item stays live and appears under **Appeals → Checks requiring attention**. Once a provider recovers, the reviewer can retry it there.
4. To suspend new automatic removals, set `asyncModeration.autoRemove: false` on the worker. Keep the V74-aware API serving. Already removed items keep their disposition and creators retain appeal access. Resolve individual false positives in the private moderation console.

Observation findings leave voting open and create no creator Activity item. With removal enabled, the worker commits a `MODERATION_DECISION` Activity item with the hold. Resolving an appeal adds `MODERATION_APPEAL_RESULT`. A compatible app requests these items with `includeModeration=true`, refreshes on foreground and polls the unread count about every 30 seconds. Opening the notification fetches the reason and appeal status from the authenticated decisions endpoint. The in-app inbox works independently of device push. Earlier approval receipts remain readable. [Build 29 release history](../releases/android-0.1.27.md) Successful checks and decisions to keep a reported round finish silently. Eligible devices receive removal and appeal alerts under Round and moderation updates. Tapping removal opens its image-free decision and appeal form. Reapply the worker grants from this release before starting the updated worker.

On 10 December 2026 the invited beta upgraded to revision 52, chart 0.16.0 and schema V74 in observation mode. With the recovery poll temporarily set to ten minutes, a closed synthetic round's review remained queued for six seconds. Publishing its review ID directly on Redis reached one subscriber and the worker recorded `ALLOWED` within 0.2 seconds. The check found zero creator Activity items and removed its fixture. The API publisher is covered separately by the signed-upload Redis integration test.

The worker exports `rating_moderation_oldest_pending_seconds`, outcome counters and the publication-to-takedown timer. The API exports hint delivery outcomes. Use the primary to check outcomes over a comparable window, with a separate count of pending appeals.

```sql
select surface, count(*) as removals,
       count(*) filter (where appealed_at is not null and resolution is null) as pending_appeals,
       count(*) filter (where resolution = 'OVERTURNED') as overturned,
       count(*) filter (where resolution is not null) as resolved
from howuliking.moderation_reviews
where state = 'REMOVED' and decided_at >= now() - interval '7 days'
group by surface;
```

On 10 December 2026 a loopback comparison used the same candidate JAR, separate fresh databases, a 50 ms upload poll and a private image-check fixture taking 250 ms per request. Each mode ran ten warm-up rounds followed by 100 measured signed image publications and ballots. Publication includes both signed transfers and client observation of the completed round. The generator waited for each ballot before starting its next round.

| Elapsed time in ms | Previous path p95 / p99 | Asynchronous p95 / p99 |
| --- | ---: | ---: |
| API upload reservation | 12 / 32 | 12 / 16 |
| Upload through publication | 700 / 2,655 | 115 / 131 |
| Ballot submission | 18 / 38 | 13 / 17 |

This synthetic run measures one sequential publisher on a shared workstation. Record the site's production concurrency, queue age and publication-to-takedown distribution during observation.
