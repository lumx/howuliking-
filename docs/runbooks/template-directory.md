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

Discover opens on **Most used** by default. In **Filter and sort**, **Set as my default** stays visible under the sort choices. Choose **Newest**, **Top rated**, or **Most used**, then tap the button to save that order for your account on this device. The app confirms the save and marks your default. Changing the sort without saving applies to the current visit. A text search starts with **Best match**, and clearing it restores the browsing sort. Tags apply to the current visit. When an unfiltered **Most used** browse has no measured leaders, Discover puts the built-in starter templates above the public directory.

Title search applies the same word boundaries to titles and queries before using PostgreSQL’s simple text configuration. For example, `AC/DC` matches the words `ac dc`. All words must match, with a prefix allowed on the final word. Best match places exact titles first, then ordered phrases, then remaining matches. For an empty query, the API resolves Best match to Newest. An exact case-insensitive `@username` opens an author portfolio. Tags, favourites and sort order can narrow either view. The tag picker groups tags by company, food and drink, games and entertainment, occasion, setting, sports and fitness, and time of day. An edition can have zero to three tags in any combination. Additional selections narrow results. Retired tags stay on existing editions until removed.

| Display or sort | Definition |
| --- | --- |
| Stars | Arithmetic mean and count of current 1–5 star ratings. A signed-in saver may set, replace or remove one rating per listed edition. The author cannot rate their own work. An edition with no ratings shows “No ratings yet.” |
| Author stars | Sum of stars divided by number of ratings across that author's visible listings. An author receives no separate review. Edition count and number of ratings accompany the average. |
| Top rated | Rated listings sorted by a weighted mean with five prior votes at the catalog mean. Live averages and counts update immediately. The ordering becomes eligible for refresh 15 minutes after the last refresh completes. |
| Newest | First date listed, then edition ID. Editing or relisting preserves the original date. |
| Most used | The last batched count of committed rounds using the exact edition under an active version 3 measurement grant. Saves, previews, abandoned drafts, changed prompts and send retries leave the count unchanged. Withdrawals remove the underlying contribution immediately and reduce the displayed total after compaction. |
| Favourites | A reversible bookmark independent of saving questions or rating. The favourites view rechecks the current listing and author. |

## Storage and read paths

Flyway V38 extends the existing template and question tables. A self-referencing foreign key supports provenance. A partial unique index permits one unchanged online copy per owner and source. The membership table enforces three slots and a unique tag per edition. Lookup runs in either direction using the template-first primary key and the tag-first secondary index. Lists of eligible public editions use partial B-tree indexes on first listing date, author plus listing date, and use count. The partial GIN index covers the same title expression used in the search predicate. The existing case-insensitive username index resolves authors.

The search query selects at most 21 IDs and sort keys before loading card summaries. It returns 20 items and a continuation bound to the viewer, filters and sort. A unique edition ID breaks ties. Expanded questions are fetched separately through the authenticated detail route. Rank changes between pages can move items across a cursor. The client deduplicates and a fresh search starts from the current ordering.

Flyway V39 indexes normalized title keywords with GIN and exact, case-insensitive titles with a partial B-tree. Best match for a single ASCII word pages exact titles first, then other prefix matches, with an edition-ID cursor within each group. Multiword queries also rank phrase matches. For unscoped title searches in display order and multi-tag browsing, PostgreSQL checks up to 128 candidates first. If fewer than 21 match, the query orders the complete filtered set. This bounds the work spent scanning a display-order index for rare prefixes or tag intersections.

An author search resolves the visible account once. The first page reads cards and portfolio totals in one SQL statement, including totals when the filters yield no cards. Continuation pages skip the aggregate. When a user rates an edition or expands a card with stale statistics, the app reads the author totals through the stats endpoint and keeps the loaded pages.

A unique account and edition pair enforces each save, favourite and rating. Saves, ratings, favourites and measured round uses hold a shared edition lock through commit. A visibility change or deletion waits for these writes. Repeating the same rating skips the counter update. A copy locks the source before reading its questions and tags. When another phone saves the same online copy, its request key is recorded against that copy so a retry can recover it after the source is withdrawn.

Flyway V40 adds an edit revision to each edition. The mobile editor submits the revision it opened. A differing save against a stale revision returns `409 TEMPLATE_CHANGED`. The editor keeps the draft and can save it as a new edition with its immediate source. Repeating an edit whose content already matches succeeds. Ratings, favourites and measured uses leave the revision alone. A content or visibility change that omits its revision returns `428 TEMPLATE_REVISION_REQUIRED`. Older clients can read, create and replay an already applied edit. To change an existing edition, the user opens it in a client that sends its revision.

Flyway V41 preserves each edition’s existing totals as the starting balance. A receipt change and its signed counter adjustment commit together. The last five bits of the account UUID select one of 32 rows per edition. Measured uses select the row using the consent audience UUID. Two writers in different buckets can commit independently. Writers sharing a bucket serialize on that bucket. Public detail and each returned card sum at most 32 rows for ratings and favourites, and author totals include the rating adjustments for that author’s listed editions.

Each API instance waits one second between batches. A batch folds adjustments for up to 256 editions into their stored totals in one primary transaction and skips editions locked by other writers or another instance. Most used orders pages by the indexed `templates.use_count` column, and directory cards and detail use that same stored count. Counts can lag while batches catch up. The recovery script folds restored use contributions before committing. Top rated refreshes from the combined rating balances and stops returning an edition when its last rating is removed.

Directory writes hold a shared lock on the acting account through commit. Public interactions take a shared lock on the viewer–author relationship before checking current eligibility and locking the edition. A block takes that same relationship lock exclusively. Round publication includes the source author in its ordered relationship locks when it can credit an edition. Clearing use contributions, deleting editions and suspending authors acquire affected edition locks in UUID order before updating receipts or links.

The materialized ranking view has a unique edition index for concurrent refresh and a score-and-ID index for reads. API instances check a shared due time once a minute. One instance locks the due row, refreshes the view, and advances the due time by 15 minutes in the same transaction. Other instances skip the locked row. A failed refresh leaves the next attempt eligible. Authorization and post-write reads use the primary.

## Verification and rollout

1. Apply the forward migration to a disposable prior schema and confirm a legacy shared token still works after sign-in, stays absent from discovery and preserves its question count. Also verify a fresh schema.
2. Run `./scripts/dev check`. The PostgreSQL integration suite exercises visibility transitions, title and tag matching, rating eligibility and replacement, saved-copy deduplication, source removal, blocking, send retries, grant withdrawal and committed use totals.
3. On both mobile platforms, follow a share link while signed out, sign in, save a copy, expand the questions, rate it, customize it and return to the round editor. Reopen the private phone copy after relaunch. Check account switching, large text and screen-reader actions.
4. For an expected catalog size, measure the authenticated API against disposable PostgreSQL. Exercise broad and selective title prefixes, two-tag intersections, author portfolios, all sort choices, and a continuation page. Use `EXPLAIN (ANALYZE, BUFFERS)` on representative queries with current statistics before adding another index.
5. Drain template traffic from earlier API instances before applying V41 on the primary. Resume traffic on the updated API after Flyway completes. A V40 API reads only the stored balances and accepts unversioned edits. Older handlers expose shared questions before sign-in and allow in-place edits to listed questions. Existing links remain link-only until their author lists them. Keep product measurement governed by the existing collection setting and grant. Restore use totals as described in the [analytics runbook](umami.md).
6. Apply V56 before distributing the app that shows Sunday brunch in Discover. With a fresh account and a catalog without measured uses, open each starter preview and use its questions in a new draft. With a populated measured catalog, verify all three medals and the counts below the podium.

### Workstation measurement

On November 25, 2026, one local Java API and disposable PostgreSQL 17 served 600 authenticated requests at 20 requests per second against 100,000 synthetic listings, 1,000 authors and 200,000 tag memberships. Ten query shapes covered title prefixes, intersecting tags, author portfolios, sort choices and pagination. Median latency was 13 ms, p95 was 94 ms and p99 was 265 ms. The rare prefix sorted by newest had a 31 ms p95. Broad title prefixes produced the slowest responses. These figures describe a warm, single-workstation workload.

The same rehearsal upgraded a V37 database containing a legacy share and restored the latest eligible use contributions into a separate database from an application archive. Native checks covered signed-out links, signed-in saves, star changes, round selection and publication of a customized edition with an independent rating count. On iPhone, a UI test opened a listing and read its questions at accessibility-extra-large text size. On Android, TalkBack double-tap collapsed and expanded the question list at 150% text size.

After the V38-to-V39 upgrade, a 100,000-listing fixture retained all editions. Across seven warm Java directory service calls per query on the workstation, median latency was 3.0 ms for a broad one-letter best match, 1.9 ms for a common prefix sorted by newest, and 1.4 ms for a rare prefix sorted by newest. The first page for a 25,000-edition author, including totals, took 9.0 ms at the median. These calls included JDBC and DTO mapping and excluded HTTP and authentication.

On V39, a separate SQL-only test ran 24 clients repeatedly recording saves against one listed edition. Two six-second runs per lock mode produced 2,422–2,454 transactions per second with the earlier exclusive lock and 11,972–15,414 with the shared lock. All four runs completed without transaction failures. On V39, ratings and favourites serialized counter changes on the affected edition.

On V40, four synthetic accounts sent up to 12 concurrent authenticated requests to one listing through local APIs backed by the same PgDog primary. Each measured run sent 1,200 repeat saves followed by 1,200 rating requests. With traffic directed to one API, p95 was 18 ms for saves and 46 ms for ratings. Across two runs splitting traffic between two APIs, p95 ranged from 31–43 ms for saves and 41–62 ms for ratings. All writes succeeded. Setting all four ratings to five produced four raters and a star sum of 20. These measurements cover a warm workstation and repeated writes to one edition.

Simultaneous differing edits to the same revision through separate API instances produced one success and one conflict. Replaying the winning edit on the other instance succeeded. The PostgreSQL integration suite also overlaps 12 distinct raters and checks exact counters after replacements and favourite removals. On the iPhone Simulator and Android Emulator, a competing signed-in edit preserved the winner and the losing draft could be saved as a separate edition.

On V41, 48 PostgreSQL clients repeatedly changed their own ratings on one listed edition. Two eight-second runs on each schema measured 1,832–1,871 transactions per second on V40 and 12,728–14,724 on V41. All four runs completed without a failed transaction. The rating count and star sum matched the source receipts before and after folding the buckets. This measurement covers the database transaction and excludes HTTP and authentication.

A PostgreSQL plan check of the earlier live-counter query used 100,001 listings, including 1,000 with pending use adjustments. The first Most used page selected its 21 candidate IDs in 4.3–9.2 ms across five warm runs. The plan used the use-count index for unchanged editions and a primary-key lookup for each pending edition. These times exclude card mapping and HTTP.

Across two API instances, eight signed-in users submitted 320 rating changes to one edition. Both instances returned eight raters, 40 stars and eight favourites. Competing versioned edits produced one success and one conflict, and an unversioned edit returned 428. The iPhone Simulator and Android Emulator each opened a fixture missing its revision, retained the original private edition, and saved the draft as a separate link-access edition.
