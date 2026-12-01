# PostgreSQL index rollout

V51 replaces `reports_target_reporter` with a partial index for the repeated-report probe. The lookup still counts resolved reports from other reporters within the retention window. V51 also adds partial unique indexes for non-null report keys. Older API versions still use the full unique indexes to resolve `ON CONFLICT` during rollout and rollback.

After every writer has the predicate-qualified `ON CONFLICT` statements and the old-version rollback window ends, ship this cleanup in a separate forward Flyway migration. The two partial unique indexes remain in place.

```sql
DROP INDEX reports_submission;
ALTER TABLE reports DROP CONSTRAINT reports_observation_key_key;
```

To restore compatibility with an old writer after that cleanup, restore its full arbiters before starting that version.

```sql
CREATE UNIQUE INDEX reports_submission ON reports (reporter_id, submission_key);
ALTER TABLE reports ADD CONSTRAINT reports_observation_key_key UNIQUE (observation_key);
```

## V49 to V52 rehearsal on 1 December 2026

A network-isolated PostgreSQL 17 primary with 50,000 synthetic accounts and 50,000 reports ran V50, V51 and V52 as the owning migration login. The old application login continuously updated an account while the indexes built. Wall-clock times including the local client call were 287 ms, 134 ms and 61 ms respectively. Across 100 writes, median latency was 1.1 ms, P95 was 1.3 ms and the slowest write took 199.4 ms. Allow for a write pause during V50 on larger tables. Check actual row counts and the migration role’s extension access before choosing a deployment window.

The old writer still deduplicated both submission and observation keys after V51. The application dump restored into a separate database through V52, preserved all 50,001 reports, and ran the push audience reconciliation with writers fenced.

## Activity unread index and bulk marking

V53 adds the partial index `activity_items_unread` on the recipient of each unread row. The Home bell marks the visible unread rows in one PostgreSQL statement. The normal inbox fetch continues to use `activity_items_feed`. A disposable V52-to-V53 upgrade preserved the table's physical identity, initialized existing rows as read, and left new rows unread.

On disposable PostgreSQL 17 with 100,000 previously read rows for one account, the read-all statement took about 1 ms with 25 unread rows and 0.15 ms on repeat with zero unread rows. With 10,000 unread rows, it took 133 ms. The execution plans used the partial index for the write and the visibility check. Another account's unread count stayed at 25. These are PostgreSQL execution times from synthetic data.

## Indexes evaluated for retention

The existing `push_deliveries_due` index handles due work and expired claims. In a disposable PostgreSQL 17 fixture with 200,000 rows, the three-column candidate reduced a 25-row claim from 1.77 ms to 0.45 ms when 5,000 deliveries shared a timestamp. With more widely spaced timestamps, the claim took 0.29 ms with the existing index and 0.33 ms with the candidate. The candidate grew from 1.3 MB to 11.8 MB and generated about 5% more WAL per measured claim. Keep the existing index and revisit the replacement if sustained queue measurements show that tied timestamps are a bottleneck.

The repository's only current use of `media_upload_buckets` is account erasure through its primary key. Before dropping `media_upload_buckets_expiry`, confirm external query ownership and check usage across a representative window on the deployed primary. Record the counters at both ends of the window and compare them only within the same statistics reset period.

```sql
SELECT s.schemaname, s.indexrelname, s.idx_scan, s.last_idx_scan,
       pg_relation_size(s.indexrelid) AS index_bytes, d.stats_reset
FROM pg_stat_user_indexes s
JOIN pg_stat_database d ON d.datname = current_database()
WHERE s.relname = 'media_upload_buckets' AND s.indexrelname = 'media_upload_buckets_expiry';
```
