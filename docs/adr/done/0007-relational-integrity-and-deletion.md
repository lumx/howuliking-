# 0007 — PostgreSQL relationships, deletion and timestamps

**Accepted 24 November 2026** for the application schema at Flyway V37.

**Done · reviewed 28 November 2026.** The V37 migration enforces the ballot-to-recipient foreign key and adds the two report-erasure indexes. PostgreSQL checks cover a fresh install, a populated upgrade retaining a zero score, rejection and rollback of an inconsistent V36 fixture, and indexed lookups. The integration test still exercises both directions of the ballot constraint. [V37 migration](../../../db-migrations/src/main/resources/db/migration/V37__ballot_recipient_and_report_erasure.sql) · [Constraint tests](../../../backend/src/test/java/app/howuliking/PrivacyRetentionTest.java) · [Database verification](../../archive/workstation-beta-review.md#database-review-on-24-november)

## Decision

PostgreSQL enforces identity, ownership references and same-round scores. A recipient can submit at most one ballot per round. The API checks current permissions on the primary. An invitation can still exist after a block or decline, so ballot submission also checks the recipient's state and whether the round is open. The ballot, scores and refreshed summary commit together. [Ballot service](../../../backend/src/main/java/app/howuliking/voting/BallotService.java) · [Round privacy](0004-closed-round-privacy-and-beta-capacity.md)

| Tables | Relationship and deletion behavior |
| --- | --- |
| Accounts, account deletions, action budgets, session revocations | Account erasure clears profile fields and records `accounts.deleted_at`. The retained identity prevents a previously issued token from recreating the profile. The deletion job tracks external cleanup and an optional requesting moderator. Action budgets are cleared during erasure. A revocation is keyed by identity and session and can be recorded before a local account exists. |
| Friend requests, friendships, blocks, friend links, groups and members | Requests distinguish sender and recipient. Friendships store both directions. Blocks are directional. Deleting a group cascades to its members. Account erasure removes rows involving either side of a relationship, including accepted links. |
| Templates and template questions | Deleting a template cascades to its questions. The position is unique within the template. Unpublishing or moderation removal controls visibility while retaining the template. |
| Rounds, recipients, questions, ballots, scores, summaries and invite-send receipts | Physically deleting a round cascades to its dependent ballots, questions, recipients, summaries and receipts. Each ballot references its own `(round_id, user_id)` invitation. Removing a voted invitation on its own is rejected. Scores reference both the ballot and the question in the same round. Blocking erases affected ballots and refreshes surviving summaries. The API requires every answer before committing a ballot and stores zero as a valid score. |
| Media assets, uploads, upload attempts and legacy upload buckets | Assets and reservations belong to an account. Round photos and avatars use indexed asset handles. The service checks ownership and readiness when attaching or serving media. Reservation results and object cleanup attempts have independent lifetimes so retries and staging cleanup survive removal of the published content. The rolling quota uses reservation time. |
| Activity, notification preferences, devices, delivery jobs, notification intents and subscription versions | Activity belongs to its viewer. The event kind identifies its target table. Deleting Activity removes its intents and deliveries. Removing a device deletes its deliveries. The sender still checks the current binding, preferences and authorization before dispatch. |
| Product consent, events, push receipts and pending exports | Consent owns local measurements. Deleting a ballot clears the optional ballot reference on a push receipt. Deleting its Activity or consent removes the receipt. A retired audience ID stays in the export queue until its external copy has been reconciled. |
| Diagnostic consent and batches, moderation reports | Diagnostic batches cascade with their consent. Reports can refer to accounts, rounds or templates and survive removal of a target. Erasure clears the reporter or resolver reference. Report expiry is measured from submission, including for resolved reports. |

## Indexes and clocks

Use primary and unique keys for identity, ordering within a parent and replay protection. Check reverse lookups separately, including erasure and worker cleanup. For reports, partial indexes on the two nullable actor columns serve erasure. The existing ballot-score primary key starts with ballot ID, and a second index starts with question ID. Those IDs each identify a single parent across all rounds. PostgreSQL used both indexes for the corresponding same-round child lookups. The optional moderator reference on a deletion job is read with the job. The application has no reverse lookup by that moderator. [V34 score keys](../../../db-migrations/src/main/resources/db/migration/V34__ballot_score_round.sql) · [V37 recipient key and erasure indexes](../../../db-migrations/src/main/resources/db/migration/V37__ballot_recipient_and_report_erasure.sql)

Store the timestamp that answers a product or operational question. Accounts have creation, update and deletion times. Invitations have `invited_at` and `responded_at`, ballots have `submitted_at`, uploads have `reserved_at`, and deletion jobs have request and completion times. Scores inherit the ballot's submission time. Summaries can be rebuilt from their parents. Preferences hold current state. These tables need no additional generic creation or deletion time. Round removal sets its status and updates `updated_at`; account erasure physically removes owned rounds. Introduce a dedicated timestamp when a retention period, recovery action or promised history needs that exact transition. [Account erasure](../../../backend/src/main/java/app/howuliking/AccountDeletionService.java) · [Privacy and retention](../todo/0003-privacy-and-gdpr.md)

## Upgrading an existing database

Run Flyway on the direct primary before admitting beta traffic. V37 validates all existing ballots. On a V36 database, this preflight should return zero. Investigate any mismatch using the source records before retrying the migration. The migration preserves votes and invitations on failure.

```sql
select count(*) as ballots_without_invitation
from howuliking.ballots b
where not exists (
    select 1 from howuliking.round_recipients rr
    where rr.round_id = b.round_id and rr.user_id = b.voter_id
);
```

The review covered the migrated PostgreSQL catalog, a fresh installation, a populated upgrade, a deliberately inconsistent upgrade and representative query plans. [Recorded database checks](../../archive/workstation-beta-review.md#database-review-on-24-november)
