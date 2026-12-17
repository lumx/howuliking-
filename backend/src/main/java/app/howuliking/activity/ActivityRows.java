package app.howuliking.activity;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.UUID;

import app.howuliking.RequestFailures;
import app.howuliking.PageAnchor;
import app.howuliking.PageSizes;
import app.howuliking.generated.model.ActivityItem;
import app.howuliking.generated.model.ActivityItem.KindEnum;
import app.howuliking.generated.model.ActivityPage;

import org.springframework.jdbc.core.ResultSetExtractor;

/** Each query selects its cursor key and the additional fields available to the caller. */
enum ActivityRows implements ResultSetExtractor<ActivityPage> {
    FEED, INVITATIONS, DEADLINE, SUBMITTED;

    @Override
    public ActivityPage extractData(ResultSet result) throws SQLException {
        if (!result.next()) throw RequestFailures.profileRequired();
        var items = new ArrayList<ActivityItem>();
        // The left join supplies an empty row for an existing account with no visible items.
        if (result.getObject("id") != null) {
            do {
                var item = item(result);
                if (this == INVITATIONS || this == DEADLINE) {
                    item.roundQuestionCount(result.getObject("round_question_count", Integer.class))
                            .roundClosesAt(result.getObject("round_closes_at", OffsetDateTime.class));
                }
                items.add(item);
            } while (result.next());
        }

        if (items.size() <= PageSizes.ACTIVITY) {
            return new ActivityPage(items);
        }
        var last = items.get(PageSizes.ACTIVITY - 1);
        var sortAt = switch (this) {
            case FEED, INVITATIONS -> last.getCreatedAt();
            case SUBMITTED -> last.getSubmittedAt();
            case DEADLINE -> last.getRoundClosesAt();
        };
        String prefix = this == DEADLINE ? (last.getPending() ? "open~" : "closed~") : "";
        return new ActivityPage(items.subList(0, PageSizes.ACTIVITY))
                .nextCursor(prefix + new PageAnchor(sortAt, last.getId()).encode());
    }

    static ActivityItem item(ResultSet result) throws SQLException {
        var readAt = result.getObject("read_at", OffsetDateTime.class);
        return new ActivityItem(result.getObject("id", UUID.class),
                KindEnum.valueOf(result.getString("kind")), result.getObject("entity_id", UUID.class),
                result.getObject("created_at", OffsetDateTime.class), result.getBoolean("pending"))
                .label(result.getString("label"))
                .roundAssetId(result.getObject("round_asset_id", UUID.class))
                .roundHostName(result.getString("round_host_name"))
                .submittedAt(result.getObject("submitted_at", OffsetDateTime.class))
                .unread(readAt == null).readAt(readAt == null ? null : readAt.toString());
    }
}
