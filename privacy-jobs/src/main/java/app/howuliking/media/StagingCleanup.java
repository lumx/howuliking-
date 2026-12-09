package app.howuliking.media;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class StagingCleanup {
    private static final Logger log = LoggerFactory.getLogger(StagingCleanup.class);
    private final JdbcClient jdbc;
    private final StoredMedia storage;

    StagingCleanup(JdbcClient jdbc, StoredMedia storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    public void cleanDeleted(UUID account) {
        clean(account, 8);
    }

    void cleanActive(int batchSize) {
        clean(null, batchSize);
    }

    private void clean(UUID account, int batchSize) {
        var staging = jdbc.sql("""
                with due as (
                    select id from media_uploads m
                    where m.status not in ('UPLOADING', 'PROCESSING') and m.staging_purge_at <= now()
                      and (m.owner_id=:account or (:account::uuid is null and not exists
                          (select 1 from account_deletions d where d.account_id=m.owner_id)))
                    order by m.staging_purge_at, m.id limit :batch for update skip locked
                )
                update media_uploads m set staging_purge_at = now() + interval '5 minutes'
                from due where m.id = due.id returning m.id, m.kind, m.staging_purge_at
                """).param("account", account, java.sql.Types.OTHER).param("batch", batchSize).query((row, index) ->
                        new StagedObject(row.getObject("id", UUID.class), "ROUND".equals(row.getString("kind")),
                                row.getObject("staging_purge_at", OffsetDateTime.class))).list();
        var removed = new ArrayList<UUID>(staging.size());
        for (var item : staging) {
            try {
                storage.deleteStaging(item.id(), false);
                if (item.thumbnail()) storage.deleteStaging(item.id(), true);
                removed.add(item.id());
            } catch (RuntimeException failure) {
                log.warn("Photo staging cleanup will retry (exception={})", failure.getClass().getSimpleName());
            }
        }
        if (!removed.isEmpty()) {
            jdbc.sql("update media_uploads set staging_purge_at=null where id in (:removed) and staging_purge_at=:claim")
                    .param("removed", removed).param("claim", staging.getFirst().claim()).update();
        }
    }

    private record StagedObject(UUID id, boolean thumbnail, OffsetDateTime claim) {}
}
