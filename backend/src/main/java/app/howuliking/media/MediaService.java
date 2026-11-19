package app.howuliking.media;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import javax.imageio.ImageIO;

import app.howuliking.ApiFailure;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.core.exception.SdkException;

@Service
public class MediaService {
    private static final int DISPLAY_SIZE = 1440;
    private static final long MAX_PIXELS = 60_000_000;

    private final JdbcClient jdbc;
    private final ObjectStore storage;
    private final ContentScreeningService screening;
    private final UploadRateLimit uploadLimit;

    MediaService(JdbcClient jdbc, ObjectStore storage, ContentScreeningService screening, UploadRateLimit uploadLimit) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.screening = screening;
        this.uploadLimit = uploadLimit;
    }

    UUID upload(UUID owner, MultipartFile file, UUID uploadKey) {
        requireActiveAccount(owner);
        var existing = findUpload(owner, uploadKey);
        if (existing.isPresent()) {
            return existing.get();
        }
        uploadLimit.consume(owner);
        byte[] jpeg = process(file);
        screening.checkPhoto(jpeg);
        UUID id = UUID.randomUUID();
        try {
            storage.put(id, jpeg);
        } catch (SdkException exception) {
            throw unavailable();
        }

        UUID result;
        try {
            var created = jdbc.sql("""
                    insert into media_assets(id, owner_id, upload_key)
                    select :id, id, :uploadKey from accounts where id = :owner
                        and deleted_at is null and suspended_at is null
                    for share
                    on conflict (owner_id, upload_key) where upload_key is not null do nothing
                    returning id
                    """).param("id", id).param("owner", owner).param("uploadKey", uploadKey)
                    .query(UUID.class).optional();
            result = created.or(() -> findUpload(owner, uploadKey)).orElseThrow(MediaService::accountNotFound);
        } catch (RuntimeException failure) {
            try {
                storage.delete(id);
            } catch (SdkException cleanup) {
                failure.addSuppressed(cleanup);
            }
            throw failure;
        }
        if (!result.equals(id)) {
            removeObject(id);
        }
        return result;
    }

    private Optional<UUID> findUpload(UUID owner, UUID uploadKey) {
        if (uploadKey == null) {
            return Optional.empty();
        }
        return jdbc.sql("""
                select m.id from media_assets m join accounts a on a.id = m.owner_id
                where m.owner_id = :owner and m.upload_key = :uploadKey
                    and a.deleted_at is null and a.suspended_at is null
                """).param("owner", owner).param("uploadKey", uploadKey).query(UUID.class).optional();
    }

    public void requireOwnedPhoto(UUID owner, UUID assetId) {
        var allowed = jdbc.sql("select id from media_assets where owner_id = :owner and id = :id for update")
                .param("owner", owner).param("id", assetId).query(UUID.class).optional();
        if (allowed.isEmpty()) {
            throw missing();
        }
    }

    byte[] read(UUID viewer, UUID asset) {
        if (jdbc.sql("""
                select a.id from media_assets a
                join accounts owner on owner.id = a.owner_id and owner.deleted_at is null and owner.suspended_at is null
                join accounts viewer on viewer.id = :viewer and viewer.deleted_at is null and viewer.suspended_at is null
                where a.id = :asset and (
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
                )
                """).param("asset", asset).param("viewer", viewer).query(UUID.class).optional().isEmpty()) {
            throw missing();
        }
        try {
            return storage.get(asset);
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    public void removeObject(UUID id) {
        try {
            storage.delete(id);
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    @Scheduled(fixedDelay = 900_000, initialDelay = 900_000)
    @Transactional
    public void removeUnusedPhotos() {
        var unused = jdbc.sql("""
                select m.id from media_assets m where m.created_at < now() - interval '1 day'
                and not exists (select 1 from accounts a where a.avatar_id = m.id)
                and not exists (select 1 from rounds r where r.asset_id = m.id and r.status <> 'DELETED')
                order by m.created_at, m.id limit 20 for update of m skip locked
                """).query(UUID.class).list();
        for (UUID id : unused) {
            int removed = jdbc.sql("""
                    delete from media_assets m where m.id = :id
                    and not exists (select 1 from accounts a where a.avatar_id = m.id)
                    and not exists (select 1 from rounds r where r.asset_id = m.id and r.status <> 'DELETED')
                    """).param("id", id).update();
            if (removed > 0) {
                removeObject(id);
            }
        }
    }

    private void requireActiveAccount(UUID id) {
        if (jdbc.sql("select id from accounts where id = :id and deleted_at is null and suspended_at is null")
                .param("id", id).query(UUID.class).optional().isEmpty()) {
            throw accountNotFound();
        }
    }

    private static ApiFailure accountNotFound() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Finish setting up your profile.");
    }

    private static byte[] process(MultipartFile file) {
        try (var source = file.getInputStream(); var image = ImageIO.createImageInputStream(source)) {
            if (image == null) {
                throw invalidPhoto();
            }
            var readers = ImageIO.getImageReaders(image);
            if (!readers.hasNext()) {
                throw invalidPhoto();
            }
            var reader = readers.next();
            try {
                String format = reader.getFormatName().toLowerCase(Locale.ROOT);
                if (!format.equals("jpeg") && !format.equals("png")) {
                    throw invalidPhoto();
                }
                reader.setInput(image, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width <= 0 || height <= 0 || (long) width * height > MAX_PIXELS) {
                    throw invalidPhoto();
                }
                int sample = Math.max(1, Math.ceilDiv(Math.max(width, height), DISPLAY_SIZE));
                var options = reader.getDefaultReadParam();
                options.setSourceSubsampling(sample, sample, 0, 0);
                BufferedImage decoded = reader.read(0, options);
                BufferedImage output = new BufferedImage(decoded.getWidth(), decoded.getHeight(), BufferedImage.TYPE_INT_RGB);
                var graphics = output.createGraphics();
                try {
                    graphics.drawImage(decoded, 0, 0, Color.WHITE, null);
                } finally {
                    graphics.dispose();
                }
                var bytes = new ByteArrayOutputStream();
                ImageIO.write(output, "jpeg", bytes);
                return bytes.toByteArray();
            } finally {
                reader.dispose();
            }
        } catch (IOException exception) {
            throw invalidPhoto();
        }
    }

    private static ApiFailure invalidPhoto() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PHOTO", "Choose a JPEG or PNG photo.");
    }

    private static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PHOTO_NOT_FOUND", "This photo is unavailable.");
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_STORAGE_UNAVAILABLE", "Try again in a moment.");
    }
}
