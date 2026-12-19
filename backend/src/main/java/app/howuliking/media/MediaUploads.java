package app.howuliking.media;

import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import app.howuliking.AfterCommit;
import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.accounts.AccountService;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.MediaUploadStatus;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import app.howuliking.generated.model.ModerationPhotoEvidence;
import app.howuliking.rounds.RoundMapper;
import app.howuliking.generated.model.RecipientSelection;
import app.howuliking.generated.model.QueuedRoundInput;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import app.howuliking.rounds.RoundService;
import app.howuliking.rounds.RoundText;
import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.trace.Span;
import org.postgresql.util.PSQLException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.exception.SdkException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@Service
class MediaUploads {
    record Payload(MediaUploadInput input, Set<UUID> audience, PrePublishChecks.Progress progress) {
        Payload(MediaUploadInput input, Set<UUID> audience) { this(input, audience, null); }
    }
    record Claim(UUID id, UUID owner, UUID token, String payload, OffsetDateTime uploadUntil,
                 OffsetDateTime processingUntil, int retries, String traceId, String spanId) {}
    record Wake(long delayMillis) {}
    private record Reservation(MediaUploadStatus status, String fingerprint) {}

    private final boolean webhook;
    private final ApplicationEventPublisher events;
    private final ReviewEvents reviews;
    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final AccountService accounts;
    private final RoundService rounds;
    private final WriteReplay replay;
    private final ObjectMapper json;
    private final ObjectStore storage;
    private final Clock clock;
    private final MeterRegistry meters;

    MediaUploads(JdbcClient jdbc, TransactionTemplate transactions, AccountService accounts,
                 RoundService rounds, WriteReplay replay, ObjectMapper json, ObjectStore storage, Clock clock, ReviewEvents reviews,
                 ApplicationEventPublisher events, MeterRegistry meters,
                 @Value("${rating.photo-webhook.enabled:false}") boolean webhook,
                 ModerationMode mode) {
        this.webhook = webhook;
        this.events = events;
        this.meters = meters;
        // A zero baseline lets Prometheus see the first upload after a quiet period.
        for (String status : Set.of("UPLOADING", "PROCESSING"))
            meters.timer("rating.photo.upload.dispatch.delay", "status", status);
        for (var kind : MediaUploadKind.values())
            meters.timer("rating.photo.upload.completion", "kind", kind.name());
        if (mode == ModerationMode.PRE_PUBLISH) {
            for (String outcome : Set.of("passed", "incomplete"))
                meters.counter("rating.photo.prepublish.checks", "outcome", outcome);
            for (String outcome : Set.of("clean", "flagged", "unavailable"))
                meters.counter("rating.photo.malware", "outcome", outcome);
        }
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.accounts = accounts;
        this.rounds = rounds;
        this.replay = replay;
        this.json = json;
        this.storage = storage;
        this.clock = clock;
        this.reviews = reviews;
    }

    MediaUploadStatus reserve(UUID owner, UUID key, MediaUploadInput input) {
        accounts.requireTerms(owner);
        validateInput(input);
        String fingerprint = replay.fingerprint(fingerprintInput(json, input));
        var existing = find(owner, key, true);
        boolean resuming = existing != null;
        if (existing == null) {
            UUID proposedId = UUID.randomUUID();
            try {
                existing = createReservation(proposedId, owner, key, input, fingerprint);
                resuming = !proposedId.equals(existing.status().getId());
            } catch (DataIntegrityViolationException failure) {
                if (!(failure.getMostSpecificCause() instanceof PSQLException pg)) throw failure;
                var error = pg.getServerErrorMessage();
                if (error == null || !"media_upload_minute_limit".equals(error.getConstraint())) throw failure;
                var headers = new HttpHeaders();
                headers.set(HttpHeaders.RETRY_AFTER, error.getDetail());
                throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "MEDIA_UPLOAD_RATE_LIMIT",
                        "Wait a moment before uploading another photo.", headers);
            }
        }
        WriteReplay.requireMatch(existing.fingerprint(), fingerprint);
        var status = existing.status();
        var validity = Duration.between(clock.instant(), status.getUploadUntil().toInstant()).minusSeconds(1);
        if (status.getStatus() != StatusEnum.UPLOADING || validity.toSeconds() <= 0) return status;
        try {
            if (!resuming || !storage.staged(status.getId(), false)) {
                status.addTransfersItem(storage.sign(status.getId(), false, input.getDetail(), validity));
            }
            if (input.getThumbnail() != null && (!resuming || !storage.staged(status.getId(), true))) {
                status.addTransfersItem(storage.sign(status.getId(), true, input.getThumbnail(), validity));
            }
        } catch (SdkException failure) {
            throw MediaService.unavailable();
        }
        // Give the client time to start its signed PUT. A resumed transfer may be on the long idle interval.
        if (resuming) queueTransfer(status.getId(), owner, 150);
        else if (!webhook) events.publishEvent(new Wake(150));
        return status;
    }

    private Reservation createReservation(UUID id, UUID owner, UUID key, MediaUploadInput input, String fingerprint) {
        return transactions.execute(transaction -> {
            lockAccountWithTerms(owner);
            var context = Span.current().getSpanContext();
            int inserted = jdbc.sql("""
                    insert into media_uploads(id, owner_id, upload_key, kind, fingerprint, reservation_trace_id,
                                              reservation_span_id, next_attempt_at)
                    values (:id, :owner, :key, :kind, :fingerprint, :trace, :span, now() + make_interval(secs => :grace))
                    on conflict (owner_id, upload_key) do nothing
                    """).param("id", id).param("owner", owner).param("key", key)
                    .param("grace", webhook ? 5 : 0)
                    .param("kind", input.getKind().name()).param("fingerprint", fingerprint)
                    .param("trace", context.isValid() ? context.getTraceId() : null)
                    .param("span", context.isValid() ? context.getSpanId() : null).update();
            if (inserted == 1) {
                var roundInput = input.getRound();
                if (roundInput != null) {
                    RoundService.validateDeadline(roundInput.getClosesAt(), roundInput.getVotingDurationMinutes(), clock.instant());
                }
                var audience = roundInput == null ? Set.<UUID>of()
                        : Set.copyOf(rounds.queuedAudience(owner, roundInput.getTitle(), roundInput.getQuestions(),
                                RoundMapper.audience(roundInput.getRecipients()), roundInput.getAudienceConfirmed()));
                jdbc.sql("update media_uploads set payload = cast(:payload as jsonb) where id = :id")
                        .param("id", id).param("payload", json.writeValueAsString(new Payload(input, audience))).update();
            }
            return find(owner, key, true);
        });
    }

    private static void validateInput(MediaUploadInput input) {
        boolean round = input.getKind() == MediaUploadKind.ROUND;
        var thumbnail = input.getThumbnail();
        var crop = input.getThumbnailCrop();
        if (round) {
            // A round has exactly one thumbnail source, either an older client's JPEG or a crop.
            if ((thumbnail == null) == (crop == null)) throw PreparedJpeg.invalid();
        } else if (thumbnail != null || crop != null || input.getRound() != null) {
            throw PreparedJpeg.invalid();
        }
        PreparedJpeg.detail(round).validateLength(input.getDetail().getByteLength());
        if (thumbnail != null) PreparedJpeg.ROUND_THUMBNAIL.validateLength(thumbnail.getByteLength());
        if (crop != null) RoundThumbnail.validateBounds(crop);
        normalizeRound(input.getRound());
    }

    private static void normalizeRound(QueuedRoundInput round) {
        if (round == null) return;
        try {
            var audience = RoundMapper.audience(round.getRecipients());
            round.setRecipients(new RecipientSelection(audience.friendIds(), audience.groupIds()));
        } catch (ApiFailure invalidAudience) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND", "Check your questions and audience.");
        }
        var text = new RoundText(round.getTitle(), round.getQuestions());
        if (round.getClosesAt() != null) round.setClosesAt(round.getClosesAt().withOffsetSameInstant(ZoneOffset.UTC));
        round.setTitle(text.title());
        round.setQuestions(text.questions());
    }

    // Preserve the fingerprint of queued reservations made by older clients.
    static ObjectNode fingerprintInput(ObjectMapper json, MediaUploadInput input) {
        var fingerprintInput = (ObjectNode) json.valueToTree(input);
        if (input.getThumbnailCrop() == null) fingerprintInput.remove("thumbnailCrop");
        if (fingerprintInput.get("round") instanceof ObjectNode roundNode) {
            var round = input.getRound();
            if (round.getSourceEditionId() == null) roundNode.remove("sourceEditionId");
            if (round.getMeasurementRevision() == null) roundNode.remove("measurementRevision");
            if (round.getClosesAt() == null) roundNode.remove("closesAt");
            if (round.getVotingDurationMinutes() == null) roundNode.remove("votingDurationMinutes");
            roundNode.remove("audienceConfirmed");
        }
        return fingerprintInput;
    }

    MediaUploadStatus get(UUID owner, UUID id) {
        var reservation = find(owner, id, false);
        if (reservation == null) throw missing();
        return reservation.status();
    }

    @Transactional
    void cancel(UUID owner, UUID id) {
        // Hold the account lock before taking the job lock, as publication and deletion do.
        lockActiveAccount(owner);
        if (jdbc.sql("""
                update media_uploads set status = 'CANCELLED', claim_id = null, payload = null
                where id = :id and owner_id = :owner and status in ('UPLOADING', 'PROCESSING')
                """).param("id", id).param("owner", owner).update() == 0
                && get(owner, id).getStatus() == StatusEnum.SUCCEEDED) {
            throw new ApiFailure(HttpStatus.CONFLICT, "UPLOAD_COMPLETED", "This photo already finished processing.");
        }
    }

    private Reservation find(UUID owner, UUID key, boolean byKey) {
        return jdbc.sql("""
                select m.id, m.status, m.upload_until, m.asset_id, m.round_id, m.error_code, m.fingerprint, m.reservation_trace_id
                from media_uploads m join accounts a on a.id = m.owner_id
                where m.owner_id = :owner and a.deleted_at is null and a.suspended_at is null and
                """ + (byKey ? " m.upload_key = :key" : " m.id = :key"))
                .param("owner", owner).param("key", key).query((rs, index) -> new Reservation(
                        new MediaUploadStatus(rs.getObject("id", UUID.class), StatusEnum.valueOf(rs.getString("status")),
                                rs.getObject("upload_until", OffsetDateTime.class))
                                .assetId(rs.getObject("asset_id", UUID.class)).roundId(rs.getObject("round_id", UUID.class))
                                .errorCode(rs.getString("error_code")).reservationTraceId(rs.getString("reservation_trace_id")),
                        rs.getString("fingerprint"))).optional().orElse(null);
    }

    // A callback is only a hint. Never revive completed work, revoke a lease or skip provider backoff.
    boolean queueTransfer(UUID id) {
        return queueTransfer(id, null, 0);
    }

    private boolean queueTransfer(UUID id, UUID owner, long delayMillis) {
        var update = jdbc.sql("""
                update media_uploads set next_attempt_at = now()
                where id = :id and status = 'UPLOADING' and claim_id is null
                  and retries = 0 and next_attempt_at > now()
                """ + (owner == null ? "" : " and owner_id = :owner")).param("id", id);
        if (owner != null) update.param("owner", owner);
        if (update.update() == 0) return false;
        events.publishEvent(new Wake(delayMillis));
        return true;
    }

    Claim claim() {
        return claim(null);
    }

    // Only the authenticated storage listener can request immediate pickup of a particular reservation.
    Claim claim(UUID ready) {
        var token = UUID.randomUUID();
        String eligible = ready == null
                ? "status in ('UPLOADING', 'PROCESSING') and next_attempt_at <= now()"
                : "id = :ready and status = 'UPLOADING' and claim_id is null and retries = 0";
        var statement = jdbc.sql("""
                with due as (
                    select id, status, next_attempt_at from media_uploads
                    where %s
                    order by next_attempt_at, id limit 1 for update skip locked
                )
                update media_uploads m set claim_id = :token, next_attempt_at = now() + interval '2 minutes'
                from due where m.id = due.id
                returning m.id, m.owner_id, m.payload, m.upload_until, m.processing_until, m.retries,
                          m.reservation_trace_id, m.reservation_span_id, due.status as prior_status,
                          extract(epoch from now() - due.next_attempt_at) as delay
                """.formatted(eligible)).param("token", token);
        if (ready != null) statement.param("ready", ready);
        long started = System.nanoTime();
        return statement.query((rs, row) -> {
            // A callback makes a future reservation eligible immediately. Measure its actual claim round trip.
            long nanos = ready == null ? (long) (rs.getDouble("delay") * 1_000_000_000) : System.nanoTime() - started;
            meters.timer("rating.photo.upload.dispatch.delay", "status", rs.getString("prior_status"))
                    .record(nanos, java.util.concurrent.TimeUnit.NANOSECONDS);
            return new Claim(rs.getObject("id", UUID.class),
                    rs.getObject("owner_id", UUID.class), token, rs.getString("payload"),
                    rs.getObject("upload_until", OffsetDateTime.class),
                    rs.getObject("processing_until", OffsetDateTime.class), rs.getInt("retries"),
                    rs.getString("reservation_trace_id"), rs.getString("reservation_span_id"));
        }).optional().orElse(null);
    }

    Payload payload(Claim claim) {
        return json.readValue(claim.payload(), Payload.class);
    }

    boolean processing(Claim claim) {
        return owned("""
                update media_uploads set
                    processing_until = case when status = 'UPLOADING' then now() + interval '1 hour' else processing_until end,
                    status = 'PROCESSING'
                where
                """, claim).update() == 1;
    }

    // Use the database delay, including jitter, without assuming matching host and database clocks.
    private void reschedule(Claim claim, String update, Map<String, ?> parameters) {
        owned(update, claim, " returning ceil(extract(epoch from next_attempt_at - now()) * 1000)::bigint")
                .params(parameters).query(Long.class).optional()
                .ifPresent(delay -> events.publishEvent(new Wake(delay)));
    }

    void waitForTransfer(Claim claim) {
        // Missing bytes are normal during a PUT. Do not spend the provider retry budget.
        reschedule(claim, """
                update media_uploads set claim_id = null, next_attempt_at = now() + case
                    when reserved_at > now() - interval '2 seconds' then interval '350 milliseconds'
                    when reserved_at > now() - interval '10 seconds' then interval '1 second'
                    when reserved_at > now() - interval '1 minute' then interval '5 seconds'
                    else interval '30 seconds' end
                where
                """, Map.of());
    }

    void retry(Claim claim, int delaySeconds, PrePublishChecks.Progress progress) {
        // An ordinary storage or provider failure must preserve any checks already saved.
        var params = new java.util.HashMap<String, Object>();
        params.put("delay", delaySeconds);
        params.put("progress", progress == null ? null : json.writeValueAsString(progress));
        reschedule(claim, """
                update media_uploads set claim_id = null, retries = retries + 1,
                    payload = coalesce(jsonb_set(payload, '{progress}', cast(:progress as jsonb)), payload),
                    next_attempt_at = now() + make_interval(secs => least(30, :delay * (1 + random() * 0.25)))
                where
                """, params);
    }

    void terminal(Claim claim, StatusEnum status, String errorCode) {
        owned("""
                update media_uploads set status = :status, error_code = :error, claim_id = null, payload = null
                where
                """, claim).param("status", status.name()).param("error", errorCode).update();
    }

    boolean reserveApprovedObject(Claim claim, boolean thumbnail) {
        return owned("""
                insert into media_upload_attempts(id, has_thumbnail, cleanup_at)
                select :token, :thumbnail, next_attempt_at + interval '5 minutes'
                from media_uploads where
                """, claim).param("thumbnail", thumbnail).update() == 1;
    }

    @Transactional
    void publish(Claim claim, Payload payload, ModerationPhotoEvidence observation) {
        lockAccountWithTerms(claim.owner());
        if (owned("select id from media_uploads where ", claim, " for update")
                .query(UUID.class).optional().isEmpty()) return;
        if (jdbc.sql("delete from media_upload_attempts where id = :id and not purging")
                .param("id", claim.token()).update() == 0) return;

        boolean observe = observation != null && "observe".equals(observation.getMode()) && !reviews.enabled();
        jdbc.sql("""
                insert into media_assets(id, owner_id, kind, approved_upload, moderation_result, moderation_due_at)
                values (:id, :owner, :kind, true, cast(:observation as jsonb),
                        case when :observe then clock_timestamp() end)
                """).param("id", claim.token()).param("owner", claim.owner())
                .param("kind", payload.input().getKind().name()).param("observe", observe)
                .param("observation", observation == null ? null : json.writeValueAsString(observation)).update();

        if (observe) reviews.photoPublished();
        reviews.enqueue(payload.input().getKind() == MediaUploadKind.ROUND ? "PHOTO" : "AVATAR",
                claim.token(), 1, claim.owner());
        var intention = payload.input().getRound();
        UUID roundId = null;
        if (intention != null) {
            var request = RoundMapper.queued(intention, claim.token());
            var round = rounds.publishQueued(claim.owner(), intention.getPublishKey(), request, payload.audience());
            if (!claim.token().equals(round.getAssetId())) {
                throw new ApiFailure(HttpStatus.CONFLICT, "IDEMPOTENCY_MISMATCH", "This round was already sent.");
            }
            roundId = round.getId();
        }
        // The locked row cannot be reclaimed during publication, even if its lease expires here.
        long elapsedMicros = jdbc.sql("""
                update media_uploads set status = 'SUCCEEDED', asset_id = :asset, round_id = :round,
                    claim_id = null, payload = null where id = :id
                returning (extract(epoch from clock_timestamp() - reserved_at) * 1000000)::bigint
                """).param("asset", claim.token()).param("round", roundId).param("id", claim.id()).query(Long.class).single();
        var kind = payload.input().getKind().name();
        // Both timestamps come from the primary. A rollback must not count as a publication.
        AfterCommit.register(() -> {
            meters.timer("rating.photo.upload.completion", "kind", kind)
                    .record(elapsedMicros, java.util.concurrent.TimeUnit.MICROSECONDS);
        });
    }

    private JdbcClient.StatementSpec owned(String prefix, Claim claim) {
        return owned(prefix, claim, "");
    }

    private JdbcClient.StatementSpec owned(String prefix, Claim claim, String suffix) {
        return jdbc.sql(prefix + " id = :id and claim_id = :token and next_attempt_at > clock_timestamp()" + suffix)
                .param("id", claim.id()).param("token", claim.token());
    }

    private void lockAccountWithTerms(UUID owner) {
        AccountService.requireTermsVersion(lockActiveAccount(owner));
    }

    private int lockActiveAccount(UUID owner) {
        return jdbc.sql("""
                select accepted_terms_version from accounts
                where id = :id and deleted_at is null and suspended_at is null for share
                """).param("id", owner).query(Integer.class).optional().orElseThrow(MediaUploads::missing);
    }

    private static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "UPLOAD_NOT_FOUND", "This upload is unavailable.");
    }
}
