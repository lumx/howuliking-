package app.howuliking;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.HexFormat;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** PostgreSQL queue contract shared by the API and privacy worker. */
@Component
class PrivacyRequests {
    record ExportRequest(UUID account, String verifiedEmail) {}
    record ErasureRequest(UUID account, UUID requestedBy) {}

    static final String VALID_DOWNLOAD_TOKEN =
            "exists (select 1 from data_export_download_tokens t where t.export_id=e.id and t.token_hash=:tokenHash)";
    private final JdbcClient jdbc;

    PrivacyRequests(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void enqueue(ExportRequest request) {
        jdbc.sql("""
                insert into data_exports (account_id, state, recipient_email, receipt_after)
                values (:owner, 'QUEUED', :email, now())
                """).param("owner", request.account()).param("email", request.verifiedEmail()).update();
    }

    void enqueue(ErasureRequest request) {
        // Older workers ignore this job until the relational phase makes it eligible.
        jdbc.sql("""
                insert into account_deletions(account_id, requested_by, database_pending, next_attempt_at)
                values (:account, :operator, true, 'infinity')
                """).param("account", request.account()).param("operator", request.requestedBy()).update();
    }

    static String exportBucket(String bucket, String photoBucket) {
        String name = bucket.strip();
        if (!name.isEmpty() && name.equals(photoBucket)) {
            throw new IllegalArgumentException("Data exports require a distinct storage bucket.");
        }
        return name;
    }

    int issueDownloadToken(UUID id, OffsetDateTime claim, String token) {
        String sql = """
                insert into data_export_download_tokens(export_id,token_hash)
                select e.id,:hash from data_exports e join accounts a on a.id=e.account_id
                where e.id=:id and e.email_after=:claim and e.email_after>now()
                    and e.state='READY' and e.expires_at>now()
                    and a.deleted_at is null and a.suspended_at is null
                for update of e
                on conflict do nothing
                """;
        return jdbc.sql(sql).param("id", id).param("claim", claim).param("hash", tokenHash(token)).update();
    }

    void revoke(UUID owner) {
        jdbc.sql("select id from data_exports where account_id=:owner for update")
                .param("owner", owner).query(UUID.class).list();
        jdbc.sql("""
                update data_export_objects o set purge_at=now(), retry_at=now()
                from data_exports e where o.export_id=e.id and e.account_id=:owner and e.object_id=o.id
                    and e.state<>'QUEUED'
                """).param("owner", owner).update();
        jdbc.sql("""
                with revoked as (
                    update data_exports set state='REVOKED', recipient_email=null, receipt_after=null,
                        email_after=null
                    where account_id=:owner returning id
                )
                delete from data_export_download_tokens t using revoked r where t.export_id=r.id
                """).param("owner", owner).update();
    }

    void setPurgeTime(UUID object, OffsetDateTime expires) {
        jdbc.sql("update data_export_objects set purge_at=:expires, retry_at=now() where id=:object")
                .param("expires", expires).param("object", object).update();
    }

    static String archiveKey(UUID object) {
        return object + ".zip";
    }

    static String tokenHash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

}
