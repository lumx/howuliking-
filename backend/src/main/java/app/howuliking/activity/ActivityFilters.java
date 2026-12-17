package app.howuliking.activity;

import app.howuliking.generated.model.ActivityFeedView;
import org.springframework.jdbc.core.simple.JdbcClient;

record ActivityFilters(boolean allVotesIn, boolean roundDelivery, boolean dataExports,
        boolean moderation, boolean approvals) {
    static final String INCLUDED_KINDS = """
            and (:includeAllVotesIn or kind <> 'ALL_VOTES_IN')
            and (:includeRoundDelivery or kind not in ('ROUND_SENT', 'ROUND_REMINDER'))
            and (:includeApprovals or kind <> 'ROUND_APPROVED')
            and (:includeModeration or kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT'))
            and (:includeDataExports or kind <> 'DATA_EXPORT_READY')
            """;

    static ActivityFilters forFeed(ActivityFeedView view, Boolean allVotesIn, Boolean roundDelivery,
            Boolean dataExports, Boolean moderation, Boolean approvals) {
        boolean notifications = view == ActivityFeedView.NOTIFICATIONS;
        return new ActivityFilters(Boolean.TRUE.equals(allVotesIn), Boolean.TRUE.equals(roundDelivery),
                notifications && Boolean.TRUE.equals(dataExports), notifications && Boolean.TRUE.equals(moderation),
                notifications && Boolean.TRUE.equals(approvals));
    }

    JdbcClient.StatementSpec bind(JdbcClient.StatementSpec query) {
        return query.param("includeAllVotesIn", allVotesIn).param("includeRoundDelivery", roundDelivery)
                .param("includeDataExports", dataExports).param("includeModeration", moderation)
                .param("includeApprovals", approvals);
    }
}
