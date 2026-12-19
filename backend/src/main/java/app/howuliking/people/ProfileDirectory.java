package app.howuliking.people;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import app.howuliking.DirectoryPage;
import app.howuliking.generated.model.FriendRequest;
import app.howuliking.generated.model.GroupSummary;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.PersonLookup;

@Repository
class ProfileDirectory {
    private static final String PROFILE_LOOKUP = """
            select a.id, a.username, a.display_name, coalesce(received.id, sent.id) as request_id,
                   case when f.user_id is not null then 'FRIENDS'
                        when received.id is not null then 'INCOMING'
                        when sent.id is not null then 'OUTGOING'
                        else 'NONE' end as relationship
            """;
    private static final String PROFILE_RELATIONSHIPS = """
            left join friendships f on f.user_id = viewer.id and f.friend_id = a.id
            left join friend_requests received on received.sender_id = a.id
                and received.recipient_id = viewer.id and received.status = 'PENDING'
            left join friend_requests sent on sent.sender_id = viewer.id
                and sent.recipient_id = a.id and sent.status = 'PENDING'
            """;
    private static final String VISIBLE_TO_VIEWER = """
            where a.id <> viewer.id and a.store_review_group is not distinct from viewer.store_review_group
              and not exists (select 1 from blocks b
                  where (b.blocker_id = viewer.id and b.blocked_id = a.id)
                     or (b.blocker_id = a.id and b.blocked_id = viewer.id))
            """;

    private static final String SEARCH_ORDER = """
            order by match_rank, lower(a.display_name), lower(a.username), a.id
            """;

    static final String FRIENDS = """
            select a.id, a.username, a.display_name, media.id as avatar_id, lower(coalesce(a.display_name, a.username)) page_key,
                m.user_id is not null as member
            from friendships f join accounts viewer on viewer.id = f.user_id
            join active_profiles a on a.id = f.friend_id
            left join friend_group_members m on m.group_id = :group and m.user_id = a.id
            left join media_assets media on media.id = a.avatar_id and moderation_asset_visible(media.id) and media.owner_id = a.id and media.kind = 'AVATAR' and media.ready
            where f.user_id = :owner and a.store_review_group is not distinct from viewer.store_review_group
                and (cast(:group as uuid) is null or exists (select 1 from friend_groups g where g.id = :group and g.owner_id = :owner))
                and (not :membersOnly or m.user_id is not null)
                and not exists (select 1 from blocks b where (b.blocker_id, b.blocked_id) in ((:owner, a.id), (a.id, :owner)))
                and (:q = '' or strpos(lower(concat_ws(' ', a.display_name, a.username)), lower(:q)) > 0)
            """;

    // Filter on request columns so both pending indexes are usable. Keep the scope check here:
    // comparing the two joined group columns regressed plans for recipients with long histories.
    static final String REQUESTS = "select " + RequestRows.COLUMNS_AND_JOINS + """
            where :owner in (r.sender_id, r.recipient_id) and r.status = 'PENDING'
                and same_account_group(s.id, t.id)
                and (cast(:requestId as uuid) is null or r.id = :requestId)
                and not exists (select 1 from blocks b where (b.blocker_id, b.blocked_id) in ((s.id,t.id),(t.id,s.id)))
                and (:q = '' or strpos(lower(case when s.id = :owner then concat_ws(' ',t.display_name,t.username)
                    else concat_ws(' ',s.display_name,s.username) end), lower(:q)) > 0)
            """;

    private final JdbcTemplate jdbc;

    private final PeopleMapper mapper;

    ProfileDirectory(JdbcTemplate jdbc, PeopleMapper mapper) {
        this.mapper = mapper;
        this.jdbc = jdbc;
    }

    DirectoryPage<Person> friendsPage(UUID owner, String q, String cursor, UUID groupId, boolean membersOnly) {
        var params = new HashMap<String, Object>(Map.of("owner", owner, "q", DirectoryPage.search(q), "membersOnly", membersOnly));
        params.put("group", groupId);
        return DirectoryPage.read(jdbc, FRIENDS, params, cursor, false, (row, index) ->
                new Person(row.getObject("id", UUID.class), row.getString("display_name"), row.getString("username"))
                    .avatarId(row.getObject("avatar_id", UUID.class)).groupMember(row.getBoolean("member")));
    }

    DirectoryPage<FriendRequest> requestsPage(UUID owner, String q, String cursor, UUID requestId) {
        var params = new HashMap<String, Object>(Map.of("owner", owner, "q", DirectoryPage.search(q)));
        params.put("requestId", requestId);
        return DirectoryPage.read(jdbc, REQUESTS, params, cursor, true,
                (rs, n) -> mapper.friendRequest(RequestRows.request(rs, RequestState.PENDING)));
    }

    DirectoryPage<Person> blocksPage(UUID owner, String q, String cursor) {
        return DirectoryPage.read(jdbc, """
                select a.id, a.display_name, a.username, b.created_at page_key
                from blocks b join accounts viewer on viewer.id=b.blocker_id
                join active_profiles a on a.id=b.blocked_id
                where b.blocker_id=:owner and a.store_review_group is not distinct from viewer.store_review_group
                    and (:q = '' or strpos(lower(concat_ws(' ', a.display_name, a.username)), lower(:q)) > 0)
                """, Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, true,
                (rs, n) -> new Person(rs.getObject("id", UUID.class), rs.getString("display_name"), rs.getString("username")));
    }

    private static final String GROUPS = "select g.id, g.name, lower(g.name) page_key, (select count(*) "
            + FriendGroups.VISIBLE_MEMBERS + ") member_count from friend_groups g join accounts viewer on viewer.id=g.owner_id ";

    private static GroupSummary summary(ResultSet row, int index) throws SQLException {
        return new GroupSummary(row.getObject("id", UUID.class), row.getString("name"), row.getInt("member_count"));
    }

    DirectoryPage<GroupSummary> groupsPage(UUID owner, String q, String cursor) {
        return DirectoryPage.read(jdbc, GROUPS + "where g.owner_id=:owner and (:q = '' or strpos(lower(g.name), lower(:q)) > 0)",
                Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, false, ProfileDirectory::summary);
    }

    GroupSummary groupSummary(UUID owner, UUID group) {
        return jdbc.query(GROUPS + "where g.owner_id=? and g.id=?", ProfileDirectory::summary, owner, group)
                .stream().findFirst().orElse(null);
    }

    Optional<PersonLookup> lookup(UUID viewer, String username) {
        if (username == null || username.isBlank()) return Optional.empty();
        return jdbc.query(PROFILE_LOOKUP + " from active_profiles a join accounts viewer on viewer.id=? "
                + PROFILE_RELATIONSHIPS + VISIBLE_TO_VIEWER + " and lower(a.username) = lower(?)",
                ProfileDirectory::lookupRow, viewer, username.trim()).stream().findFirst();
    }

    List<PersonLookup> search(UUID viewer, String query) {
        String term = DirectoryPage.search(query).replaceFirst("^@", "").strip();
        if (term.codePointCount(0, term.length()) < 3) return List.of();
        // A full page from the ranked sample is final. Search past it only when more visible profiles may exist.
        return jdbc.query("""
            with search_term as (select lower(?) as term),
            viewer as (select id, store_review_group from accounts where id=?),
            search as (
                select term, '%' || replace(replace(replace(term, '!', '!!'), '%', '!%'), '_', '!_') || '%' as pattern
                from search_term
            ),
            matching_profiles as not materialized (
                select a.id, a.username, a.display_name, a.store_review_group,
                       case when lower(a.username) = search.term then 0
                            when starts_with(lower(a.username), search.term) then 1
                            when starts_with(lower(a.display_name), search.term) then 2
                            else 3 end as match_rank
                from active_profiles a cross join search
                where lower(a.username) like search.pattern escape '!'
                   or lower(a.display_name) like search.pattern escape '!'
            ), sample as materialized (
                select a.* from matching_profiles a
            """ + SEARCH_ORDER + """
                limit 64
            ), visible_sample as materialized (
                select a.* from sample a cross join viewer
            """ + VISIBLE_TO_VIEWER + SEARCH_ORDER + """
                limit 20
            ), full_search as materialized (
                select (select count(*) from sample) = 64
                   and (select count(*) from visible_sample) < 20 as needed
            ), fallback as (
                select a.* from matching_profiles a cross join viewer
                where (select needed from full_search) and a.id <> viewer.id
                    and a.store_review_group is not distinct from viewer.store_review_group
                    and not exists (
                        select from (
                            select b.blocked_id as id from blocks b where b.blocker_id = viewer.id
                            union all
                            select b.blocker_id as id from blocks b where b.blocked_id = viewer.id
                        ) blocked where blocked.id = a.id
                    )
            """ + SEARCH_ORDER + """
                limit 20
            ), matches as (
                select * from visible_sample where not (select needed from full_search)
                union all
                select * from fallback
            )
            """ + PROFILE_LOOKUP + " from matches a cross join viewer " + PROFILE_RELATIONSHIPS + SEARCH_ORDER,
                ProfileDirectory::lookupRow, term, viewer);
    }

    private static PersonLookup lookupRow(ResultSet rs, int index) throws SQLException {
        return new PersonLookup(rs.getObject("id", UUID.class), rs.getString("display_name"),
                rs.getString("username"), PersonLookup.RelationshipEnum.fromValue(rs.getString("relationship")))
                .pendingRequestId(rs.getObject("request_id", UUID.class));
    }
}
