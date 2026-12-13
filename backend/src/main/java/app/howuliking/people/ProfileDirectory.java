package app.howuliking.people;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import app.howuliking.DirectoryPage;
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
            where a.id <> viewer.id and same_account_group(viewer.id, a.id)
              and not exists (select 1 from blocks b
                  where (b.blocker_id = viewer.id and b.blocked_id = a.id)
                     or (b.blocker_id = a.id and b.blocked_id = viewer.id))
            """;

    private static final String SEARCH_ORDER = """
            order by match_rank, lower(a.display_name), lower(a.username), a.id
            """;

    private final JdbcTemplate jdbc;

    ProfileDirectory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Optional<PersonLookup> lookup(UUID viewer, String username) {
        if (username == null || username.isBlank()) return Optional.empty();
        return jdbc.query(PROFILE_LOOKUP + " from active_profiles a cross join (select ?::uuid as id) viewer "
                + PROFILE_RELATIONSHIPS + VISIBLE_TO_VIEWER + " and lower(a.username) = lower(?)",
                ProfileDirectory::lookupRow, viewer, username.trim()).stream().findFirst();
    }

    List<PersonLookup> search(UUID viewer, String query) {
        String term = DirectoryPage.search(query).replaceFirst("^@", "").strip();
        if (term.codePointCount(0, term.length()) < 3) return List.of();
        // A full page from the ranked sample is final. Search past it only when more visible profiles may exist.
        return jdbc.query("""
            with search_term as (select lower(?) as term),
            viewer as not materialized (select ?::uuid as id),
            search as (
                select term, '%' || replace(replace(replace(term, '!', '!!'), '%', '!%'), '_', '!_') || '%' as pattern
                from search_term
            ),
            matching_profiles as not materialized (
                select a.id, a.username, a.display_name,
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
                where (select needed from full_search) and a.id <> viewer.id and same_account_group(viewer.id, a.id)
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
