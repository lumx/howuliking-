package app.howuliking.media;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.exception.SdkException;

@Service
public class MediaService {
    private static final Logger log = LoggerFactory.getLogger(MediaService.class);
    private static final String READ_AUTHORIZATION_SQL = """
            select a.kind, a.approved_upload from media_assets a
            join accounts owner on owner.id = a.owner_id and owner.deleted_at is null and owner.suspended_at is null
            join accounts viewer on viewer.id = :viewer and viewer.deleted_at is null and viewer.suspended_at is null
            where a.id = :asset and same_account_group(:viewer, owner.id) and a.ready and moderation_asset_visible(a.id) and (
                (a.kind = 'AVATAR' and not :thumbnail and owner.avatar_id = a.id and (
                    owner.id = :viewer or (
                        exists (select 1 from friendships f where f.user_id = :viewer and f.friend_id = owner.id)
                        and not exists (select 1 from blocks b where
                            (b.blocker_id = :viewer and b.blocked_id = owner.id)
                            or (b.blocked_id = :viewer and b.blocker_id = owner.id))
                    )
                ))
                or (a.kind = 'TEMPLATE_COVER' and not :thumbnail and exists (
                    select from moderation_visible_templates t where t.cover_id=a.id and t.owner_id=owner.id
                    and (owner.id=:viewer or (t.visibility='PUBLIC' and not t.moderation_removed
                        and (t.listed or t.public_token=:share)
                        and not exists (select from blocks b where
                            (b.blocker_id=:viewer and b.blocked_id=owner.id)
                            or (b.blocked_id=:viewer and b.blocker_id=owner.id))))
                ))
                or (a.kind in ('ROUND', 'LEGACY') and (
                    (owner.id = :viewer and (owner.avatar_id = a.id or not exists
                        (select 1 from rounds r where r.asset_id = a.id)))
                    or exists (
                        select 1 from rounds r where r.asset_id = a.id and r.status <> 'DELETED' and moderation_round_visible(r.id,r.asset_id) and (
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
            """;

    private final JdbcClient jdbc;
    private final ObjectStore storage;
    private final TransactionTemplate transactions;
    private final boolean observeOnly;
    @Value("${rating.moderation.async:false}")
    private boolean async;
    @Value("${rating.moderation.pre-publish:false}")
    private boolean prePublish;

    MediaService(JdbcClient jdbc, ObjectStore storage, TransactionTemplate transactions,
                 @Value("${rating.moderation.observe-only:false}") boolean observeOnly) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.transactions = transactions;
        this.observeOnly = observeOnly;
    }

    public void requireOwnedPhoto(UUID owner, UUID assetId) {
        // Observation or legacy uploads have no proof of passing the complete store beta policy.
        var verdict = jdbc.sql("""
                select case
                    when :prePublish then case when not moderation_flagged
                        and moderation_result @> '{"version":2,"mode":"pre_publish"}'::jsonb then 'allow' else 'reupload' end
                    when :observe or moderation_result is null then 'allow'
                    when moderation_result #>> '{variants,main,openModerate,outcome}' = 'flag'
                      or moderation_result #>> '{variants,thumbnail,openModerate,outcome}' = 'flag' then 'flag'
                    when moderation_result @> '{"version":1,"mode":"observe","variants":{"main":{"openModerate":{"outcome":"allow"}}}}'::jsonb
                      and (moderation_result #>> '{variants,thumbnail,openModerate,outcome}' = 'allow'
                        or moderation_result #> '{variants,thumbnail}' = '{"sameAs":"main"}'::jsonb) then 'allow'
                    else 'reupload' end
                from media_assets where owner_id = :owner and id = :id
                    and ready and moderation_asset_visible(id) and kind in ('LEGACY', 'ROUND') for update
                """)
                .param("prePublish", prePublish).param("observe", async || observeOnly).param("owner", owner).param("id", assetId)
                .query(String.class).optional().orElseThrow(MediaService::missing);
        if (verdict.equals("flag"))
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
        if (verdict.equals("reupload"))
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_REUPLOAD_REQUIRED",
                    "Upload the photo again to complete its required checks.");
    }

    byte[] read(UUID viewer, UUID asset, boolean thumbnail) {
        return read(viewer, asset, thumbnail, null);
    }

    byte[] read(UUID viewer, UUID asset, boolean thumbnail, UUID share) {
        StoredPhoto photo = authorizeRead(viewer, asset, thumbnail, share).orElseThrow(MediaService::missing);
        byte[] bytes = readAuthorizedObject(asset, thumbnail && photo.hasThumbnail(), photo.approved());
        authorizeRead(viewer, asset, thumbnail, share).orElseThrow(MediaService::missing);
        return bytes;
    }

    /** Caller verifies access on the primary before and after this storage operation. */
    public byte[] readAuthorizedObject(UUID asset, boolean thumbnail, boolean approved) {
        try {
            return storage.get(asset, thumbnail, approved);
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    private Optional<StoredPhoto> authorizeRead(UUID viewer, UUID asset, boolean thumbnail, UUID share) {
        return jdbc.sql(READ_AUTHORIZATION_SQL).param("asset", asset).param("viewer", viewer)
                .param("share", share == null ? null : share.toString()).param("thumbnail", thumbnail).query((rs, row) ->
                        new StoredPhoto(asset, rs.getString("kind").equals("ROUND"), rs.getBoolean("approved_upload"))).optional();
    }

    private record StoredPhoto(UUID id, boolean hasThumbnail, boolean approved) {}

    private static StoredPhoto storedPhoto(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new StoredPhoto(rs.getObject("id", UUID.class), rs.getBoolean("has_thumbnail"), rs.getBoolean("approved_upload"));
    }

    private void removeObjects(StoredPhoto photo) {
        try {
            storage.delete(photo.id(), false, photo.approved());
            if (photo.hasThumbnail()) storage.delete(photo.id(), true, photo.approved());
        } catch (SdkException exception) {
            throw unavailable();
        }
    }

    // Keep both probes indexable and repeat the same exclusions after taking the asset locks.
    private static final String UNATTACHED = """
            and not exists (select from moderation_reviews v where v.target_id=m.id
                and v.state='REMOVED' and (v.appeal_until > now() or (v.appealed_at is not null and v.resolution is null)))
            and not exists (select from moderation_reviews v where v.review_asset=m.id
                and v.state='REMOVED' and (v.appeal_until > now() or (v.appealed_at is not null and v.resolution is null)))
            and not exists (select from templates t where t.cover_id=m.id)
            and not exists (select from accounts a where a.avatar_id=m.id)
            and not exists (select from rounds r where r.asset_id=m.id and r.status<>'DELETED')
            """;
    static final String UNUSED_PHOTOS = """
            select m.id from media_assets m
            where m.created_at < now() - interval '1 day'
            and (m.purge_after is null or m.purge_after <= now())
            """ + UNATTACHED + " order by m.created_at, m.id limit 20 for update of m skip locked";

    @Scheduled(fixedDelay = 900_000, initialDelay = 900_000)
    public void removeUnusedPhotos() {
        // Commit before touching storage so an interrupted purge cannot restore a ready asset.
        var pending = transactions.execute(status -> {
            var ids = jdbc.sql(UNUSED_PHOTOS).query(UUID.class).list();
            if (ids.isEmpty()) return List.<StoredPhoto>of();
            // Recheck attachments after locking each asset, using a fresh statement snapshot.
            return jdbc.sql("""
                    update media_assets m set ready = false, upload_key = null, purge_after = now() + interval '1 hour'
                    where m.id in (:ids)
                    """ + UNATTACHED + """
                    returning m.id, m.kind = 'ROUND' as has_thumbnail, m.approved_upload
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

    private static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PHOTO_NOT_FOUND", "This photo is unavailable.");
    }

    static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_STORAGE_UNAVAILABLE", "Try again in a moment.");
    }
}
