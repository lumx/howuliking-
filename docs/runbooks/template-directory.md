# Template sharing and discovery

## My templates

The personal library and the round picker use the same list. `GET /v1/templates/page` searches the signed-in owner’s titles and prompts. The app adds that account’s phone copies and hides built-in starters returned by older servers. A new account can have an empty library. The editable **Overall** question belongs to the round draft.

Search by a word in a question to see the matching prompt under the title. Open the card to review all questions and tags. Use **Select** to manage several results. When a saved phone copy matches its private online copy, they appear together. **Remove phone copy** leaves the online copy available. Deleting a shared edition closes its links. Existing rounds keep their questions.

After an interruption, clear the search in **My templates** and choose **Resume draft**. The app encrypts unfinished edits on this installation for the current account. Resuming only opens the editor. **Retry backup** writes the latest edits on this phone. Choose **Save template** or **Publish to Discover** again to finish an interrupted online save. Saving or discarding removes the draft. If a shared save lost its response, check **My templates** for an existing copy before changing access. Saving a separate private copy cannot revoke a previously shared link.

Each tab remembers its position during the visit. Returning reloads the visited pages using fresh cursors. Long listings preview three questions. **Show all** opens the full list and **Use in a round** always uses the full set.

## Saving, sharing and attribution

| Choice | Who can open it | What is stored |
| --- | --- | --- |
| On this phone | The signed-in owner on this installation | An account-scoped question snapshot. Saving another person's edition can register a save receipt with the server. |
| Private online | The owner, across their phones | The template, questions and optional tags in PostgreSQL. |
| Link access | Signed-in people with the active link, subject to blocks and moderation | A share token. Existing shared templates keep this visibility on upgrade. |
| Public directory | Eligible signed-in people, through search or a link | A listed edition with a short description, named author, ordered questions and public statistics. |

Saving an unchanged template preserves its author and labels it as a saved copy. Using it replaces an untouched **Overall** immediately and asks before replacing custom questions. Sending the round still requires the host to choose a photo and audience. Public links and native share messages carry no question text or template title outside the app.

Customization produces an independent edition. Each edition has at most one immediate source. Public detail resolves a single title and link when that source is currently listed and visible to the caller. An edition can itself be the source of later editions. Discovery never walks a chain. Deleting a parent clears the reference and preserves descendants. Unlisting, blocking or a moderation action hides inaccessible credit. A previously listed edition retains its first-listing date and cannot change its ordered questions in place.

## Search and statistics

Discover opens on **Most used** by default. In **Filter and sort**, the selected sort's description appears between the sort choices and **Set as my default**. Choose **Newest**, **Top rated**, or **Most used**, then tap the button to save that order for your account on this device. The app confirms the save and marks your default. Changing the sort without saving applies to the current visit. A title search starts with **Best match**. An author search starts with **Newest**. Clearing search restores the browsing sort. In Discover and Favourites, tags and **Minimum rating** apply to the current visit. The minimum uses the one-decimal average shown on the card and excludes unrated listings. Discover uses the same podium and compact rows for every sort, search and filter. The first three results are highlighted. Only Most used results with recorded rounds receive medals. Every result shows its measured use count, including zero.

**Reset** clears tags, minimum rating and temporary sort choices while keeping the query and saved default. **Clear search and filters** also removes the query. In an expanded listing, **More by this creator** opens Discover at the creator’s handle without the previous filters. On a shared template, tap the handle above the questions.

Title search applies the same word boundaries to titles and queries before using PostgreSQL’s simple text configuration. For example, `AC/DC` matches the words `ac dc`. All words must match, with a prefix allowed on the final word. Best match places exact titles first, then ordered phrases, then remaining matches. For an empty query, the API resolves Best match to Newest. An exact case-insensitive `@username` opens an author portfolio. Tags, favourites and sort order can narrow either view. The tag picker groups tags by company, food and drink, games and entertainment, occasion, setting, sports and fitness, and time of day. An edition can have zero to three tags in any combination. Additional selections narrow results. Retired tags stay on existing editions until removed.

| Display or sort | Definition |
| --- | --- |
| Stars | Discover and Favourites cards show a star and the average on the author and question-count line. A listing with no ratings shows **Unrated**. Its measured use count can still be zero. **View questions** on a listing opens its preview, with **Your rating** below the questions and template actions. Shared listings offer the same rating control. **Save to phone to rate** saves the copy and confirms the save with the server. If confirmation fails, the preview keeps the copy and offers **Retry sync**. A signed-in saver may set, replace or remove one rating per listed edition. Saved copies link to the original listing while it is available. The author cannot rate their own work. |
| Author stars | Sum of stars divided by number of ratings across that author's visible listings. An author receives no separate review. Edition count and number of ratings accompany the average. |
| Top rated | Rated listings sorted by a weighted mean with five prior votes at the catalog mean. A listing is eligible as soon as its first rating is committed. Averages and counts update immediately. Cached scores become eligible for refresh 15 minutes after the last refresh completes. |
| Newest | First date listed, then edition ID. Editing or relisting preserves the original date. |
| Most used | The last batched count of committed rounds using the exact edition under an active version 3 measurement grant. Saves, previews, abandoned drafts, changed prompts and send retries leave the count unchanged. Withdrawals remove the underlying contribution immediately and reduce the displayed total after compaction. |
| Favourites | A reversible bookmark independent of saving questions or rating. The favourites view rechecks the current listing and author. |

## Storage and read paths

The directory, round attribution, privacy exports and erasure read `template_interactions` by account and edition. [V91](workstation-postgres.md#template-interaction-reads) stores saves, favourites and ratings together. Each edition holds its ordered prompts in an array. A read-only view exposes zero-based positions for exports. A favourite alone never grants rating eligibility or measured use credit.

Flyway V38 extends the existing template and question tables. A self-referencing foreign key supports provenance. A partial unique index permits one unchanged online copy per owner and source. The membership table enforces three slots and a unique tag per edition. Lookup runs in either direction using the template-first primary key and the tag-first secondary index. Lists of eligible public editions use partial B-tree indexes on first listing date, author plus listing date, and use count. The partial GIN index covers the same title expression used in the search predicate. The existing case-insensitive username index resolves authors.

The search query selects at most 21 IDs and sort keys before loading card summaries. It returns 20 items and a continuation bound to the viewer, filters and sort. A unique edition ID breaks ties. Expanded questions are fetched separately through the authenticated detail route. Rank changes between pages can move items across a cursor. The client deduplicates and a fresh search starts from the current ordering.

Flyway V39 indexes normalized title keywords with GIN and exact, case-insensitive titles with a partial B-tree. Best match for a single ASCII word pages exact titles first, then other prefix matches, with an edition-ID cursor within each group. Multiword queries also rank phrase matches. For unscoped title searches in display order and multi-tag browsing, PostgreSQL checks up to 128 candidates first. If fewer than 21 match, the query orders the complete filtered set. This bounds the work spent scanning a display-order index for rare prefixes or tag intersections.

An author search resolves the visible account once. The first page reads cards and portfolio totals in one SQL statement, including totals when the filters yield no cards. Continuation pages skip the aggregate. When a user rates an edition or expands a card with stale statistics, the app reads the author totals through the stats endpoint and keeps the loaded pages.

A unique account and edition pair enforces each save, favourite and rating. Saves, ratings, favourites and measured round uses hold a shared edition lock through commit. A visibility change or deletion waits for these writes. Repeating the same rating skips the counter update. A copy locks the source before reading its questions and tags. When another phone saves the same online copy, its request key is recorded against that copy so a retry can recover it after the source is withdrawn.

Flyway V40 adds an edit revision to each edition. The mobile editor submits the revision it opened. A differing save against a stale revision returns `409 TEMPLATE_CHANGED`. The editor keeps the draft and can save it as a new edition with its immediate source. Repeating an edit whose content already matches succeeds. Ratings, favourites and measured uses leave the revision alone. A content or visibility change that omits its revision returns `428 TEMPLATE_REVISION_REQUIRED`. Older clients can read, create and replay an already applied edit. To change an existing edition, the user opens it in a client that sends its revision.

Flyway V41 preserves each edition’s existing totals as the starting balance. A receipt change and its signed counter adjustment commit together. The last five bits of the account UUID select one of 32 rows per edition. Measured uses select the row using the consent audience UUID. Two writers in different buckets can commit independently. Writers sharing a bucket serialize on that bucket. Public detail and each returned card sum at most 32 rows for ratings and favourites, and author totals include the rating adjustments for that author’s listed editions.

Each API instance waits one second after a productive batch and up to eight seconds when idle. A batch folds adjustments for up to 256 editions into their stored totals in one primary transaction and skips editions locked by other writers or another instance. Most used orders pages by the indexed `templates.use_count` column, and directory cards and detail use that same stored count. Counts can lag while batches catch up. The recovery script folds restored use contributions before committing. Top rated refreshes from the combined rating balances and stops returning an edition when its last rating is removed.

Directory writes hold a shared lock on the acting account through commit. Public interactions take a shared lock on the viewer–author relationship before checking current eligibility and locking the edition. A block takes that same relationship lock exclusively. Round publication includes the source author in its ordered relationship locks when it can credit an edition. Clearing use contributions, deleting editions and suspending authors acquire affected edition locks in UUID order before updating receipts or links.

The materialized ranking view has a unique edition index for concurrent refresh and a score-and-ID index for reads. API instances check a shared due time once a minute. One instance locks the due row, refreshes the view, and advances the due time by 15 minutes in the same transaction. Other instances skip the locked row. A failed refresh leaves the next attempt eligible. Authorization and post-write reads use the primary.

Flyway V67 indexes listed editions with a stored rating balance and buckets with positive pending rating counts. Top rated finds editions missing from the ranking view through those two sets, scores them with the current catalog mean, and merges them with the indexed ranking results before taking the page. Both queries apply the same filters and cursor.

## Verification and rollout

1. Apply the forward migration to a disposable prior schema and confirm a legacy shared token still works after sign-in, stays absent from discovery and preserves its question count. Also verify a fresh schema.
2. Run `./scripts/dev check`. The PostgreSQL integration suite exercises visibility transitions, title and tag matching, rating eligibility and replacement, saved-copy deduplication, source removal, blocking, send retries, grant withdrawal and committed use totals.
3. On both mobile platforms, follow a share link while signed out, sign in, save a copy, expand the questions, rate it, customize it and return to the round editor. Reopen the private phone copy after relaunch. Check account switching, large text and screen-reader actions.
4. For an expected catalog size, measure the authenticated API against disposable PostgreSQL. Exercise broad and selective title prefixes, two-tag intersections, author portfolios, all sort choices, and a continuation page. Use `EXPLAIN (ANALYZE, BUFFERS)` on representative queries with current statistics before adding another index.
5. Drain template traffic from earlier API instances before applying V41 on the primary. Resume traffic on the updated API after Flyway completes. A V40 API reads only the stored balances and accepts unversioned edits. Older handlers expose shared questions before sign-in and allow in-place edits to listed questions. Existing links remain link-only until their author lists them. Keep product measurement governed by the existing collection setting and grant. Restore use totals as described in the [analytics runbook](umami.md).
6. With a catalog without measured uses, verify that Discover shows zero-use counts. Switch among all sorts and apply a tag. Verify the three highlights and counts in server order with no medals for zero counts, including the compact rows below the podium. Check the sort choices with a title search, an author search and a saved default. Reset the filters and verify the query stays in place.
7. With a fresh account, verify **My templates** is empty. Save a template, find it by a word unique to a prompt and use it in a fresh draft. Repeat with edited questions and cancel replacement. Verify the edits survive. Switch accounts and check that the first account’s phone and private online copies are absent.

### Workstation measurement

The November 2026 rehearsal used 100,000 synthetic listings. Across two API instances, eight accounts made 320 rating changes to one edition. Both instances agreed on eight raters, 40 stars and eight favourites. Competing edits produced one success and one conflict. An unversioned edit returned 428.

[Original measurements and query plans](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/template-directory.md#workstation-measurement) cover older schemas. Measure the candidate on the expected catalog size before changing indexes or ranking behavior.
