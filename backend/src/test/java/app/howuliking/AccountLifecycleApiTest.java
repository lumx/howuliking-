package app.howuliking;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AccountLifecycleApiTest extends AppFlowFixture {
    @Test
    void simultaneousFirstRequestsInitializeTheSameAccount() throws Exception {
        UUID account = UUID.randomUUID();
        int requests = 8;
        var ready = new CountDownLatch(requests);
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var profileReads = new java.util.ArrayList<Future<?>>();
            for (int request = 0; request < requests; request++) {
                profileReads.add(executor.submit(() -> {
                    ready.countDown();
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    http.perform(get("/v1/me").with(as(account))).andExpect(status().isNotFound())
                            .andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
                    return null;
                }));
            }
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            for (var read : profileReads) read.get(10, TimeUnit.SECONDS);
        }
        assertThat(jdbc.sql("select count(*) from accounts where id=:id")
                .param("id", account).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void onlyCurrentPreparedAvatarIsVisibleToAcceptedFriends() throws Exception {
        UUID owner = profile("avatarowner");
        UUID friend = profile("avatarfriend");
        UUID outsider = profile("avataroutsider");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:owner, :friend), (:friend, :owner)")
                .param("owner", owner).param("friend", friend).update();
        UUID legacy = UUID.randomUUID();
        byte[] image = jpeg(96, 96);
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", legacy).param("owner", owner).update();
        jdbc.sql("update accounts set avatar_id = :avatar where id = :owner")
                .param("avatar", legacy).param("owner", owner).update();
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(legacy + ".jpg"), RequestBody.fromBytes(image));

        http.perform(get("/v1/me").with(as(owner))).andExpect(jsonPath("$.avatarId").value(legacy.toString()));
        http.perform(get("/v1/media/{id}", legacy).with(as(owner))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", legacy).with(as(friend))).andExpect(status().isNotFound());
        http.perform(get("/v1/friends/page").with(as(friend))).andExpect(jsonPath("$.items[0].avatarId").doesNotExist());

        String avatar = transferAndAwait(owner, UUID.randomUUID(), "AVATAR", image, null).getAssetId().toString();
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(status().isNotFound());
        String avatarPatch = json.writeValueAsString(Map.of(
                "username", "avatarowner", "displayName", "Avatar Owner", "avatarId", avatar));
        http.perform(patch("/v1/me").with(as(outsider)).contentType(MediaType.APPLICATION_JSON).content(avatarPatch))
                .andExpect(status().isNotFound());
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(avatarPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").value(avatar));
        String nameOnlyPatch = """
                {"username":"avatarowner","displayName":"Updated Name"}
                """;
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(nameOnlyPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").value(avatar))
                .andExpect(jsonPath("$.displayName").value("Updated Name"));
        http.perform(get("/v1/friends/page").with(as(friend))).andExpect(jsonPath("$.items[0].avatarId").value(avatar));
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", avatar).with(as(friend))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", avatar).with(as(outsider))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", avatar).with(as(friend)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());

        http.perform(delete("/v1/friends/{id}", owner).with(as(friend))).andExpect(status().isNoContent());
        http.perform(get("/v1/media/{id}", avatar).with(as(friend))).andExpect(status().isNotFound());
        performJson(patch("/v1/me").with(as(owner)), """
                        {"username":"avatarowner","displayName":"Avatar Owner","avatarId":null}
                        """).andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").doesNotExist());
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(nameOnlyPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").doesNotExist());
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(status().isNotFound());
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aFailedAccountDeletionIsRetriedWithoutBlockingTheNextAccount(CapturedOutput output) throws Exception {
        UUID failing = profile("failedcleanup");
        UUID next = profile("nextcleanup");
        UUID asset = UUID.randomUUID();
        String key = asset + ".jpg";
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(key), RequestBody.fromBytes(new byte[]{1, 2, 3}));
        DeleteObjectRequest blocked = DeleteObjectRequest.builder().bucket(PHOTO_BUCKET).key(key).build();
        doThrow(SdkClientException.create("Simulated storage interruption")).when(storage).deleteObject(blocked);
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", asset).param("owner", failing).update();
        enqueueDeletion(failing, "2000-01-01T00:00:00Z");
        enqueueDeletion(next, "2000-01-02T00:00:00Z");

        deletions.finishDeletion();
        assertThat(deletionState(failing, "completed_at is null and next_attempt_at > now()")).isTrue();
        assertThat(deletionState(next, "completed_at is not null")).isTrue();
        String cleanupLogs = String.join("\n", output.getAll().lines()
                .filter(line -> line.contains("Account deletion cleanup")).toList());
        assertThat(cleanupLogs).containsPattern("cleanup started \\(attemptId=([a-f0-9-]{36})\\)[^\\n]*\\n[^\\n]*cleanup failed \\(attemptId=\\1,")
                .contains("cleanup completed (attemptId=")
                .doesNotContain(failing.toString(), next.toString(), key, "Simulated storage interruption");

        assertThat(storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(key)).contentLength()).isEqualTo(3L);
        reset(storage);
        jdbc.sql("update account_deletions set next_attempt_at = created_at where account_id = :id")
                .param("id", failing).update();
        deletions.finishDeletion();
        assertThat(deletionState(failing, "completed_at is not null")).isTrue();
        assertThatThrownBy(() -> storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(key)))
                .isInstanceOfSatisfying(S3Exception.class, failure -> assertThat(failure.statusCode()).isEqualTo(404));
    }

    @Test
    void largeAccountMediaCleanupAdvancesOneBoundedBatch() throws Exception {
        UUID account = profile("mediaerasebatch");
        jdbc.sql("""
                insert into media_assets(id, owner_id)
                select gen_random_uuid(), :account from generate_series(1,9)
                """).param("account", account).update();
        enqueueDeletion(account, "1970-01-01T00:00:00Z");

        deletions.finishDeletion();
        assertThat(jdbc.sql("select count(*) from media_assets where owner_id=:account")
                .param("account", account).query(Integer.class).single()).isEqualTo(1);
        assertThat(deletionState(account, "completed_at is null")).isTrue();

        jdbc.sql("update account_deletions set next_attempt_at=now() where account_id=:account")
                .param("account", account).update();
        deletions.finishDeletion();
        assertThat(deletionState(account, "completed_at is not null")).isTrue();
    }

    @Test
    void deletionWorkersReleaseTheClaimWhileStorageIsBlocked() throws Exception {
        UUID first = profile("cleanupclaimed");
        UUID second = profile("cleanupunclaimed");
        UUID asset = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", asset).param("owner", first).update();
        enqueueDeletion(first, "1980-01-01T00:00:00Z");
        enqueueDeletion(second, "1980-01-02T00:00:00Z");
        DeleteObjectRequest blocked = DeleteObjectRequest.builder().bucket(PHOTO_BUCKET).key(asset + ".jpg").build();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(invocation -> {
            entered.countDown();
            assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
            return invocation.callRealMethod();
        }).when(storage).deleteObject(blocked);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<?> worker = executor.submit(deletions::finishDeletion);
            try {
                assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(jdbc.sql("select cleanup_claim from account_deletions where account_id = :id for update nowait")
                        .param("id", first).query(UUID.class).single()).isNotNull();
                executor.submit(deletions::finishDeletion).get(10, TimeUnit.SECONDS);
                assertThat(deletionState(first, "completed_at is null")).isTrue();
                assertThat(deletionState(second, "completed_at is not null")).isTrue();
            } finally {
                release.countDown();
            }
            worker.get(10, TimeUnit.SECONDS);
        }
        assertThat(deletionState(first, "completed_at is not null")).isTrue();
    }

    @Test
    void cleanupLeavesTheRestOfABacklogForTheNextSweep() {
        String pending = """
                select count(*) from account_deletions d join accounts a on a.id = d.account_id
                where a.auth_subject like 'batch-fixture-%' and d.completed_at is null
                """;
        jdbc.sql("""
                with batch as (
                    insert into accounts(id, auth_subject, deleted_at)
                    select gen_random_uuid(), 'batch-fixture-' || n, now() from generate_series(1, 12) n returning id
                )
                insert into account_deletions(account_id, next_attempt_at) select id, '1990-01-01' from batch
                """).update();
        deletions.finishDeletion();
        assertThat(jdbc.sql(pending).query(Long.class).single()).isEqualTo(2);
        deletions.finishDeletion();
        assertThat(jdbc.sql(pending).query(Long.class).single()).isZero();
    }

    @Test
    void revokingOneSessionImmediatelyDeniesItsTokensOnly() throws Exception {
        UUID account = profile("sessionfixture");
        UUID revoked = UUID.randomUUID();
        var first = asSession(account, revoked);
        var second = asSession(account, UUID.randomUUID());
        http.perform(get("/v1/me").with(first)).andExpect(status().isOk());
        for (int attempt = 0; attempt < 2; attempt++) {
            http.perform(delete("/v1/me/session").with(first)).andExpect(status().isNoContent());
        }
        http.perform(get("/v1/me").with(asSession(account, revoked))).andExpect(status().isForbidden());
        http.perform(delete("/v1/me").with(first)).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(second)).andExpect(status().isOk());
        http.perform(delete("/v1/me/session").with(as(account))).andExpect(status().isConflict());
    }

    @Test
    void accountRequestsUseTheSubjectAcrossEmailChanges() throws Exception {
        UUID account = profile("emailversion");
        var newAddress = jwt().jwt(token -> token.subject(account.toString()).claim("sid", account.toString()).claim("email", "new@example.test"));
        http.perform(get("/v1/me").with(newAddress)).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(account.toString()));
        http.perform(get("/v1/me").with(as(account))).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(account.toString()));
        assertThat(jdbc.sql("select email is null from accounts where id = :id")
                .param("id", account).query(Boolean.class).single()).isTrue();
    }

    private void enqueueDeletion(UUID id, String date) {
        jdbc.sql("update accounts set deleted_at = now() where id = :id").param("id", id).update();
        jdbc.sql("insert into account_deletions(account_id, created_at, next_attempt_at) values (:id, :due, :due)")
                .param("id", id).param("due", Instant.parse(date).atOffset(ZoneOffset.UTC)).update();
    }

    private boolean deletionState(UUID id, String predicate) {
        return jdbc.sql("select " + predicate + " from account_deletions where account_id = :id")
                .param("id", id).query(Boolean.class).single();
    }

    private static RequestPostProcessor asSession(UUID account, UUID session) {
        return jwt().jwt(token -> token.subject(account.toString()).claim("email", account + "@example.test")
                .claim("sid", session.toString()).claim("session_end", Instant.now().plusSeconds(3600).toString())
                .expiresAt(Instant.now().plusSeconds(900)));
    }
}
