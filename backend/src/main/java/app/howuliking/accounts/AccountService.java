package app.howuliking.accounts;

import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.StoreReview;
import app.howuliking.media.ReviewEvents;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.EmptyResultDataAccessException;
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

    public UUID accountId(Jwt token) {
        UUID accountId = subjectId(token);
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

    private static UUID subjectId(Jwt token) {
        String subject = token.getSubject();
        if (subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("Token subject is required");
        }
        try {
            return UUID.fromString(subject);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Token subject must be a UUID", e);
        }
    }

    private static String initialName(Jwt token) {
        String name = token.getClaimAsString("name");
        if (name == null || name.isBlank()) {
            name = token.getClaimAsString("user_name");
        }
        return name == null ? "" : name.substring(0, Math.min(name.length(), 80));
    }

    public AccountProfile profile(UUID id) {
        try {
            return jdbc.queryForObject("""
            select id, username, display_name, case when moderation_asset_visible(avatar_id) then avatar_id end as avatar_id, accepted_terms_version
            from active_profiles where id = ?
            """, (rs, n) -> new AccountProfile(
                rs.getObject("id", UUID.class), rs.getString("username"), rs.getString("display_name"),
                rs.getObject("avatar_id", UUID.class),
                rs.getInt("accepted_terms_version")), id);
        } catch (EmptyResultDataAccessException e) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
        }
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

    public UUID requireTerms(UUID id) {
        Boolean accepted = jdbc.queryForObject("""
            select exists (select from accounts
                where id = ? and deleted_at is null and suspended_at is null and accepted_terms_version = ?)
            """, Boolean.class, id, TERMS_VERSION);
        if (!Boolean.TRUE.equals(accepted)) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "TERMS_REQUIRED", "Accept the Terms of Use in Settings and privacy to continue.");
        }
        return id;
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
        return profile(id);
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
