package app.howuliking.accounts;

import java.util.UUID;

import app.howuliking.ApiFailure;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountService {
    public static final int TERMS_VERSION = 1;
    private final JdbcTemplate jdbc;

    public AccountService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public UUID ensureAccount(Jwt token) {
        String subject = token.getSubject();
        if (subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("Token subject is required");
        }
        UUID accountId;
        try {
            accountId = UUID.fromString(subject);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Token subject must be a UUID", e);
        }
        String email = token.getClaimAsString("email");
        jdbc.update("""
            insert into accounts(id, auth_subject, email, display_name)
            values (?, ?, ?, coalesce(?, ''))
            on conflict (auth_subject) do update
                set email = excluded.email, updated_at = now()
                where accounts.deleted_at is null and excluded.email is not null
                    and accounts.email is distinct from excluded.email
            """, accountId, subject, email, initialName(token));
        return accountId;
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
            select id, email, username, display_name, avatar_id, created_at, accepted_terms_version
            from accounts
            where id = ? and deleted_at is null
              and nullif(trim(username), '') is not null
              and nullif(trim(display_name), '') is not null
            """, (rs, n) -> new AccountProfile(
                rs.getObject("id", UUID.class), rs.getString("email"),
                rs.getString("username"), rs.getString("display_name"),
                rs.getObject("avatar_id", UUID.class), rs.getObject("created_at", java.time.OffsetDateTime.class),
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
        return profile(id);
    }

    private boolean ownsAvatar(UUID account, UUID avatar) {
        return !jdbc.queryForList("""
            select id from accounts where id = ? and deleted_at is null and suspended_at is null for update
            """, UUID.class, account).isEmpty() && !jdbc.queryForList("""
            select m.id from media_assets m join accounts a on a.id = m.owner_id
            where m.id = ? and m.owner_id = ? and m.ready
                and (m.kind = 'AVATAR' or (m.kind = 'LEGACY' and a.avatar_id = m.id))
            for update of m
            """, UUID.class, avatar, account).isEmpty();
    }
}
