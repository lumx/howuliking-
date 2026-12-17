package app.howuliking.people;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.UUID;

final class RequestRows {
    private RequestRows() {}

    static final String COLUMNS_AND_JOINS = """
            r.id, r.created_at page_key,
              s.id sender_id, s.username sender_username, s.display_name sender_name,
              t.id recipient_id, t.username recipient_username, t.display_name recipient_name
            from friend_requests r
              join active_profiles s on s.id = r.sender_id
              join active_profiles t on t.id = r.recipient_id
            """;

    static FriendRequestView request(ResultSet rs, RequestState state) throws SQLException {
        return new FriendRequestView(
                rs.getObject("id", UUID.class),
                new PersonView(rs.getObject("sender_id", UUID.class), rs.getString("sender_username"),
                    rs.getString("sender_name")),
                new PersonView(rs.getObject("recipient_id", UUID.class), rs.getString("recipient_username"),
                    rs.getString("recipient_name")),
                state, rs.getObject("page_key", OffsetDateTime.class));
    }
}
