package app.howuliking;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import app.howuliking.media.ReviewWorkerConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@Import(AsyncPublicationFlowTest.Broker.class)
@TestPropertySource(properties = {"rating.moderation.async=true", "rating.screened-terms=karaoke"})
class AsyncPublicationFlowTest extends AppFlowFixture {
    @Autowired PostgreSQLContainer postgres;
    @Autowired @Qualifier("objectStorage") GenericContainer<?> objectStorage;

    @Autowired @Qualifier("reviewRedis") GenericContainer<?> redis;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;

    @TestConfiguration(proxyBeanMethods = false)
    static class Broker {
        @Bean(initMethod="start",destroyMethod="stop")
        GenericContainer<?> reviewRedis() {
            return new GenericContainer<>(BetaTestImages.image("redis")).withExposedPorts(6379);
        }

        @Bean
        DynamicPropertyRegistrar redisProperties(@Qualifier("reviewRedis") GenericContainer<?> redis) {
            return properties -> properties.add("spring.data.redis.url", () -> redisUrl(redis));
        }
    }

    private static String redisUrl(GenericContainer<?> redis) {
        return "redis://"+redis.getHost()+":"+redis.getMappedPort(6379);
    }

    @Test
    void committedPublicationReachesTheWorkerThroughRedisBeforeItsFirstRecoveryPoll() throws Exception {
        UUID host = profile("redishost");
        UUID voter = profile("redisvoter");
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:voter),(:voter,:host)")
                .param("host",host).param("voter",voter).update();
        try (var worker = new SpringApplicationBuilder(ReviewWorkerConfiguration.class)
                .profiles("local","moderation-worker").run("--server.port=0",
                        "--spring.datasource.url="+postgres.getJdbcUrl(), "--spring.datasource.username="+postgres.getUsername(),
                        "--spring.datasource.password="+postgres.getPassword(), "--spring.data.redis.url="+redisUrl(redis),
                        "--rating.storage-endpoint=http://"+objectStorage.getHost()+":"+objectStorage.getMappedPort(9090),
                        "--rating.storage-bucket="+PHOTO_BUCKET, "--rating.screened-terms=karaoke",
                        "--rating.moderation.async=true","--rating.moderation.auto-remove=true",
                        "--rating.moderation.review-poll-ms=3600000","--logging.file.name=")) {
            long deadline=System.nanoTime()+Duration.ofSeconds(10).toNanos();
            String subscribers;
            do {
                subscribers=redis.execInContainer("redis-cli","--raw","PUBSUB","NUMSUB","howuliking.moderation.ready.v1")
                        .getStdout().trim();
                if (subscribers.endsWith("\n1")) break;
                Thread.sleep(25);
            } while (System.nanoTime()<deadline);
            assertThat(subscribers).endsWith("\n1");
            var delivered=meters.get("rating.moderation.hints").tag("result","published").counter();
            double before=delivered.count();
            byte[] image=jpeg(160,160);
            var job=parseUpload(http.perform(reserveUpload(host,UUID.randomUUID(),"ROUND",image,image,
                    queuedRound("redis-pubsub",List.of(voter),List.of()))).andExpect(status().isAccepted()).andReturn());
            transfer(job,image,image);
            var round=awaitUpload(host,job.getId()).getRoundId();
            assertThat(round).isNotNull();
            deadline=System.nanoTime()+Duration.ofSeconds(10).toNanos();
            while (visible(round) && System.nanoTime()<deadline) Thread.sleep(25);
            assertThat(visible(round)).isFalse();
            assertThat(delivered.count()).isGreaterThan(before);
            http.perform(get("/v1/me/moderation-decisions").with(as(host))).andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].state").value("REMOVED"));
        }
    }

    @Test
    void publishesAndAcceptsVotesWithWorkerOfflineThenRecoversWithoutRedis() throws Exception {
        UUID host = profile("asynchost");
        UUID voter = profile("asyncvoter");
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:voter),(:voter,:host)")
                .param("host",host).param("voter",voter).update();
        byte[] image = jpeg(160,160);
        var reservation = reserveUpload(host, UUID.randomUUID(), "ROUND", image, image,
                queuedRound("offline-worker", List.of(voter), List.of()));
        var job = parseUpload(http.perform(reservation).andExpect(status().isAccepted()).andReturn());
        transfer(job,image,image);
        var published = awaitUpload(host,job.getId());
        var round = published.getRoundId();
        assertThat(round).isNotNull();
        var detail = http.perform(get("/v1/rounds/{id}", round).with(as(voter))).andExpect(status().isOk()).andReturn();
        var questions = json.readTree(detail.getResponse().getContentAsString()).get("questions");
        String closesAt = field(detail,"closesAt");
        var ballot = Map.of("scores", List.of(Map.of("questionId",questions.get(0).get("id").asString(),"score",0),
                Map.of("questionId",questions.get(1).get("id").asString(),"score",5)));
        performJson(put("/v1/rounds/{id}/ballot",round).with(as(voter)),ballot).andExpect(status().isOk());
        verifyNoInteractions(moderation);

        var grants = java.nio.file.Path.of("../config/workstation/moderation-worker.sql").toAbsolutePath().normalize();
        postgres.copyFileToContainer(org.testcontainers.utility.MountableFile.forHostPath(grants), "/tmp/worker.sql");
        var provision = postgres.execInContainer("psql","-U",postgres.getUsername(),"-d",postgres.getDatabaseName(),"-f","/tmp/worker.sql");
        assertThat(provision.getExitCode()).as(provision.getStderr()).isZero();
        jdbc.sql("alter role howuliking_moderation password 'local-review-fixture'").update();
        var examiningPhoto = new java.util.concurrent.CountDownLatch(1);
        var releasePhoto = new java.util.concurrent.CountDownLatch(1);
        var model = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        model.createContext("/v1/moderate", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                examiningPhoto.countDown();
                try {
                    if (!releasePhoto.await(10, java.util.concurrent.TimeUnit.SECONDS)) return;
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
                byte[] result = "{\"is_safe\":true}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200,result.length);
                exchange.getResponseBody().write(result);
            }
        });
        model.start();
        try (var worker = new SpringApplicationBuilder(ReviewWorkerConfiguration.class)
                .profiles("local","moderation-worker").run("--server.port=0",
                        "--spring.datasource.url="+postgres.getJdbcUrl(), "--spring.datasource.username=howuliking_moderation",
                        "--spring.datasource.password=local-review-fixture", "--spring.data.redis.url=redis://127.0.0.1:1",
                        "--rating.storage-endpoint=http://"+objectStorage.getHost()+":"+objectStorage.getMappedPort(9090),
                        "--rating.moderation-url=http://127.0.0.1:"+model.getAddress().getPort(), "--rating.moderation-api-key=fixture",
                        "--rating.storage-bucket="+PHOTO_BUCKET, "--rating.moderation.async=true",
                        "--rating.screened-terms=karaoke", "--rating.moderation.auto-remove=true", "--rating.push-enabled=true",
                        "--rating.moderation.review-poll-ms=100", "--logging.file.name=")) {
            int managementPort = worker.getEnvironment().getRequiredProperty("local.server.port",Integer.class);
            var probe = HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+managementPort+"/actuator/health/readiness")).build();
            assertThat(uploadHttp.send(probe,HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(200);
            assertThat(examiningPhoto.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            // The classifier is still blocked on the first photo. Publish and vote on a second round.
            var secondIntent = new java.util.HashMap<>(queuedRound("stalled-classifier",List.of(voter),List.of()));
            secondIntent.put("title","Dessert");
            var secondJob = parseUpload(http.perform(reserveUpload(host,UUID.randomUUID(),"ROUND",image,image,secondIntent))
                    .andExpect(status().isAccepted()).andReturn());
            transfer(secondJob,image,image);
            var secondRound = awaitUpload(host,secondJob.getId()).getRoundId();
            var secondDetail = http.perform(get("/v1/rounds/{id}",secondRound).with(as(voter))).andExpect(status().isOk()).andReturn();
            var prompts = json.readTree(secondDetail.getResponse().getContentAsString()).get("questions");
            var scores = List.of(Map.of("questionId",prompts.get(0).get("id").asString(),"score",2),
                    Map.of("questionId",prompts.get(1).get("id").asString(),"score",4));
            performJson(put("/v1/rounds/{id}/ballot",secondRound).with(as(voter)),Map.of("scores",scores)).andExpect(status().isOk());
            assertThat(approvalCount(secondRound)).isZero();
            releasePhoto.countDown();
            long deadline = System.nanoTime()+Duration.ofSeconds(15).toNanos();
            while (visible(round) && System.nanoTime()<deadline) Thread.sleep(50);
            assertThat(visible(round)).isFalse();
            while (allowedReviews(secondRound) < 2 && System.nanoTime()<deadline) Thread.sleep(50);
            assertThat(allowedReviews(secondRound)).isEqualTo(2);
            assertThat(approvalCount(secondRound)).isZero();
            assertThat(approvalCount(round)).isZero();
            http.perform(get("/v1/rounds/{id}",round).with(as(voter))).andExpect(status().isNotFound());
            performJson(put("/v1/rounds/{id}/ballot",round).with(as(voter)),ballot).andExpect(status().isNotFound());
            http.perform(get("/v1/media/{id}",published.getAssetId()).with(as(voter))).andExpect(status().isNotFound());
            http.perform(get("/v1/me/moderation-decisions").with(as(host))).andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].reason").isNotEmpty());
            jdbc.sql("update moderation_reviews set resolution='OVERTURNED' where surface='ROUND' and target_id=:id")
                    .param("id",round).update();
            http.perform(get("/v1/rounds/{id}",round).with(as(voter))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.closesAt").value(closesAt));
            http.perform(get("/v1/rounds/{id}/results",round).with(as(voter))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.ownBallot.scores[0].score").value(0));
        } finally {
            releasePhoto.countDown();
            model.stop(0);
        }
    }

    private int allowedReviews(UUID round) {
        return jdbc.sql("""
                select count(*) from moderation_reviews v join rounds r on r.id=:round
                where v.source_report is null and v.state='ALLOWED' and
                    ((v.surface='ROUND' and v.target_id=r.id) or (v.surface='PHOTO' and v.target_id=r.asset_id))
                """).param("round", round).query(Integer.class).single();
    }

    private int approvalCount(UUID round) {
        return jdbc.sql("select count(*) from activity_items where kind='ROUND_APPROVED' and entity_id=:round")
                .param("round", round).query(Integer.class).single();
    }

    private boolean visible(UUID round) {
        return jdbc.sql("select moderation_round_visible(id,asset_id) from rounds where id=:id")
                .param("id",round).query(Boolean.class).single();
    }
}
