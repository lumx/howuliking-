package app.howuliking.activity;

import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.RequestFailures;
import app.howuliking.CurrentAccount;
import app.howuliking.DirectoryPage;
import app.howuliking.PageAnchor;
import app.howuliking.PageSizes;
import app.howuliking.generated.model.ActivityFeedView;
import app.howuliking.generated.model.ActivityPage;
import app.howuliking.generated.model.RoundStatusFilter;
import app.howuliking.generated.model.VotingSort;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class ActivityFeed {
    private final JdbcClient jdbc;
    private final ActivityAccess access;

    ActivityFeed(JdbcClient jdbc, ActivityAccess access) {
        this.jdbc = jdbc;
        this.access = access;
    }

    ActivityPage page(ActivityFeedView view, String cursor, String q, RoundStatusFilter status,
            VotingSort votingSort, ActivityFilters filters) {
        UUID owner = CurrentAccount.id();
        VotingSort sort = view == ActivityFeedView.ACTIVE_VOTING ? (votingSort == null ? VotingSort.NEWEST : votingSort) : null;
        PageAnchor anchor;
        boolean closed = false;
        try {
            if (cursor != null && sort == VotingSort.DEADLINE) {
                if (cursor.startsWith("closed~")) {
                    closed = true;
                    cursor = cursor.substring("closed~".length());
                } else if (cursor.startsWith("open~")) {
                    cursor = cursor.substring("open~".length());
                } else {
                    throw new IllegalArgumentException("Invalid deadline cursor");
                }
            }
            anchor = cursor == null ? null : PageAnchor.parse(cursor);
        } catch (DateTimeException | IllegalArgumentException invalid) {
            access.activeUser();
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the activity feed.");
        }
        if (sort != null) {
            return votingInvitations(owner, status == null ? RoundStatusFilter.OPEN : status, sort, anchor, closed, q);
        }
        return view == ActivityFeedView.SUBMITTED_VOTES
                ? submittedVotes(owner, anchor, q) : feedPage(owner, view, anchor, q, filters);
    }

    private ActivityPage votingInvitations(UUID owner, RoundStatusFilter status, VotingSort sort, PageAnchor anchor,
            boolean closed, String q) {
        boolean deadline = sort == VotingSort.DEADLINE;
        String direction = sort == VotingSort.NEWEST ? "desc" : "asc";
        String comparison = sort == VotingSort.NEWEST ? "<" : ">";
        return jdbc.sql("""
                with feed as (
                    select a.*, r.closes_at as round_closes_at,
                        (:deadline and not a.pending) as closed,
                        case when :deadline then r.closes_at else a.created_at end as sort_at
                    from visible_activity a join rounds r on r.id = a.entity_id
                    where a.user_id = :owner and a.kind = 'ROUND_INVITE' and a.submitted_at is null
                        and (:allStates or a.pending = :open)
                        and (:q = '' or strpos(lower(concat_ws(' ', a.label, a.round_host_name, 'Round invite')),
                            lower(:q)) > 0)
                ), page as (
                    select * from feed
                    where cast(:time as timestamptz) is null or (closed, sort_at, id) %1$s (:closed, :time, :id)
                    order by closed, sort_at %2$s, id %2$s
                    limit :limit
                )
                select page.*, (select count(*)::integer from round_questions q
                    where q.round_id = page.entity_id) as round_question_count
                from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.closed, page.sort_at %2$s, page.id %2$s
                """.formatted(comparison, direction)).param("owner", owner).param("q", DirectoryPage.search(q))
                .param("deadline", deadline).param("closed", closed).param("allStates", status == RoundStatusFilter.ALL)
                .param("open", status == RoundStatusFilter.OPEN)
                .param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.ACTIVITY + 1).query(deadline ? ActivityRows.DEADLINE : ActivityRows.INVITATIONS);
    }

    private ActivityPage feedPage(UUID owner, ActivityFeedView view, PageAnchor anchor, String q,
            ActivityFilters filters) {
        String term = DirectoryPage.search(q);
        boolean probe = view == ActivityFeedView.NOTIFICATIONS && term.isEmpty();
        String boundary = anchor == null ? "" : "and (created_at, id) < (:time, :id)";
        String page = probe ? notificationPage(boundary) : """
                page as (
                    select * from feed
                    order by sort_at desc, id desc limit :limit
                )
                """;
        var query = jdbc.sql("""
                with feed as not materialized (
                    select id, kind, entity_id, created_at, label, pending, round_asset_id, round_host_name,
                        submitted_at, read_at, created_at as sort_at
                    from visible_activity where user_id = :owner
                """ + boundary + "\n" + ActivityFilters.INCLUDED_KINDS + """
                        and (:q = '' or strpos(lower(concat_ws(' ', label, round_host_name,
                            case kind when 'ROUND_INVITE' then 'Round invite'
                            when 'ROUND_CLOSED' then 'Voting ended' when 'FIRST_BALLOT' then 'Your round has its first vote'
                            when 'ALL_VOTES_IN' then 'All votes in'
                            when 'ROUND_SENT' then 'Round sent' when 'ROUND_REMINDER' then 'Reminder to vote'
                            when 'FRIEND_REQUEST' then 'Friend request' when 'FRIEND_ACCEPTED' then 'Friend request accepted'
                            when 'ROUND_APPROVED' then 'Round approved'
                            when 'MODERATION_DECISION' then 'Content removed'
                            when 'MODERATION_APPEAL_RESULT' then 'Moderation appeal reviewed'
                            when 'DATA_EXPORT_READY' then 'Your data download is ready' end)),
                            lower(:q)) > 0)
                        and (:allStates or pending = :pending)
                ),
                """ + page + """
                select page.*
                from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.sort_at desc, page.id desc
                """).param("q", term).param("owner", owner).param("pending", view != ActivityFeedView.HISTORY)
                .param("allStates", view == ActivityFeedView.NOTIFICATIONS);
        if (anchor != null) query.param("time", anchor.time()).param("id", anchor.id());
        if (probe) query.param("sample", 2 * (PageSizes.ACTIVITY + 1));
        return filters.bind(query).param("limit", PageSizes.ACTIVITY + 1).query(ActivityRows.FEED);
    }

    // Keep visibility checks on the primary in the same statement. OFFSET 0 keeps
    // the lateral lookup per candidate instead of joining the entire inbox.
    // If too many candidates are hidden, run the full query at the same cursor.
    private static String notificationPage(String boundary) {
        return """
                candidates as materialized (
                    select id, created_at from activity_items where user_id = :owner %s
                    order by created_at desc, id desc limit :sample
                ), quick as materialized (
                    select v.* from candidates c
                    cross join lateral (select * from feed where id = c.id offset 0) v
                    order by c.created_at desc, c.id desc limit :limit
                ), enough as materialized (
                    select (select count(*) from candidates) < :sample or (select count(*) from quick) = :limit as ok
                ), page as (
                    select * from quick where (select ok from enough)
                    union all
                    (select * from feed where not (select ok from enough)
                     order by sort_at desc, id desc limit :limit)
                )
                """.formatted(boundary);
    }

    private ActivityPage submittedVotes(UUID owner, PageAnchor anchor, String q) {
        String boundary = anchor == null ? "" : """
                and b.submitted_at <= :time and (b.submitted_at, a.id) < (:time, :id)
                """;
        var query = jdbc.sql("""
                with page as (
                    select a.id, a.kind, a.entity_id, a.created_at, a.label, false as pending,
                        a.round_asset_id, a.round_host_name, b.submitted_at, a.read_at
                    from ballots b
                    join visible_activity a on a.user_id = b.voter_id and a.kind = 'ROUND_INVITE'
                        and a.entity_id = b.round_id
                    where b.voter_id = :owner
                        and (:q = '' or strpos(lower(concat_ws(' ', a.label, a.round_host_name, 'Round invite')),
                            lower(:q)) > 0)
                        %s
                    order by b.submitted_at desc, a.id desc
                    limit :limit
                )
                select page.* from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.submitted_at desc, page.id desc
                """.formatted(boundary)).param("owner", owner).param("q", DirectoryPage.search(q))
                .param("limit", PageSizes.ACTIVITY + 1);
        if (anchor != null) query.param("time", anchor.time()).param("id", anchor.id());
        return query.query(ActivityRows.SUBMITTED);
    }

    @Transactional
    public ActivityPage openInbox(ActivityFilters filters) {
        UUID owner = access.lockActiveUser();
        // Both candidate scans use the unread predicate. The write sees one statement snapshot.
        var markQuery = jdbc.sql("""
                with opening as (select statement_timestamp() as read_at),
                marked as (
                    update activity_items a set read_at = opening.read_at
                    from opening
                    where a.user_id = :owner and a.read_at is null
                """ + ActivityFilters.INCLUDED_KINDS + """
                        and a.id in (select v.id from visible_activity v where v.user_id = :owner and v.read_at is null)
                )
                select read_at from opening
                """).param("owner", owner);
        var markedAt = filters.bind(markQuery).query(OffsetDateTime.class).single();
        return feedPage(owner, ActivityFeedView.NOTIFICATIONS, null, null, filters)
                .markedReadAt(markedAt.toString());
    }

    long unreadCount(ActivityFilters filters) {
        return filters.bind(jdbc.sql("""
                select (select count(*) from visible_activity where user_id = :owner and read_at is null
                """ + ActivityFilters.INCLUDED_KINDS + """
                ) from accounts where id = :owner and deleted_at is null and suspended_at is null
                """).param("owner", CurrentAccount.id()))
                .query(Long.class).optional().orElseThrow(RequestFailures::profileRequired);
    }

    @Transactional
    public void markRead(UUID id) {
        jdbc.sql("""
                update activity_items a set read_at = clock_timestamp()
                where a.id = :id and a.user_id = :owner and a.read_at is null
                    and exists (select 1 from visible_activity v where v.id = a.id and v.user_id = :owner)
                """).param("id", id).param("owner", access.lockActiveUser()).update();
    }
}
