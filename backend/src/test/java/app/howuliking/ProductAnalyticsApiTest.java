package app.howuliking;

import java.nio.file.Path;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.testcontainers.utility.MountableFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ProductAnalyticsApiTest extends ContainerActivityApiFixture {
    @Test
    void productChoiceIsSharedAndOldRevisionsCannotResumeCollection() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "analytics_tester");
        UUID other = profile(UUID.randomUUID(), "analytics_other");
        String path = "/v1/me/product-analytics";
        http.perform(get(path).with(as(owner))).andExpect(jsonPath("$.decided").value(false));
        var consent = performJson(put(path).with(as(owner)), "{\"enabled\":true,\"noticeVersion\":3}").andExpect(status().isOk()).andReturn();
        String revision = json.readTree(consent.getResponse().getContentAsString()).get("revision").asString();
        var occurred = jdbc.sql("select changed_at from product_consent where account_id=:id")
                .param("id", owner).query(java.time.OffsetDateTime.class).single().minusSeconds(1);
        var event = Map.of("revision",revision,"id",UUID.randomUUID(),"name","COMPOSER_OPEN",
                "platform","IOS","build","1.0.0","occurredAt",occurred.toString());
        String payload = json.writeValueAsString(event);
        String events = "/v1/product-analytics/events";
        http.perform(post(events).with(as(other)).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isForbidden());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(payload.replace("COMPOSER_OPEN","PRIVATE_TEXT"))).andExpect(status().isBadRequest());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(payload.replace("{","{\"description\":\"test\","))).andExpect(status().isBadRequest());
        for (int attempt=0;attempt<2;attempt++) {
            http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(payload))
                    .andExpect(status().isNoContent());
        }
        assertThat(jdbc.sql("select count(*) from product_export").query(Long.class).single()).isEqualTo(1);
        UUID audience = UUID.fromString(json.readTree(consent.getResponse().getContentAsString()).get("analyticsId").asString());
        UUID pendingRevision = jdbc.sql("select revision from product_export_pending where audience_id=:id")
                .param("id", audience).query(UUID.class).single();
        var secondPhone = jwt().jwt(token -> token.subject(owner.toString()).claim("sid",UUID.randomUUID().toString())
                .claim("session_end",Instant.now().plusSeconds(3600).toString()));
        http.perform(get(path).with(secondPhone)).andExpect(jsonPath("$.revision").value(revision));
        var off = performJson(put(path).with(secondPhone), Map.of("revision",revision,"enabled",false,"noticeVersion",3))
                .andExpect(status().isOk()).andReturn();
        assertThat(jdbc.sql("select count(*) from product_events").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("delete from product_export_pending where audience_id=:id and revision=:old")
                .param("id", audience).param("old", pendingRevision).update()).isZero();
        assertThat(jdbc.sql("select count(*) from product_export_pending where audience_id=:id")
                .param("id", audience).query(Long.class).single()).isOne();
        var offRevision = json.readTree(off.getResponse().getContentAsString()).get("revision").asString();
        performJson(put(path).with(as(owner)), Map.of("enabled",true,"revision",revision,"noticeVersion",3))
                .andExpect(status().isConflict());
        performJson(put(path).with(as(owner)), Map.of("enabled",true,"revision",offRevision,"noticeVersion",3))
                .andExpect(status().isOk());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isForbidden());
    }

    @Test
    void notificationJourneyBelongsToOneGrantAndOneAuthorizedDestination() throws Exception {
        UUID host = profile(UUID.randomUUID(),"push_host");
        UUID voter = profile(UUID.randomUUID(),"push_voter");
        UUID a = round(host,voter), b = round(host,voter);
        UUID dispatch = UUID.randomUUID();
        String path="/v1/me/product-analytics";
        var choice = performJson(put(path).with(as(voter)), "{\"enabled\":true,\"noticeVersion\":3}").andExpect(status().isOk()).andReturn();
        var body = json.readTree(choice.getResponse().getContentAsString());
        UUID audience = UUID.fromString(body.get("analyticsId").asString());
        UUID revision = UUID.fromString(body.get("revision").asString());
        assertThat(audience).isNotEqualTo(voter);
        jdbc.sql("""
                with activity as (insert into activity_items(user_id,kind,entity_id)
                    values(:voter,'ROUND_INVITE',:round) returning id)
                insert into product_push_receipts(dispatch_id,audience_id,activity_id) select :id,:audience,id from activity
                """).param("voter",voter).param("id",dispatch).param("audience",audience).param("round",a).update();
        Instant tap = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        notificationEvent(voter,revision,dispatch,b,"PUSH_OPEN",tap);
        assertThat(jdbc.sql("select count(opened_at) from product_push_receipts").query(Integer.class).single()).isZero();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap.plusSeconds(1));
        var firstReceipt = jdbc.sql("select received_at from product_push_receipts").query(OffsetDateTime.class).single();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap);
        assertThat(jdbc.sql("select received_at from product_push_receipts").query(OffsetDateTime.class).single())
                .isEqualTo(firstReceipt);
        submitVoteFromInvite(voter,b,revision,dispatch);
        assertThat(jdbc.sql("select count(ballot_id) from product_push_receipts").query(Integer.class).single()).isZero();
        notificationEvent(voter,revision,dispatch,a,"PUSH_BALLOT_READY",tap);
        submitVoteFromInvite(voter,a,revision,dispatch);
        submitVoteFromInvite(voter,a,revision,dispatch);
        jdbc.sql("update product_push_receipts set accepted_at=now()").update();
        assertThat(jdbc.sql("select name from product_export where audience_id=:id").param("id",audience)
                .query(String.class).list()).containsExactlyInAnyOrder("VOTE_SUBMITTED","VOTE_SUBMITTED","PUSH_OPENED_ROUND_INVITE",
                        "PUSH_ACCEPTED_ROUND_INVITE","PUSH_BALLOT_READY_ROUND_INVITE","PUSH_VOTE_ROUND_INVITE");
        jdbc.sql("update rounds set status='DELETED' where id=:id").param("id",a).update();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap.minusSeconds(5));
        assertThat(jdbc.sql("select opened_at from product_push_receipts").query(java.time.OffsetDateTime.class)
                .single().toInstant().toEpochMilli()).isEqualTo(tap.toEpochMilli());
        performJson(put(path).with(as(voter)), Map.of("enabled",false,"noticeVersion",3,"revision",revision))
                .andExpect(status().isOk()).andExpect(jsonPath("$.analyticsId").doesNotExist());
        assertThat(jdbc.sql("select count(*) from product_push_receipts").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from product_export").query(Integer.class).single()).isZero();
    }

    @Test
    void weeklyReportUsesRetainedHistoryAndCountsEarlyTapsAtTheSnapshot() throws Exception {
        var voter = profile(UUID.randomUUID(), "report_voter");
        var audience = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:voter,true,2,now()-interval '10 days') returning audience_id
                """).param("voter",voter).query(UUID.class).single();
        var activityId = jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id) values (:voter,'ROUND_INVITE',gen_random_uuid()) returning id
                """).param("voter",voter).query(UUID.class).single();
        var day = OffsetDateTime.now(ZoneOffset.UTC).toLocalDate().minusDays(5).atTime(12,0).atOffset(ZoneOffset.UTC);
        var cutoff = day.plusDays(4);
        var host = profile(UUID.randomUUID(), "repeat_host");
        jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:host,true,2,now()-interval '120 days')
                """).param("host",host).update();
        var firstRetained = day.minusDays(40);
        for (var publication : java.util.List.of(day.minusDays(100),firstRetained,firstRetained.plusDays(7))) {
            var publishedRound = round(host,voter);
            jdbc.sql("update rounds set collection_enabled=true,created_at=:publication where id=:id")
                    .param("publication",publication).param("id",publishedRound).update();
        }
        jdbc.sql("""
                insert into product_push_receipts(dispatch_id,audience_id,activity_id,prepared_at,accepted_at,opened_at,received_at)
                select gen_random_uuid(), :audience, :activity, ack-interval '5 minutes', ack, tap, receipt
                from (values
                  (:day::timestamptz,:day::timestamptz-interval '2 minutes',:day::timestamptz),
                  (:day,:day::timestamptz+interval '25 hours',:day::timestamptz+interval '25 hours'),
                  (:day,null,null),
                  (:cutoff::timestamptz-interval '1 minute',:cutoff::timestamptz+interval '10 seconds',:cutoff::timestamptz)
                ) times(ack,tap,receipt)
                """).param("audience",audience).param("activity",activityId).param("day",day).param("cutoff",cutoff).update();
        var report = Path.of("../scripts/analytics/beta-product-loop.sql").toAbsolutePath().normalize();
        postgres.copyFileToContainer(MountableFile.forHostPath(report),"/tmp/product-report.sql");
        var result = postgres.execInContainer("psql","-XqAt","-U",postgres.getUsername(),"-d",postgres.getDatabaseName(),
                "-v","schema=howuliking","-v","as_of=" + cutoff,"-f","/tmp/product-report.sql");
        assertThat(result.getExitCode()).as(result.getStderr()).isZero();
        var hostWeek = firstRetained.toLocalDate().with(java.time.DayOfWeek.MONDAY);
        assertThat(result.getStdout()).contains(hostWeek + "|1|1|1.000", day.toLocalDate() + "|ROUND_INVITE|3|2|1|1|0.333|1|0|",
                cutoff.toLocalDate() + "|ROUND_INVITE|1|0|0|0||0|0|");
    }

    @Test
    void onlyRetainedStepsAndCommittedActionsDuringTheCurrentGrantAreMeasured() throws Exception {
        UUID host = profile(UUID.randomUUID(), "measured_host");
        UUID voter = profile(UUID.randomUUID(), "measured_voter");
        UUID before = round(host, voter);
        jdbc.sql("insert into ballots(round_id,voter_id) values (:round,:voter)")
                .param("round", before).param("voter", voter).update();
        jdbc.sql("insert into product_consent(account_id,enabled,notice_version) values (:host,true,2),(:voter,true,2)")
                .param("host", host).param("voter", voter).update();
        UUID paused = round(host, voter);
        jdbc.sql("insert into ballots(round_id,voter_id) values (:round,:voter)")
                .param("round", paused).param("voter", voter).update();
        UUID after = round(host, voter);
        jdbc.sql("update rounds set collection_enabled=true where id=:round").param("round", after).update();
        jdbc.sql("insert into ballots(round_id,voter_id,collection_enabled) values (:round,:voter,true)")
                .param("round", after).param("voter", voter).update();
        assertThat(jdbc.sql("select count(*) from product_export").query(Long.class).single()).isEqualTo(2);
        jdbc.sql("""
                insert into product_events(account_id,event_id,name,platform,build,occurred_at)
                select :host, gen_random_uuid(), 'BELL_OPEN', 'IOS', '1.0.0', now() - age
                from (values (interval '90 days'), (interval '89 days')) sample(age)
                """).param("host", host).update();
        context.getBean(ApiRetention.class).expireAnalytics();
        assertThat(jdbc.sql("select count(*) from product_events").query(Long.class).single()).isOne();
        jdbc.sql("delete from product_consent where account_id=:host").param("host", host).update();
        assertThat(jdbc.sql("select name from product_export").query(String.class).list())
                .containsExactly("VOTE_SUBMITTED");
    }

    @Test
    void friendLinkMeasurementRequiresAnEnabledAcceptanceAndCurrentGrant() throws Exception {
        UUID host = profile(UUID.randomUUID(), "link_host");
        UUID voter = profile(UUID.randomUUID(), "link_voter");
        jdbc.sql("insert into product_consent(account_id,enabled,notice_version) values (:voter,true,2)")
                .param("voter", voter).update();
        jdbc.sql("""
                insert into friend_links(token_hash,creator_id,accepted_by,accepted_at,expires_at)
                values ('paused-link',:host,:voter,now(),now()+interval '1 day')
                """).param("host",host).param("voter",voter).update();
        var response = http.perform(post("/v1/friend-links").with(as(host))).andExpect(status().isOk()).andReturn();
        String link = json.readTree(response.getResponse().getContentAsString()).get("url").asString().split("/f/")[1];
        http.perform(post("/v1/friend-links/{token}/accept",link).with(as(voter))).andExpect(status().isOk());
        assertThat(jdbc.sql("select count(*) from measured_friend_links").query(Long.class).single()).isOne();
        jdbc.sql("update product_consent set enabled=false where account_id=:voter").param("voter",voter).update();
        assertThat(jdbc.sql("select count(*) from measured_friend_links").query(Long.class).single()).isZero();
    }

    private void notificationEvent(UUID owner, UUID revision, UUID dispatch, UUID destination,
                                   String name, Instant time) throws Exception {
        var event = Map.of("id",UUID.randomUUID(),"revision",revision,"name",name,"platform","IOS","build","1.0.0",
                "occurredAt",time,"dispatchId",dispatch,"notificationKind","ROUND_INVITE","destinationId",destination);
        performJson(post("/v1/product-analytics/events").with(as(owner)), event).andExpect(status().isNoContent());
    }
}
