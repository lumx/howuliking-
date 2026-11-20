package app.howuliking.media;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.core.exception.SdkException;

@Service
public class MediaService {
    private static final Logger log = LoggerFactory.getLogger(MediaService.class);

    private record Upload(UUID id, String kind, boolean ready) {}

    private final JdbcClient jdbc;
    private final ObjectStore storage;
    private final ContentScreeningService screening;
    private final UploadRateLimit uploadLimit;
    private final TransactionTemplate transactions;

    MediaService(JdbcClient jdbc, ObjectStore storage, ContentScreeningService screening,
                 UploadRateLimit uploadLimit, TransactionTemplate transactions) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.screening = screening;
        this.uploadLimit = uploadLimit;
        this.transactions = transactions;
    }

    UUID upload(UUID owner, UUID uploadKey, MediaUploadKind kind, MultipartFile file, MultipartFile thumbnail) {
        boolean round = kind == MediaUploadKind.ROUND;
        if (round != (thumbnail != null)) {
            throw PreparedJpeg.invalid();
        }
        var previous = findUpload(owner, uploadKey, false);
        if (previous.isPresent() && previous.get().ready()) {
            return replay(previous.get(), kind);
        }

        uploadLimit.consume(owner);
        byte[] detail = round ? PreparedJpeg.read(file, 1440, 600, false) : PreparedJpeg.read(file, 256, 96, true);
        byte[] preview = round ? PreparedJpeg.read(thumbnail, 160, 32, true) : null;

        // Commit the reservation before contacting object storage so cleanup can find interrupted writes.
        jdbc.sql("""
                insert into media_assets(id, owner_id, upload_key, kind, ready)
                select :id, id, :uploadKey, :kind, false from accounts where id = :owner
                    and deleted_at is null and suspended_at is null
                for share
                on conflict (owner_id, upload_key) where upload_key is not null do nothing
                """).param("id", UUID.randomUUID()).param("owner", owner).param("uploadKey", uploadKey)
                .param("kind", kind.name()).update();

        return transactions.execute(status -> {
            requireActiveAccountLock(owner);
            var upload = findUpload(owner, uploadKey, true).orElseThrow(MediaService::unavailable);
            UUID id = replay(upload, kind);
            if (upload.ready()) return id;
            screening.checkPhoto(detail);
            if (preview != null) screening.checkPhoto(preview);
            try {
                storage.put(id, false, detail);
                if (preview != null) storage.put(id, true, preview);
            } catch (SdkException exception) {
                throw unavailable();
            }
            jdbc.sql("update media_assets set ready = true where id = :id").param("id", id).update();
            return id;
        });
    }

    private static UUID replay(Upload upload, MediaUploadKind kind) {
        if (!upload.kind().equals(kind.name()) && !(upload.kind().equals("LEGACY") && kind == MediaUploadKind.ROUND)) {
            throw new ApiFailure(HttpStatus.CONFLICT, "IDEMPOTENCY_MISMATCH", "Start a new photo upload.");
        }
        return upload.id();
    }

    private Optional<Upload> findUpload(UUID owner, UUID uploadKey, boolean lock) {
        return jdbc.sql("""
                select m.id, m.kind, m.ready from media_assets m
                join accounts a on a.id = m.owner_id
                where m.owner_id = :owner and m.upload_key = :uploadKey
                    and a.deleted_at is null and a.suspended_at is null
                """ + (lock ? " for update of m" : "")).param("owner", owner).param("uploadKey", uploadKey)
                .query((rs, row) -> new Upload(rs.getObject("id", UUID.class),
                        rs.getString("kind"), rs.getBoolean("ready"))).optional();
    }

    public void requireOwnedPhoto(UUID owner, UUID assetId) {
        var allowed = jdbc.sql("""
                select id from media_assets where owner_id = :owner and id = :id
                    and ready and kind in ('LEGACY', 'ROUND') for update
                """)
                .param("owner", owner).param("id", assetId).query(UUID.class).optional();
        if (allowed.isEmpty()) {
            throw missing();
        }
    }

    byte[] read(UUID viewer, UUID asset, boolean thumbnail) {
        String kind = jdbc.sql("""
                select a.kind from media_assets a
                join accounts owner on owner.id = a.owner_id and owner.deleted_at is null and owner.suspended_at is null
                join accounts viewer on viewer.id = :viewer and viewer.deleted_at is null and viewer.suspended_at is null
                where a.id = :asset and a.ready and (
                    (a.kind = 'AVATAR' and not :thumbnail and owner.avatar_id = a.id and (
                        owner.id = :viewer or (
                            exists (select 1 from friendships f where f.user_id = :viewer and f.friend_id = owner.id)
                            and not exists (select 1 from blocks b where
                                (b.blocker_id = :viewer and b.blocked_id = owner.id)
                                or (b.blocked_id = :viewer and b.blocker_id = owner.id))
                        )
                    ))
                    or (a.kind in ('ROUND', 'LEGACY') and (
                        (owner.id = :viewer and (owner.avatar_id = a.id or not exists
                            (select 1 from rounds r where r.asset_id = a.id)))
                        or exists (
                            select 1 from rounds r where r.asset_id = a.id and r.status <> 'DELETED' and (
                                r.owner_id = :viewer or (
                                    exists (select 1 from round_recipients rr where rr.round_id = r.id
                                        and rr.user_id = :viewer and rr.status = 'INVITED')
                                    and not exists (select 1 from blocks b where
                                        (b.blocker_id = :viewer and b.blocked_id = owner.id)
                                        or (b.blocked_id = :viewer and b.blocker_id = owner.id))
                                )
                            )
                        )
                    ))
                )
                """).param("asset", asset).param("viewer", viewer).param("thumbnail", thumbnail)
                .query(String.class).optional().orElseThrow(MediaService::missing);
        try {
            return storage.get(asset, thumbnail && kind.equals("ROUND"));
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    public void removeAccountObjects(UUID account) {
        jdbc.sql("select id, kind = 'ROUND' as has_thumbnail from media_assets where owner_id = :account")
                .param("account", account).query(MediaService::storedPhoto).list().forEach(this::removeObjects);
    }

    private record StoredPhoto(UUID id, boolean hasThumbnail) {}

    private static StoredPhoto storedPhoto(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new StoredPhoto(rs.getObject("id", UUID.class), rs.getBoolean("has_thumbnail"));
    }

    private void removeObjects(StoredPhoto photo) {
        try {
            storage.delete(photo.id(), false);
            if (photo.hasThumbnail()) storage.delete(photo.id(), true);
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    @Scheduled(fixedDelay = 900_000, initialDelay = 900_000)
    public void removeUnusedPhotos() {
        // Commit before touching storage so an interrupted purge cannot restore a ready asset.
        var pending = transactions.execute(status -> {
            var ids = jdbc.sql("""
                    select m.id from media_assets m
                    where m.created_at < now() - interval '1 day'
                    and (m.purge_after is null or m.purge_after <= now())
                    and not exists (select 1 from accounts a where a.avatar_id = m.id)
                    and not exists (select 1 from rounds r where r.asset_id = m.id and r.status <> 'DELETED')
                    order by m.created_at, m.id limit 20 for update of m skip locked
                    """).query(UUID.class).list();
            if (ids.isEmpty()) return List.<StoredPhoto>of();
            // Recheck attachments after locking each asset, using a fresh statement snapshot.
            return jdbc.sql("""
                    update media_assets m set ready = false, upload_key = null, purge_after = now() + interval '1 hour'
                    where m.id in (:ids)
                    and not exists (select 1 from accounts a where a.avatar_id = m.id)
                    and not exists (select 1 from rounds r where r.asset_id = m.id and r.status <> 'DELETED')
                    returning m.id, m.kind = 'ROUND' as has_thumbnail
                    """).param("ids", ids).query(MediaService::storedPhoto).list();
        });
        for (StoredPhoto photo : pending) {
            try {
                removeObjects(photo);
                jdbc.sql("delete from media_assets where id = :id and purge_after is not null")
                        .param("id", photo.id()).update();
            } catch (RuntimeException failure) {
                log.warn("Unused photo cleanup will retry (exception={})", failure.getClass().getSimpleName());
            }
        }
    }

    private void requireActiveAccountLock(UUID id) {
        if (jdbc.sql("select id from accounts where id = :id and deleted_at is null and suspended_at is null for share")
                .param("id", id).query(UUID.class).optional().isEmpty()) {
            throw accountNotFound();
        }
    }

    private static ApiFailure accountNotFound() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Finish setting up your profile.");
    }

    private static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PHOTO_NOT_FOUND", "This photo is unavailable.");
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_STORAGE_UNAVAILABLE", "Try again in a moment.");
    }
}
