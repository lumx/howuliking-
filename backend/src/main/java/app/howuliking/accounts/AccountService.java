package app.howuliking.accounts;

import java.util.Optional;
import java.util.UUID;

import app.howuliking.RequestFailures;
import app.howuliking.ApiFailure;
import app.howuliking.CurrentAccount;
import app.howuliking.StoreReview;
import app.howuliking.media.ReviewEvents;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountService {
    public static final int TERMS_VERSION = 2;
    private final JdbcTemplate jdbc;

    private final ReviewEvents reviews;
    @Value("${rating.moderation.pre-publish:false}")
    private boolean prePublish;

    public AccountService(JdbcTemplate jdbc, ReviewEvents reviews) {
        this.reviews = reviews;
        this.jdbc = jdbc;
    }

    public UUID ensureCurrentAccount() {
        Jwt token = CurrentAccount.jwt();
        UUID accountId = CurrentAccount.id();
        String subject = token.getSubject();
        // Kratos owns email addresses. Requests look up the stable subject and initialize it once.
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from accounts where auth_subject = ?)", Boolean.class, subject))) {
            jdbc.update("""
                    insert into accounts(id, auth_subject, display_name, store_review_group) values (?, ?, coalesce(?, ''), ?)
                    on conflict do nothing
                    """, accountId, subject, initialName(token), StoreReview.group(token));
        }
        return accountId;
    }

    private static String initialName(Jwt token) {
        String name = token.getClaimAsString("name");
        if (name == null || name.isBlank()) {
            name = token.getClaimAsString("user_name");
        }
        return name == null ? "" : name.substring(0, Math.min(name.length(), 80));
    }

    public AccountProfile currentProfile() {
        return profile(CurrentAccount.id()).orElseThrow(() -> {
            // First contact still creates the account before the client starts onboarding.
            ensureCurrentAccount();
            return RequestFailures.profileRequired();
        });
    }

    private Optional<AccountProfile> profile(UUID id) {
        return jdbc.query("""
                select id, username, display_name, case when moderation_asset_visible(avatar_id) then avatar_id end as avatar_id,
                    accepted_terms_version
                from active_profiles where id = ?
                """, (rs, n) -> new AccountProfile(
                    rs.getObject("id", UUID.class), rs.getString("username"), rs.getString("display_name"),
                    rs.getObject("avatar_id", UUID.class), rs.getInt("accepted_terms_version")), id).stream().findFirst();
    }

    public void acceptTerms(UUID id, int version) {
        if (version != TERMS_VERSION) {
            throw new ApiFailure(HttpStatus.CONFLICT, "TERMS_VERSION_CHANGED", "Open the latest app to accept the current Terms of Use.");
        }
        jdbc.update("""
            update accounts set accepted_terms_version = ?, accepted_terms_at = now()
            where id = ? and deleted_at is null and suspended_at is null and accepted_terms_version <> ?
            """, version, id, version);
    }

    public UUID requireCurrentTerms() {
        return requireTerms(CurrentAccount.id());
    }

    public UUID requireTerms(UUID id) {
        int version = jdbc.queryForList("""
                select accepted_terms_version from accounts
                where id = ? and deleted_at is null and suspended_at is null
                """, Integer.class, id).stream().findFirst().orElse(0);
        requireTermsVersion(version);
        return id;
    }

    public static void requireTermsVersion(int version) {
        if (version != TERMS_VERSION) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "TERMS_REQUIRED", "Accept the Terms of Use in Settings and privacy to continue.");
        }
    }

    @Transactional
    public AccountProfile update(UUID id, UpdateProfileRequest request) {
        requireTerms(id);
        if (request == null) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "PROFILE_REQUIRED", "Enter your profile details.");
        }
        if (request.username() != null && !request.username().matches("[A-Za-z0-9_]{3,24}")) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_USERNAME", "Use 3 to 24 letters, numbers, or underscores.");
        }
        if (request.displayName() != null && request.displayName().isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "DISPLAY_NAME_REQUIRED", "Enter a display name.");
        }
        if (request.avatarId() != null && !ownsAvatar(id, request.avatarId())) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PHOTO_NOT_FOUND", "This photo is unavailable.");
        }
        try {
            jdbc.update("""
                update accounts set username = coalesce(?, username),
                    display_name = coalesce(?, display_name),
                    avatar_id = case when ? then ? else avatar_id end, updated_at = now()
                where id = ? and deleted_at is null and suspended_at is null
                """, request.username(), request.displayName(), request.avatarSpecified(), request.avatarId(), id);
        } catch (DuplicateKeyException e) {
            throw new ApiFailure(HttpStatus.CONFLICT, "USERNAME_TAKEN", "That username is already taken.");
        }
        if (request.avatarId() != null) reviews.enqueue("AVATAR", request.avatarId(), 1, id);
        return profile(id).orElseThrow(RequestFailures::profileRequired);
    }

    private boolean ownsAvatar(UUID account, UUID avatar) {
        return !jdbc.queryForList("""
            select id from accounts where id = ? and deleted_at is null and suspended_at is null for update
            """, UUID.class, account).isEmpty() && !jdbc.queryForList("""
            select m.id from media_assets m join accounts a on a.id = m.owner_id
            where m.id = ? and m.owner_id = ? and m.ready
                and (not ? or (not m.moderation_flagged and m.moderation_result @> '{"version":2,"mode":"pre_publish"}'::jsonb))
                and moderation_asset_visible(m.id) and (m.kind = 'AVATAR' or (m.kind = 'LEGACY' and a.avatar_id = m.id))
            for update of m
            """, UUID.class, avatar, account, prePublish).isEmpty();
    }
}
