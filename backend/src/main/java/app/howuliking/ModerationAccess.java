package app.howuliking;

import java.util.Arrays;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import app.howuliking.accounts.AccountService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.stereotype.Service;

@Service
class ModerationAccess {
    private final JdbcClient jdbc;
    private final AccountService accounts;
    private final Set<UUID> moderators;
    private final boolean repeatedReportsOnly;
    private final boolean singleOwner;
    private final boolean publicAdmission;
    @Value("${rating.moderation.async:false}")
    private boolean async;

    ModerationAccess(JdbcClient jdbc, AccountService accounts,
            @Value("${rating.moderation.single-owner:false}") boolean singleOwner,
            @Value("${rating.moderator-ids}") String moderators,
            @Value("${rating.public-admission:false}") boolean publicAdmission,
            @Value("${rating.moderation.web.enabled:false}") boolean webEnabled,
            @Value("${rating.repeated-reports-only:${rating.moderation-shadow.enabled}}") boolean repeatedReportsOnly) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.singleOwner = singleOwner;
        this.publicAdmission = publicAdmission;
        this.repeatedReportsOnly = repeatedReportsOnly;
        this.moderators = Arrays.stream(moderators.split(",")).map(String::strip).filter(id -> !id.isEmpty())
                .map(UUID::fromString).collect(Collectors.toUnmodifiableSet());
        if (publicAdmission && (!webEnabled || singleOwner || repeatedReportsOnly || this.moderators.isEmpty())) {
            throw new IllegalArgumentException("Public admission requires Cloudflare Access and allowlisted reviewers for individual reports.");
        }
        if (singleOwner && this.moderators.size() > 1) {
            throw new IllegalArgumentException("Private beta permits one moderator account.");
        }
    }

    Set<UUID> moderators() { return moderators; }
    boolean publicAdmission() { return publicAdmission; }
    boolean singleOwner() { return singleOwner; }
    boolean repeatedReportsOnly() { return repeatedReportsOnly; }
    boolean async() { return async; }

    @Transactional
    UUID requirePrivacyConsoleOperator() {
        UUID operator = browserReviewer();
        if (operator == null) throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        lockActiveModerator(requireModerator());
        return operator;
    }

    UUID requireFlagOwner() {
        UUID owner = requireModerator();
        if (!singleOwner) throw new ApiFailure(HttpStatus.FORBIDDEN, "OWNER_REQUIRED", "Private beta owner access required.");
        lockActiveModerator(owner);
        return owner;
    }

    void requireMfaReviewer() {
        requireModerator(true);
    }

    UUID lockReviewer() {
        UUID reviewer = requireModerator();
        lockActiveModerator(reviewer);
        return reviewer;
    }

    UUID requireModerator() {
        return requireModerator(false);
    }

    UUID requireModerator(boolean requireMfa) {
        UUID browserReviewer = browserReviewer();
        if (browserReviewer != null) {
            if ((publicAdmission || (singleOwner && !requireMfa)) && moderators.contains(browserReviewer)) return browserReviewer;
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        }
        if (publicAdmission) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Use the protected reviewer site.");
        }
        UUID account = CurrentAccount.id();
        if (!moderators.contains(account)) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        }
        String assurance = CurrentAccount.jwt().getClaimAsString("aal");
        if (!"aal2".equals(assurance) && !(singleOwner && !requireMfa && "aal1".equals(assurance))) {
            if ("aal1".equals(assurance)) throw new ApiFailure(HttpStatus.FORBIDDEN,
                    "MODERATOR_MFA_REQUIRED", "Sign in with an authenticator.");
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "A verified sign-in is required.");
        }
        return account;
    }

    void lockActiveModerator(UUID moderator) {
        if (browserReviewer() == null) accounts.ensureCurrentAccount();
        // A deletion or suspension can commit after the request filter authorized the operator.
        jdbc.sql("""
                select id from accounts where id = :id and deleted_at is null and suspended_at is null
                for share
                """).param("id", moderator).query(UUID.class).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED",
                        "This account is unavailable."));
    }

    private static UUID browserReviewer() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        return authentication != null && authentication.getPrincipal() instanceof ModerationWebAccess.Reviewer reviewer
                ? reviewer.id() : null;
    }
}
