# Template sharing and discovery

## Saving, sharing and attribution

| Choice | Who can open it | What is stored |
| --- | --- | --- |
| On this phone | The signed-in owner on this installation | An account-scoped question snapshot. Saving another person's edition can register a save receipt with the server. |
| Private online | The owner, across their phones | The template, questions and optional tags in PostgreSQL. |
| Link access | Signed-in people with the active link, subject to blocks and moderation | A share token. Existing shared templates keep this visibility on upgrade. |
| Public directory | Eligible signed-in people, through search or a link | A listed edition with a short description, named author, ordered questions and public statistics. |

Saving an unchanged template preserves its author and labels it as a saved copy. Using it fills the round editor and asks before replacing existing questions. Sending the round still requires the host to choose a photo and audience. Public links and native share messages carry no question text or template title outside the app.

Customization produces an independent edition. Each edition has at most one immediate source. Public detail resolves a single title and link when that source is currently listed and visible to the caller. An edition can itself be the source of later editions. Discovery never walks a chain. Deleting a parent clears the reference and preserves descendants. Unlisting, blocking or a moderation action hides inaccessible credit. A previously listed edition retains its first-listing date and cannot change its ordered questions in place.

## Search and statistics

Title search tokenizes using PostgreSQL's simple text configuration. All words must match, with a prefix allowed on the final word. Best match places exact titles first, then ordered phrases, then remaining matches. An empty search defaults to newest. An exact case-insensitive `@username` opens an author portfolio. Tags, favourites and sort order can narrow either view. Activity, company and occasion or setting organize the tag picker. An edition can have zero to three tags in any combination. Additional selections narrow results. Retired tags stay on existing editions until removed.

| Display or sort | Definition |
| --- | --- |
| Stars | Arithmetic mean and count of current 1–5 star ratings. A signed-in saver may set, replace or remove one rating per listed edition. The author cannot rate their own work. An edition with no ratings shows “No ratings yet.” |
| Author stars | Sum of stars divided by number of ratings across that author's visible listings. An author receives no separate review. Edition count and number of ratings accompany the average. |
| Top rated | Rated listings sorted by a weighted mean with five prior votes at the catalog mean. Live averages and counts update immediately. The ordering refreshes every 15 minutes. |
| Newest | First date listed, then edition ID. Editing or relisting preserves the original date. |
| Most used | Number of committed rounds using the exact edition under an active version 3 measurement grant. A save, preview, abandoned draft, changed prompt or send retry adds no use. Withdrawal reduces the total. |
| Favourites | A reversible bookmark independent of saving questions or rating. The favourites view rechecks the current listing and author. |

## Storage and read paths

Flyway V38 extends the existing template and question tables. A self-referencing foreign key supports provenance. A partial unique index permits one unchanged online copy per owner and source. The membership table enforces three slots and a unique tag per edition. Lookup runs in either direction using the template-first primary key and the tag-first secondary index. Lists of eligible public editions use partial B-tree indexes on first listing date, author plus listing date, and use count. The partial GIN index covers the same title expression used in the search predicate. The existing case-insensitive username index resolves authors.

The search query selects at most 21 IDs and sort keys before loading card summaries. It returns 20 items and a continuation bound to the viewer, filters and sort. A unique edition ID breaks ties. Expanded questions are fetched separately through the authenticated detail route. Rank changes between pages can move items across a cursor. The client deduplicates and a fresh search starts from the current ordering.

When a title is combined with a sort such as newest or most used, the query materializes eligible matches before ordering them. This prevents a rare prefix with fewer than 20 matches from scanning the entire date or use index to fill a page.

For unscoped browsing with multiple tags, PostgreSQL first tests up to 128 candidates in display order. If they fill the page, it can return immediately. Otherwise, it resolves the complete tag intersection before sorting. Both paths use the same cursor boundary. On a separate 100,000-listing fixture, an empty intersection of two common tags took 17 ms, down from 131 ms. A common pair still filled a page in under 1 ms. These timings cover candidate selection on a warm database.

A unique account and edition pair enforces each save, favourite and rating. Question, rating, favourite and use counters update in the same transaction as their source rows. The materialized ranking view has a unique edition index for concurrent refresh and a score-and-ID index for reads. One database advisory lock serializes refreshes across API instances. Keep authorization and post-write reads on the primary.

## Verification and rollout

1. Apply the forward migration to a disposable prior schema and confirm a legacy shared token still works after sign-in, stays absent from discovery and preserves its question count. Also verify a fresh schema.
2. Run `./scripts/dev check`. The PostgreSQL integration suite exercises visibility transitions, title and tag matching, rating eligibility and replacement, saved-copy deduplication, source removal, blocking, send retries, grant withdrawal and committed use totals.
3. On both mobile platforms, follow a share link while signed out, sign in, save a copy, expand the questions, rate it, customize it and return to the round editor. Reopen the private phone copy after relaunch. Check account switching, large text and screen-reader actions.
4. For an expected catalog size, measure the authenticated API against disposable PostgreSQL. Exercise broad and selective title prefixes, two-tag intersections, author portfolios, all sort choices, and a continuation page. Use `EXPLAIN (ANALYZE, BUFFERS)` on representative queries with current statistics before adding another index.
5. Apply the schema on the primary, then drain earlier API instances before enabling updated clients. Older handlers expose shared questions before sign-in and allow in-place edits to listed questions. Existing links remain link-only until their author lists them. Keep product measurement governed by the existing collection setting and grant. Restore use totals as described in the [analytics runbook](umami.md).

### Workstation measurement

On November 25, 2026, one local Java API and disposable PostgreSQL 17 served 600 authenticated requests at 20 requests per second against 100,000 synthetic listings, 1,000 authors and 200,000 tag memberships. Ten query shapes covered title prefixes, intersecting tags, author portfolios, sort choices and pagination. Median latency was 13 ms, p95 was 94 ms and p99 was 265 ms. The rare prefix sorted by newest had a 31 ms p95. Broad title prefixes produced the slowest responses. These figures describe a warm, single-workstation workload.

The same rehearsal upgraded a V37 database containing a legacy share and restored the latest eligible use contributions into a separate database from an application archive. Native checks covered signed-out links, signed-in saves, star changes, round selection and publication of a customized edition with an independent rating count. On iPhone, a UI test opened a listing and read its questions at accessibility-extra-large text size. On Android, TalkBack double-tap collapsed and expanded the question list at 150% text size.
