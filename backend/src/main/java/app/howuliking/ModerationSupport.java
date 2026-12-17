package app.howuliking;

import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.DataExportStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.stereotype.Service;

@Service
class ModerationSupport {
    private final ModerationAccess access;
    private final DataExports exports;
    private final AccountDeletionService deletions;

    ModerationSupport(ModerationAccess access,
            DataExports exports,
            AccountDeletionService deletions) {
        this.access = access;
        this.exports = exports;
        this.deletions = deletions;
    }

    @Transactional
    List<DataExportStatus> referrals() {
        access.lockActiveModerator(access.requireModerator(true));
        return exports.supportReferrals();
    }

    @Transactional
    DataExports.ConsolePage exportActivity(DataExports.ConsoleFilter filter, UUID reference, PageAnchor anchor) {
        access.requirePrivacyConsoleOperator();
        return exports.consolePage(filter, reference, anchor);
    }

    @Transactional
    void allowDataExportRetry(UUID id) {
        UUID reviewer = access.requireModerator(true);
        access.lockActiveModerator(reviewer);
        exports.allowRetry(id, reviewer);
    }

    @Transactional
    void deleteVerifiedAccount(UUID id) {
        UUID moderator = access.requireModerator(true);
        deletions.lockDeletion();
        access.lockActiveModerator(moderator);
        deletions.scheduleVerifiedDeletion(id, moderator);
    }
}
