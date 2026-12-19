package app.howuliking;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;

import app.howuliking.generated.model.MediaUploadStatus;
import app.howuliking.media.UploadMaintenance;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectResponse;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.S3Object;
import software.amazon.awssdk.services.s3.model.S3Exception;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PhotoPublicationTest extends AppFlowFixture {
    @Autowired UploadMaintenance maintenance;

    @Test
    void approvedSweepSkipsActiveClaimsAndCannotOverwriteAReclaimedPage() {
        var starts = new ArrayList<String>();
        doAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            starts.add(call.<ListObjectsV2Request>getArgument(0).startAfter());
            // A second replica reclaims the abandoned lease during a slow listing.
            jdbc.sql("""
                    update approved_photo_sweep set revision=revision+1, after_key='approved/later.jpg',
                        lease_until=now()+interval '1 minute' where singleton
                    """).update();
            return ListObjectsV2Response.builder().isTruncated(false).build();
        }).when(storage).listObjectsV2(any(ListObjectsV2Request.class));
        try {
            jdbc.sql("update approved_photo_sweep set after_key='approved/old.jpg', lease_until=now()+interval '1 minute'").update();
            maintenance.reconcileApprovedPage();
            assertThat(starts).isEmpty();
            jdbc.sql("update approved_photo_sweep set lease_until=now()-interval '1 second'").update();
            maintenance.reconcileApprovedPage();
            maintenance.reconcileApprovedPage();
            assertThat(starts).containsExactly("approved/old.jpg");
            assertThat(jdbc.sql("select after_key from approved_photo_sweep where singleton")
                    .query(String.class).single()).isEqualTo("approved/later.jpg");
        } finally {
            jdbc.sql("update approved_photo_sweep set after_key='', lease_until=null").update();
        }
    }

    @Test
    void approvedSweepResumesAfterFailureAndPreservesOwnedObjects() throws Exception {
        UUID owner = profile("sweepowner");
        UUID asset = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id,owner_id,kind,ready) values (:id,:owner,'ROUND',true)")
                .param("id", asset).param("owner", owner).update();
        Instant old = Instant.now().minusSeconds(90_000);
        String failedKey = "approved/" + UUID.randomUUID() + ".jpg";
        String ownedKey = "approved/" + asset + ".jpg";
        String laterKey = "approved/" + UUID.randomUUID() + ".jpg";
        var firstPage = ListObjectsV2Response.builder().isTruncated(true).contents(
                S3Object.builder().key("approved/" + asset + ".jpg.bak").lastModified(old).build(),
                S3Object.builder().key("approved/00000000-0000-0000-0000-00000000000g.jpg").lastModified(old).build(),
                S3Object.builder().key(failedKey).lastModified(old).build(),
                S3Object.builder().key(ownedKey).lastModified(old).build()).build();
        var lastPage = ListObjectsV2Response.builder().isTruncated(false).contents(
                S3Object.builder().key(laterKey).lastModified(old).build()).build();
        var starts = new ArrayList<String>();
        doAnswer(call -> {
            String after = call.<ListObjectsV2Request>getArgument(0).startAfter();
            starts.add(after);
            return after == null ? firstPage : lastPage;
        }).when(storage).listObjectsV2(any(ListObjectsV2Request.class));
        var deletes = new ArrayList<String>();
        doAnswer(call -> {
            String key = call.<DeleteObjectRequest>getArgument(0).key();
            deletes.add(key);
            if (deletes.size() == 1) throw SdkClientException.create("temporary storage failure");
            return DeleteObjectResponse.builder().build();
        }).when(storage).deleteObject(any(DeleteObjectRequest.class));

        for (int page = 0; page < 3; page++) maintenance.reconcileApprovedPage();
        assertThat(starts).containsExactly(null, ownedKey, null);
        assertThat(deletes).containsExactly(failedKey, laterKey, failedKey);
        jdbc.sql("update approved_photo_sweep set after_key='' where singleton").update();
    }

    @Test
    void approvedSweepContinuesFromAStoredKeyAfterThatObjectWasDeleted() {
        String previousKey = "approved/ffffffff-ffff-ffff-ffff-fffffffffff0.jpg";
        String remainingKey = "approved/ffffffff-ffff-ffff-ffff-fffffffffff1.jpg";
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(remainingKey),
                RequestBody.fromBytes(new byte[]{1}));
        try {
            jdbc.sql("update approved_photo_sweep set after_key=:previous where singleton")
                    .param("previous", previousKey).update();
            maintenance.reconcileApprovedPage();
            verify(storage).listObjectsV2(argThat(
                    (ListObjectsV2Request request) -> previousKey.equals(request.startAfter()) && "approved/".equals(request.prefix())));
            assertThat(jdbc.sql("select after_key from approved_photo_sweep where singleton")
                    .query(String.class).single()).isEmpty();
            assertThat(storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(remainingKey)).contentLength())
                    .isEqualTo(1L);
        } finally {
            storage.deleteObject(request -> request.bucket(PHOTO_BUCKET).key(remainingKey));
            jdbc.sql("update approved_photo_sweep set after_key='' where singleton").update();
        }
    }

    @Test
    void reservesAnOwnerOnlyBackgroundUploadAndReplaysTheSameJob() throws Exception {
        UUID owner = profile("backgroundphoto");
        UUID stranger = profile("backgroundother");
        UUID key = UUID.randomUUID();
        var descriptor = Map.of("byteLength", 900, "sha256", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        String body = json.writeValueAsString(Map.of("kind", "AVATAR", "detail", descriptor));
        var reservation = post("/v1/media/uploads").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        String job = field(http.perform(reservation).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("UPLOADING"))
                .andExpect(jsonPath("$.transfers[0].headers.content-length").value("900"))
                .andReturn(), "id");
        http.perform(reservation).andExpect(status().isAccepted()).andExpect(jsonPath("$.id").value(job));
        http.perform(get("/v1/media/uploads/{id}", job).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(delete("/v1/media/uploads/{id}", job).with(as(owner))).andExpect(status().isNoContent());
        http.perform(get("/v1/media/uploads/{id}", job).with(as(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.transfers").isEmpty());
    }

    @Test
    void photoUploadsAreRateLimitedPerAccountBeforeDecoding() throws Exception {
        UUID account = profile("limiteduploads");
        UUID other = profile("anotherupload");
        byte[] photo = jpeg(96, 96);
        http.perform(reserveUpload(account, UUID.randomUUID(), "ROUND", photo, photo,
                queuedRound("no-audience", List.of(), List.of())))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("RECIPIENT_REQUIRED"));
        for (int attempt = 0; attempt < 9; attempt++) {
            http.perform(reserveUpload(account, UUID.randomUUID(), "AVATAR", photo, null))
                    .andExpect(status().isAccepted());
        }
        var lastKey = UUID.randomUUID();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var retries = new java.util.ArrayList<Future<String>>();
            for (int attempt = 0; attempt < 4; attempt++) {
                retries.add(executor.submit(() -> {
                    start.await();
                    return field(http.perform(reserveUpload(account, lastKey, "AVATAR", photo, null))
                            .andExpect(status().isAccepted()).andReturn(), "id");
                }));
            }
            start.countDown();
            String reserved = retries.getFirst().get(10, TimeUnit.SECONDS);
            for (var retry : retries) assertThat(retry.get(10, TimeUnit.SECONDS)).isEqualTo(reserved);
        }
        http.perform(reserveUpload(account, UUID.randomUUID(), "AVATAR", new byte[]{0}, null))
                .andExpect(status().isTooManyRequests())
                .andExpect(result -> assertThat(Long.parseLong(result.getResponse().getHeader("Retry-After")))
                        .isBetween(1L, 60L))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("MEDIA_UPLOAD_RATE_LIMIT"));
        for (int attempt = 0; attempt < 9; attempt++) {
            http.perform(reserveUpload(other, UUID.randomUUID(), "AVATAR", photo, null))
                    .andExpect(status().isAccepted());
        }
        var competingStart = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var attempts = new java.util.ArrayList<Future<Integer>>();
            for (int attempt = 0; attempt < 2; attempt++) {
                attempts.add(executor.submit(() -> {
                    competingStart.await();
                    return http.perform(reserveUpload(other, UUID.randomUUID(), "AVATAR", photo, null))
                            .andReturn().getResponse().getStatus();
                }));
            }
            competingStart.countDown();
            assertThat(List.of(attempts.getFirst().get(10, TimeUnit.SECONDS),
                    attempts.getLast().get(10, TimeUnit.SECONDS))).containsExactlyInAnyOrder(202, 429);
        }
    }

    @Test
    void invalidPreparedVariantsAreRejected() throws Exception {
        UUID owner = profile("invalidmedia");
        byte[] valid = jpeg(96, 96);
        byte[] exif = {(byte) 0xff, (byte) 0xe1, 0, 8, 'E', 'x', 'i', 'f', 0, 0};
        var withMetadata = new ByteArrayOutputStream();
        withMetadata.write(valid, 0, 2);
        withMetadata.write(exif);
        withMetadata.write(valid, 2, valid.length - 2);

        for (byte[] invalid : List.of(jpeg(257, 257), jpeg(79, 79), jpeg(96, 128),
                Arrays.copyOf(valid, valid.length - 2), withMetadata.toByteArray())) {
            assertThat(transferAndAwait(owner, UUID.randomUUID(), "AVATAR", invalid, null).getErrorCode())
                    .isEqualTo("INVALID_PHOTO");
        }
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", jpeg(1441, 80), valid).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", valid, jpeg(161, 161)).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", valid, jpeg(120, 160)).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", new byte[600 * 1024 + 1], valid))
                .andExpect(status().is(413)).andExpect(jsonPath("$.code").value("IMAGE_TOO_LARGE"));
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", valid, new byte[32 * 1024 + 1]))
                .andExpect(status().is(413)).andExpect(jsonPath("$.code").value("IMAGE_TOO_LARGE"));
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", valid, null))
                .andExpect(status().isBadRequest());
    }

    @Test
    void restoringImageEnforcementChecksBothStoredObservationsBeforeAssetReuse() throws Exception {
        UUID host = profile("reuse_host"), guest = profile("reuse_guest"), asset = UUID.randomUUID();
        jdbc.sql("insert into friendships(user_id,friend_id) values (:h,:g)").param("h",host).param("g",guest).update();
        jdbc.sql("insert into media_assets(id,owner_id,kind,ready) values (:id,:h,'ROUND',true)")
                .param("id",asset).param("h",host).update();
        var body = json.writeValueAsString(Map.of("title","Test","questions",List.of("Which?"),"assetId",asset,
                "recipients",Map.of("friendIds", List.of(guest), "groupIds", List.of())));
        record PreviousObservation(String main, String thumbnail, String error) {}
        for (var previous : List.of(
                new PreviousObservation("allow", "flag", "PHOTO_FLAGGED"),
                new PreviousObservation("flag", "same", "PHOTO_FLAGGED"),
                new PreviousObservation("flag", "derived", "PHOTO_FLAGGED"),
                new PreviousObservation("allow", "derived", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("allow", "unavailable", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("pending", "same", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("allow", "allow", ""),
                new PreviousObservation("allow", "same", ""))) {
            var main = Map.of("openModerate", Map.of("outcome", previous.main()), "singGuard","gore");
            var thumbnail = switch (previous.thumbnail()) {
                case "same" -> Map.of("sameAs", "main");
                case "derived" -> Map.of("derivedFrom", "main");
                default -> Map.of("openModerate", Map.of("outcome", previous.thumbnail()));
            };
            var result = Map.of("version",1,"mode","observe","variants",Map.of("main",main,"thumbnail",thumbnail));
            jdbc.sql("update media_assets set moderation_result=cast(:r as jsonb) where id=:id")
                    .param("r",json.writeValueAsString(result)).param("id",asset).update();
            var response = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", UUID.randomUUID())
                    .contentType(MediaType.APPLICATION_JSON).content(body));
            if (previous.error().isEmpty()) response.andExpect(status().isOk());
            else response.andExpect(status().is(422)).andExpect(jsonPath("$.code").value(previous.error()));
        }
    }

    @Test
    void pngLabeledAsJpegCannotPublishInEitherRoundPhotoSlot() throws Exception {
        UUID host = profile("formatreviewhost");
        UUID guest = profile("formatreviewguest");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :guest)")
                .param("host", host).param("guest", guest).update();
        var png = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(96, 96, BufferedImage.TYPE_INT_RGB), "png", png);
        byte[] nonJpeg = png.toByteArray();
        byte[] jpeg = jpeg(96, 96);

        for (boolean invalidThumbnail : List.of(false, true)) {
            UUID uploadKey = UUID.randomUUID();
            String publishKey = uploadKey.toString();
            byte[] detail = invalidThumbnail ? jpeg : nonJpeg;
            byte[] thumbnail = invalidThumbnail ? nonJpeg : jpeg;
            var round = queuedRound(publishKey, List.of(guest), List.of());
            var reservation = parseUpload(http.perform(reserveUpload(host, uploadKey, "ROUND", detail, thumbnail, round))
                    .andExpect(status().isAccepted()).andReturn());
            assertThat(reservation.getTransfers()).hasSize(2).allSatisfy(target ->
                    assertThat(target.getHeaders()).containsEntry("content-type", "image/jpeg"));
            transfer(reservation, detail, thumbnail);

            var result = awaitUpload(host, reservation.getId());
            assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
            assertThat(result.getErrorCode()).isEqualTo("INVALID_PHOTO");
            assertThat(result.getRoundId()).isNull();
            assertThat(result.getAssetId()).isNull();
            http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", publishKey))
                    .andExpect(status().isNotFound());
        }
        verify(moderation, never()).observe(any(Path.class));
    }

    @Test
    void aPartialUploadCanResumeAndOnlyTheScreenedCopiesAreExposed() throws Exception {
        UUID owner = profile("retryphotopair");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(1440, 80);
        byte[] thumbnail = jpeg(160, 160);
        var request = reserveUpload(owner, key, "ROUND", detail, thumbnail);
        var job = parseUpload(http.perform(request).andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        http.perform(get("/v1/media/{id}", job.getId()).with(as(owner))).andExpect(status().isNotFound());
        http.perform(reserveUpload(owner, key, "ROUND", jpeg(201, 120), thumbnail))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(reserveUpload(owner, key, "ROUND", detail, jpeg(100, 100))).andExpect(status().isConflict());

        var resumed = parseUpload(http.perform(request).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.transfers.length()").value(1))
                .andExpect(jsonPath("$.transfers[0].variant").value("THUMBNAIL")).andReturn());
        transfer(resumed, detail, thumbnail);
        UUID asset = awaitUpload(owner, job.getId()).getAssetId();
        assertThat(asset).isNotNull();
        http.perform(request).andExpect(status().isAccepted()).andExpect(jsonPath("$.assetId").value(asset.toString()));
        http.perform(get("/v1/media/{id}", asset).with(as(owner))).andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", asset).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(content().bytes(thumbnail));
    }

    @Test
    void directAndQueuedRoundsRequireATitlePhotoAndAtLeastOneQuestion() throws Exception {
        UUID host = profile("requiredfields");
        UUID key = UUID.randomUUID();
        UUID friend = profile("requiredguest");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :friend)")
                .param("host", host).param("friend", friend).update();
        var recipients = Map.of("friendIds", List.of(friend), "groupIds", List.of());
        byte[] photo = jpeg(96, 96);
        var asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", photo, photo).getAssetId();
        var direct = new HashMap<String, Object>(Map.of("title", "Dinner", "assetId", asset,
                "questions", List.of("Taste"), "recipients", recipients));
        for (var invalid : List.<Map<String, Object>>of(Map.of("title", ""), Map.of("title", "  "),
                Map.of("title", "\u00a0"), Map.of("questions", List.of()), Map.of("questions", List.of("Taste", " ")),
                Map.of("questions", Arrays.asList("Taste", null)))) {
            var body = new HashMap<>(direct);
            body.putAll(invalid);
            performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key", key), body)
                    .andExpect(status().isBadRequest());
            body.remove("assetId");
            body.put("publishKey", key.toString());
            http.perform(reserveUpload(host, key, "ROUND", photo, photo, body)).andExpect(status().isBadRequest());
        }
        direct.remove("assetId");
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key", key), direct)
                .andExpect(status().isBadRequest());
        assertThat(jdbc.sql("select count(*) from media_uploads where owner_id=:host and upload_key=:key")
                .param("host", host).param("key", key).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from rounds where owner_id=:host")
                .param("host", host).query(Integer.class).single()).isZero();
    }

    @Test
    void aPartiallyTransferredRoundPublishesOnceWithTheAudienceSelectedAtSend() throws Exception {
        UUID host = profile("queuedhost");
        UUID original = profile("queuedoriginal");
        UUID added = profile("queuedlate");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :original), (:host, :added)")
                .param("host", host).param("original", original).param("added", added).update();
        String group = field(performJson(post("/v1/groups").with(as(host)), Map.of("name", "Karaoke", "memberIds", List.of(original)))
                .andExpect(status().isOk()).andReturn(), "id");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var closesAt = OffsetDateTime.now(ZoneOffset.UTC).plusDays(3).withNano(0);
        var round = new HashMap<>(queuedRound("queued-round", List.of(), List.of(group)));
        round.put("closesAt", closesAt.toString());
        MediaUploadStatus job = parseUpload(http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-round"))
                .andExpect(status().isNotFound());
        performJson(patch("/v2/groups/{id}", group).with(as(host)), Map.of("replacement", Map.of("name", "Karaoke", "memberIds", List.of(added))))
                .andExpect(status().isNoContent());
        transfer(job, null, thumbnail);

        var result = awaitUpload(host, job.getId());
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
        UUID id = result.getRoundId();
        assertThat(id).isNotNull();
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-round"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id.toString()));
        var invited = http.perform(get("/v1/rounds/{id}", id).with(as(original))).andExpect(status().isOk()).andReturn();
        assertThat(OffsetDateTime.parse(field(invited, "closesAt")).toInstant()).isEqualTo(closesAt.toInstant());
        http.perform(get("/v1/rounds/{id}", id).with(as(added))).andExpect(status().isNotFound());
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.roundId").value(id.toString())).andExpect(jsonPath("$.transfers").isEmpty());
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_INVITE' and entity_id = :round")
                .param("round", id).query(UUID.class).list()).containsExactly(original);
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_SENT' and entity_id = :round")
                .param("round", id).query(UUID.class).list()).containsExactly(host);

    }

    @Test
    void expiredRoundDeadlinesRequireEditingAndCustomPublicationReplaysTheSameDeadline() throws Exception {
        UUID host = profile("deadlinehost");
        UUID voter = profile("deadlinevoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID upload = UUID.randomUUID();
        var intention = new HashMap<>(queuedRound("deadline-queued", List.of(voter), List.of()));
        intention.put("closesAt", "2000-01-01T12:00:00Z");
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("ROUND_DEADLINE_PASSED"));

        var deadline = OffsetDateTime.now(ZoneOffset.UTC).plusDays(1).withNano(0);
        intention.put("closesAt", deadline.toString());
        var pending = parseUpload(http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("""
                update media_uploads set payload = jsonb_set(payload, '{input,round,closesAt}', to_jsonb(cast(:deadline as text)))
                where id = :id
                """).param("id", pending.getId()).param("deadline", "2000-01-01T12:00:00Z").update();
        transfer(pending, detail, thumbnail);
        var expired = awaitUpload(host, pending.getId());
        assertThat(expired.getErrorCode()).isEqualTo("ROUND_DEADLINE_PASSED");
        assertThat(expired.getRoundId()).isNull();

        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var draft = new HashMap<>(intention);
        draft.remove("publishKey");
        draft.put("assetId", asset);
        draft.put("closesAt", "2000-01-01T12:00:00Z");
        var send = post("/v1/rounds").with(as(host)).header("Idempotency-Key", "deadline-direct")
                .contentType(MediaType.APPLICATION_JSON);
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROUND_DEADLINE_PASSED"));
        draft.put("closesAt", deadline.toString());
        var original = http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isOk()).andReturn();
        assertThat(OffsetDateTime.parse(field(original, "closesAt")).toInstant()).isEqualTo(deadline.toInstant());
        draft.put("closesAt", deadline.withOffsetSameInstant(ZoneOffset.ofHours(2)).toString());
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(field(original, "id")));
        draft.put("closesAt", deadline.plusMinutes(1).toString());
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        UUID roundId = UUID.fromString(field(original, "id"));
        jdbc.sql("update rounds set closes_at = now() - interval '1 minute' where id = :id").param("id", roundId).update();
        http.perform(get("/v1/rounds/{id}", roundId).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CLOSED"));
        var rounds = context.getBean(app.howuliking.rounds.RoundService.class);
        rounds.closeExpired();
        rounds.closeExpired();
        assertThat(jdbc.sql("""
                select count(*) from activity_items where user_id = :host and entity_id = :id and kind = 'ROUND_CLOSED'
                """).param("host", host).param("id", roundId).query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void votingTimersStartAtPublicationAndKeepTheirDeadlineOnRetry() throws Exception {
        UUID host = profile("timerhost");
        UUID voter = profile("timervoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID upload = UUID.randomUUID();
        var intention = new HashMap<>(queuedRound("timer-queued", List.of(voter), List.of()));
        intention.put("votingDurationMinutes", 1);
        intention.put("closesAt", OffsetDateTime.now(ZoneOffset.UTC).plusDays(1).toString());
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("ROUND_DEADLINE_INVALID"));
        intention.remove("closesAt");
        var pending = parseUpload(http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isAccepted()).andReturn());
        // Age the reservation once both files have arrived. Aging it during PUT triggers slow-transfer backoff.
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            jdbc.sql("update media_uploads set reserved_at = clock_timestamp() - interval '2 minutes' where id = :id")
                    .param("id", pending.getId()).update();
            return checkedObservation(true);
        }).thenReturn(checkedObservation(true));
        transfer(pending, detail, thumbnail);
        var published = awaitUpload(host, pending.getId());
        assertThat(published.getRoundId()).isNotNull();
        assertVotingWindow(published.getRoundId(), 1);
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.roundId").value(published.getRoundId().toString()));
        intention.put("votingDurationMinutes", 2);
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var direct = new HashMap<>(intention);
        direct.remove("publishKey");
        direct.put("assetId", asset);
        direct.put("votingDurationMinutes", 90);
        var send = post("/v1/rounds").with(as(host)).header("Idempotency-Key", "timer-direct")
                .contentType(MediaType.APPLICATION_JSON);
        var original = http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isOk()).andReturn();
        assertVotingWindow(UUID.fromString(field(original, "id")), 90);
        http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isOk())
                .andExpect(jsonPath("$.closesAt").value(field(original, "closesAt")));
        direct.put("votingDurationMinutes", 91);
        http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
    }

    @Test
    void confirmedAudienceChangeRejectsReservationAndDirectPublicationWithoutInvites() throws Exception {
        UUID host = profile("reviewhost");
        UUID eligible = profile("revieweligible");
        UUID removed = profile("reviewremoved");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :eligible), (:host, :removed)")
                .param("host", host).param("eligible", eligible).param("removed", removed).update();
        var selection = Map.of("friendIds", List.of(eligible, removed, eligible), "groupIds", List.of());
        performJson(post("/v1/rounds/audience").with(as(host)), selection)
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(2));
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var direct = new HashMap<String, Object>(Map.of("title", "Karaoke", "questions", List.of("Performance"),
                "assetId", asset, "audienceConfirmed", true, "recipients", selection));
        var queued = new HashMap<>(queuedRound("review-queued", List.of(eligible, removed, eligible), List.of()));
        queued.put("audienceConfirmed", true);
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", removed).update();

        var changed = RoundApiExamples.example("changedAudience");
        http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail, queued))
                .andExpect(status().is(changed.path("status").asInt()))
                .andExpect(jsonPath("$.code").value(changed.path("body").path("code").asString()));
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct"), direct)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AUDIENCE_CHANGED"));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(eligible))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "review-direct"))
                .andExpect(status().isNotFound());

        direct.put("recipients", Map.of("friendIds", List.of(eligible), "groupIds", List.of()));
        var confirmed = json.writeValueAsString(direct);
        var sent = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct")
                .contentType(MediaType.APPLICATION_JSON).content(confirmed)).andExpect(status().isOk()).andReturn();
        String id = field(sent, "id");
        http.perform(get("/v1/rounds/{id}", id).with(as(removed))).andExpect(status().isNotFound());
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", eligible).update();
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct")
                .contentType(MediaType.APPLICATION_JSON).content(confirmed))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
        assertThat(jdbc.sql("select user_id from activity_items where kind='ROUND_INVITE' and entity_id=:round")
                .param("round", UUID.fromString(id)).query(UUID.class).list()).containsExactly(eligible);
    }

    @Test
    void losingOneConfirmedFriendAfterReservationStopsPublicationAndKeepsTheOriginalAttempt() throws Exception {
        UUID host = profile("partialreviewhost");
        UUID eligible = profile("partialrevieweligible");
        UUID removed = profile("partialreviewremoved");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :eligible), (:host, :removed)")
                .param("host", host).param("eligible", eligible).param("removed", removed).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID key = UUID.randomUUID();
        var round = new HashMap<>(queuedRound("partial-review", List.of(eligible, removed), List.of()));
        round.put("audienceConfirmed", true);
        var job = parseUpload(http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", removed).update();
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.id").value(job.getId().toString()));
        transfer(job, null, thumbnail);

        var failure = awaitUpload(host, job.getId());
        assertThat(failure.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(failure.getErrorCode()).isEqualTo("AUDIENCE_CHANGED");
        assertThat(failure.getAssetId()).isNull();
        http.perform(get("/v1/media/uploads/{id}", job.getId()).with(as(eligible))).andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "partial-review"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(eligible))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.errorCode").value("AUDIENCE_CHANGED"));
    }

    @Test
    void losingAllEligibleRecipientsRollsBackPublicationAfterTheObjectWrites() throws Exception {
        UUID host = profile("queuedrollbackhost");
        UUID voter = profile("queuedrollbackvoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var job = parseUpload(http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail,
                queuedRound("queued-rollback", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("delete from friendships where user_id = :host and friend_id = :voter")
                .param("host", host).param("voter", voter).update();
        transfer(job, detail, thumbnail);

        var failure = awaitUpload(host, job.getId());
        assertThat(failure.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(failure.getErrorCode()).isEqualTo("AUDIENCE_CHANGED");
        assertThat(failure.getAssetId()).isNull();
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-rollback"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        assertThat(jdbc.sql("select id from media_assets where owner_id = :id")
                .param("id", host).query(UUID.class).list()).isEmpty();
        var attempts = storage.listObjectsV2(request -> request.bucket(PHOTO_BUCKET).prefix("approved/")).contents();
        assertThat(jdbc.sql("select id from media_upload_attempts").query(UUID.class).list())
                .anySatisfy(id -> assertThat(attempts).extracting(object -> object.key())
                        .contains("approved/" + id + ".jpg", "approved/" + id + "-thumbnail.jpg"));
    }

    @Test
    void anExpiredWorkerCannotPublishOverItsReplacement() throws Exception {
        UUID host = profile("queuedleasehost");
        UUID voter = profile("queuedleasevoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        var blocked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var entered = new java.util.concurrent.atomic.AtomicBoolean();
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            if (entered.compareAndSet(false, true)) {
                blocked.countDown();
                assertThat(release.await(12, TimeUnit.SECONDS)).isTrue();
            }
            return checkedObservation(true);
        });
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var job = parseUpload(http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail,
                queuedRound("queued-lease", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        try {
            transfer(job, detail, thumbnail);
            assertThat(blocked.await(5, TimeUnit.SECONDS)).isTrue();
            UUID expired = jdbc.sql("""
                    update media_uploads set next_attempt_at = now() where id = :id returning claim_id
                    """).param("id", job.getId()).query(UUID.class).single();
            var result = awaitUpload(host, job.getId());
            assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
            assertThat(result.getAssetId()).isNotNull().isNotEqualTo(expired);
            assertThat(jdbc.sql("select count(*) from rounds where owner_id = :id")
                    .param("id", host).query(Long.class).single()).isEqualTo(1);
        } finally {
            release.countDown();
        }
    }

    @Test
    void revokedTermsPreventPublicationOfAnAlreadyReservedPhoto() throws Exception {
        UUID owner = profile("revokedterms");
        byte[] photo = jpeg(96, 96);
        var job = parseUpload(http.perform(reserveUpload(owner, UUID.randomUUID(), "AVATAR", photo, null))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("update accounts set accepted_terms_version=0 where id=:owner").param("owner", owner).update();
        transfer(job, photo, null);
        var result = awaitUpload(owner, job.getId());
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(result.getErrorCode()).isEqualTo("TERMS_REQUIRED");
        assertThat(jdbc.sql("select id from media_assets where owner_id=:owner")
                .param("owner", owner).query(UUID.class).list()).isEmpty();
    }

    @Test
    void cancellingOrDeletingTheAccountWhileModerationRunsPreventsPublication() throws Exception {
        UUID cancelOwner = profile("queuedcancelowner");
        UUID deleteOwner = profile("queueddeleteowner");
        UUID voter = profile("queuedcancelvoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:cancel, :voter), (:delete, :voter)")
                .param("cancel", cancelOwner).param("delete", deleteOwner).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var atProvider = new CountDownLatch(2);
        var done = new CountDownLatch(4);
        var release = new CountDownLatch(1);
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            atProvider.countDown();
            assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
            done.countDown();
            return checkedObservation(true);
        });
        var toCancel = parseUpload(http.perform(reserveUpload(cancelOwner, UUID.randomUUID(), "ROUND", detail,
                thumbnail, queuedRound("queued-cancel", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        var toDelete = parseUpload(http.perform(reserveUpload(deleteOwner, UUID.randomUUID(), "ROUND", detail,
                thumbnail, queuedRound("queued-delete", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        try {
            transfer(toCancel, detail, thumbnail);
            transfer(toDelete, detail, thumbnail);
            assertThat(atProvider.await(6, TimeUnit.SECONDS)).isTrue();
            http.perform(delete("/v1/media/uploads/{id}", toCancel.getId()).with(as(cancelOwner)))
                    .andExpect(status().isNoContent());
            http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(deleteOwner.toString()).claim("sid", deleteOwner.toString())
                    .claim("email_code_at", List.of(Instant.now().toString()))))).andExpect(status().isNoContent());
        } finally {
            release.countDown();
        }
        assertThat(done.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(awaitUpload(cancelOwner, toCancel.getId()).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.CANCELLED);
        assertThat(jdbc.sql("select status from media_uploads where id = :id")
                .param("id", toDelete.getId()).query(String.class).single()).isEqualTo("CANCELLED");
        assertThat(jdbc.sql("select count(*) from rounds where owner_id in (:cancel, :delete)")
                .param("cancel", cancelOwner).param("delete", deleteOwner).query(Long.class).single()).isZero();
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void eightStalledPhotoJobsLeaveConnectionsForActivity() throws Exception {
        List<UUID> owners = new ArrayList<>();
        for (int i = 0; i < 8; i++) owners.add(profile("slowupload" + i));
        byte[] photo = jpeg(96, 96);
        var atProvider = new CountDownLatch(8);
        var releaseProvider = new CountDownLatch(1);
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            atProvider.countDown();
            if (!releaseProvider.await(15, TimeUnit.SECONDS)) throw SdkClientException.create("Fixture timed out");
            return checkedObservation(true);
        });

        List<UUID> jobs = new ArrayList<>();
        try (var requests = Executors.newVirtualThreadPerTaskExecutor()) {
            try {
                for (UUID owner : owners) {
                    var job = parseUpload(http.perform(reserveUpload(owner, UUID.randomUUID(), "AVATAR", photo, null))
                            .andExpect(status().isAccepted()).andReturn());
                    jobs.add(job.getId());
                    transfer(job, photo, null);
                }
                assertThat(atProvider.await(10, TimeUnit.SECONDS)).isTrue();
                requests.submit(() -> http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(owners.getFirst())))
                        .andExpect(status().isOk()).andReturn()).get(2, TimeUnit.SECONDS);
                assertThat(jdbc.sql("select count(*) from pg_stat_activity where state = 'idle in transaction'")
                        .query(Long.class).single()).isZero();
            } finally {
                releaseProvider.countDown();
            }
            for (int index = 0; index < jobs.size(); index++) {
                assertThat(awaitUpload(owners.get(index), jobs.get(index)).getAssetId()).isNotNull();
            }
        }
    }

    @Test
    void partialPhotoPurgeLeavesTheAssetUnavailableAndRetriesCleanup() throws Exception {
        UUID owner = profile("partialpurge");
        UUID friend = profile("purgefriend");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:owner, :friend), (:friend, :owner)")
                .param("owner", owner).param("friend", friend).update();
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        String oldId = transferAndAwait(owner, key, "ROUND", detail, thumbnail).getAssetId().toString();
        jdbc.sql("update media_assets set created_at = now() - interval '2 days' where id = :id")
                .param("id", UUID.fromString(oldId)).update();
        String oldThumbnailKey = "approved/" + oldId + "-thumbnail.jpg";
        DeleteObjectRequest deleteThumbnail = DeleteObjectRequest.builder()
                .bucket(PHOTO_BUCKET).key(oldThumbnailKey).build();
        doThrow(SdkClientException.create("Simulated thumbnail deletion failure")).when(storage).deleteObject(deleteThumbnail);

        media.removeUnusedPhotos();
        reset(storage);
        assertThat(jdbc.sql("""
                select not ready and upload_key is null and purge_after > now() from media_assets where id = :id
                """).param("id", UUID.fromString(oldId)).query(Boolean.class).single()).isTrue();
        assertThat(storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(oldThumbnailKey)).contentLength())
                .isEqualTo(thumbnail.length);
        http.perform(get("/v1/media/{id}", oldId).with(as(owner))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", oldId).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        String draft = json.writeValueAsString(Map.of("title", "Photo purge fixture", "assetId", oldId,
                "questions", List.of("Song choice"), "recipients", Map.of("friendIds", List.of(friend), "groupIds", List.of())));
        http.perform(post("/v1/rounds").with(as(owner)).header("Idempotency-Key", "purge-fixture")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PHOTO_NOT_FOUND"));

        String newId = transferAndAwait(owner, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId().toString();
        assertThat(newId).isNotEqualTo(oldId);
        jdbc.sql("update media_assets set purge_after = now() where id = :id")
                .param("id", UUID.fromString(oldId)).update();
        media.removeUnusedPhotos();
        assertThat(jdbc.sql("select id from media_assets where id = :id").param("id", UUID.fromString(oldId))
                .query(UUID.class).optional()).isEmpty();
        assertThatThrownBy(() -> storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(oldThumbnailKey)))
                .isInstanceOfSatisfying(S3Exception.class, failure -> assertThat(failure.statusCode()).isEqualTo(404));
        http.perform(get("/v1/media/{id}", newId).with(as(owner))).andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", newId).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(content().bytes(thumbnail));
    }

    @Test
    void flaggedThumbnailPreventsBothObjectsFromBeingWritten() throws Exception {
        UUID owner = profile("flaggedthumbnail");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        when(moderation.observe(any(Path.class)))
                .thenAnswer(invocation -> checkedObservation(
                        !Arrays.equals(readStaged(invocation.getArgument(0)), thumbnail)));
        var job = transferAndAwait(owner, key, "ROUND", detail, thumbnail);
        assertThat(job.getErrorCode()).isEqualTo("PHOTO_FLAGGED");
        assertThat(job.getAssetId()).isNull();
        assertThat(jdbc.sql("select count(*) from media_assets where owner_id = :id").param("id", owner)
                .query(Long.class).single()).isZero();
    }

    private void assertVotingWindow(UUID roundId, int minutes) {
        assertThat(jdbc.sql("select extract(epoch from (closes_at - created_at)) from rounds where id = :id")
                .param("id", roundId).query(BigDecimal.class).single()).isEqualByComparingTo(BigDecimal.valueOf(minutes * 60L));
    }
}
