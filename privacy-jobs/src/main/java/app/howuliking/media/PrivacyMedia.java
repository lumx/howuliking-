package app.howuliking.media;

import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class PrivacyMedia {
    private final JdbcClient jdbc;
    private final StoredMedia storage;

    PrivacyMedia(JdbcClient jdbc, StoredMedia storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    public boolean removeAccountObjectBatch(UUID account, UUID claim) {
        int batchSize = 8;
        var photos = jdbc.sql("""
                select id, kind='ROUND' as has_thumbnail, approved_upload from media_assets
                where owner_id=:account order by id limit :batchSize
                """).param("account", account).param("batchSize", batchSize).query((row, index) -> new StoredPhoto(row.getObject("id", UUID.class),
                        row.getBoolean("has_thumbnail"), row.getBoolean("approved_upload"))).list();
        if (photos.isEmpty()) return true;
        for (var photo : photos) {
            storage.delete(photo.id(), false, photo.approved());
            if (photo.hasThumbnail()) storage.delete(photo.id(), true, photo.approved());
        }
        int removed = jdbc.sql("""
                delete from media_assets m using account_deletions d
                where m.id in (:assets) and m.owner_id=d.account_id and d.account_id=:account and d.cleanup_claim=:claim
                """).param("assets", photos.stream().map(StoredPhoto::id).toList())
                .param("account", account).param("claim", claim).update();
        return removed == photos.size() && photos.size() < batchSize;
    }

    public void copyExportPhoto(UUID asset, boolean approved, OutputStream output) throws IOException {
        storage.copyTo(asset, approved, output);
    }

    private record StoredPhoto(UUID id, boolean hasThumbnail, boolean approved) {}
}
